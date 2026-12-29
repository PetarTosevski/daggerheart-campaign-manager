// The music and sound player, second pass, on the server (plan .omc/plans/audio-player-v2.yaml, tracer AV1;
// docs/tasks/TASK-AV1-AUDIO-LAYERS-SERVER.md): layered playlists, stored track lengths and the server's own
// end-of-track timer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { MAX_LAYERS } from "../../src/lib/domain/audio";
import { AUTO_ADVANCE_MS } from "../../convex/lib/audio";
import { errorCode, setupWithCampaign } from "./helpers";

async function setup() {
  const base = await setupWithCampaign();
  const { t, gm, campaignId } = base;
  const playerId = await t.run((ctx) => ctx.db.insert("users", { email: "listener@example.com", emailVerificationTime: 1 }));
  await t.run((ctx) => ctx.db.insert("campaignMembers", { campaignId, userId: playerId, joinedAt: 0, lastOpenedAt: 0 }));
  const player = t.withIdentity({ subject: `${playerId}|session` });
  const playlist = async (name: string, layered = false) => {
    const { playlistId } = await gm.mutation(api.audio.createPlaylist, { campaignId, name });
    if (layered) await gm.mutation(api.audio.updatePlaylist, { campaignId, playlistId, change: { layered: true } });
    return playlistId;
  };
  const link = async (playlistId: string, name: string, durationMs?: number) => {
    const { trackId } = await gm.mutation(api.audio.addUrlTrack, { campaignId, playlistId, url: `https://example.com/${name}.mp3` });
    if (durationMs !== undefined) await gm.mutation(api.audio.setDuration, { campaignId, trackId, durationMs });
    return trackId;
  };
  const hears = async () => {
    const now = await player.query(api.audio.nowPlaying, { campaignId });
    return { music: now.track?.name ?? null, layers: now.layers.map((l) => l.name).sort() };
  };
  /** Runs the scheduled functions that are due after `ms` more of the clock. */
  const pass = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
  };
  return { ...base, player, playlist, link, hears, pass };
}

describe("layered playlists (AV1)", () => {
  it("plays layers beside the music and each other, and stops one or everything", async () => {
    const { gm, campaignId, playlist, link, hears } = await setup();
    const music = await playlist("Battle");
    const rain = await playlist("Rain", true);
    const crowd = await playlist("Crowd", true);
    const drums = await link(music, "drums");
    await link(rain, "rain");
    const murmur = await link(crowd, "murmur");
    const cheer = await link(crowd, "cheer");

    await gm.mutation(api.audio.play, { campaignId, trackId: drums });
    await gm.mutation(api.audio.playPlaylist, { campaignId, playlistId: rain });
    await gm.mutation(api.audio.play, { campaignId, trackId: murmur });
    expect(await hears()).toEqual({ music: "drums", layers: ["murmur", "rain"] });

    // Another track of a playing layer replaces that layer's track; the rest play on.
    await gm.mutation(api.audio.play, { campaignId, trackId: cheer });
    expect(await hears()).toEqual({ music: "drums", layers: ["cheer", "rain"] });

    // Pause is the music's; a layer's stop leaves the music and the other layer.
    await gm.mutation(api.audio.pause, { campaignId });
    await gm.mutation(api.audio.stop, { campaignId, playlistId: rain });
    expect(await hears()).toEqual({ music: "drums", layers: ["cheer"] });
    await gm.mutation(api.audio.stop, { campaignId, playlistId: music });
    expect(await hears()).toEqual({ music: null, layers: ["cheer"] });

    await gm.mutation(api.audio.play, { campaignId, trackId: drums });
    await gm.mutation(api.audio.stop, { campaignId });
    expect(await hears()).toEqual({ music: null, layers: [] });
  });

  it("refuses a layer past the cap, and a layer's next moves only that layer", async () => {
    const { gm, campaignId, playlist, link, hears } = await setup();
    const first: string[] = [];
    for (let i = 0; i <= MAX_LAYERS; i++) {
      const id = await playlist(`Layer ${i}`, true);
      first.push(await link(id, `a${i}`));
      await link(id, `b${i}`);
    }
    for (let i = 0; i < MAX_LAYERS; i++) await gm.mutation(api.audio.play, { campaignId, trackId: first[i]! });
    expect(errorCode(await gm.mutation(api.audio.play, { campaignId, trackId: first[MAX_LAYERS]! }).catch((e) => e))).toBe("INVALID");
    expect((await hears()).layers).toHaveLength(MAX_LAYERS);

    expect(await gm.mutation(api.audio.next, { campaignId, fromTrackId: first[0]! })).toEqual({ advanced: true });
    expect((await hears()).layers).toEqual(["a1", "a2", "a3", "b0"]);
  });

  it("stops what a playlist plays when it becomes a layer or stops being one, and with its deleted track", async () => {
    const { gm, campaignId, playlist, link, hears } = await setup();
    const rain = await playlist("Rain", true);
    const drops = await link(rain, "drops");
    await gm.mutation(api.audio.play, { campaignId, trackId: drops });
    await gm.mutation(api.audio.updatePlaylist, { campaignId, playlistId: rain, change: { layered: false } });
    expect(await hears()).toEqual({ music: null, layers: [] });
    await gm.mutation(api.audio.play, { campaignId, trackId: drops });
    expect(await hears()).toEqual({ music: "drops", layers: [] });
    await gm.mutation(api.audio.updatePlaylist, { campaignId, playlistId: rain, change: { layered: true } });
    expect(await hears()).toEqual({ music: null, layers: [] });
    await gm.mutation(api.audio.play, { campaignId, trackId: drops });
    await gm.mutation(api.audio.removeTrack, { campaignId, trackId: drops });
    expect(await hears()).toEqual({ music: null, layers: [] });
  });
});

describe("the server's end-of-track timer (AV1)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves a finished track on with no client call, for the music and a layer", async () => {
    const { gm, campaignId, playlist, link, hears, pass } = await setup();
    const music = await playlist("Battle");
    const one = await link(music, "one", 60_000);
    await link(music, "two", 30_000);
    const rain = await playlist("Rain", true);
    const drizzle = await link(rain, "drizzle", 45_000);
    await link(rain, "storm", 45_000);

    await gm.mutation(api.audio.play, { campaignId, trackId: one });
    await gm.mutation(api.audio.play, { campaignId, trackId: drizzle });
    await pass(44_000);
    expect(await hears()).toEqual({ music: "one", layers: ["drizzle"] });
    await pass(2_000);
    expect(await hears()).toEqual({ music: "one", layers: ["storm"] });
    await pass(15_000);
    expect(await hears()).toEqual({ music: "two", layers: ["storm"] });
    // The next track's own timer was set by the advance: "two" (30 s) wraps to "one".
    await pass(31_000);
    expect((await hears()).music).toBe("one");
  });

  it("does nothing after a pause, skip, stop or restart, and waits out a resume", async () => {
    const { gm, campaignId, playlist, link, hears, pass } = await setup();
    const music = await playlist("Battle");
    const one = await link(music, "one", 60_000);
    await link(music, "two", 600_000);
    await link(music, "three", 600_000);

    await gm.mutation(api.audio.play, { campaignId, trackId: one });
    await pass(20_000);
    await gm.mutation(api.audio.pause, { campaignId });
    await pass(120_000);
    expect((await hears()).music).toBe("one");
    // Resumed at 20 s: 40 s are left.
    await gm.mutation(api.audio.resume, { campaignId });
    await pass(39_000);
    expect((await hears()).music).toBe("one");
    await pass(2_000);
    expect((await hears()).music).toBe("two");

    // Restarted by the GM 30 s in: the first start's timer must not cut the second play short.
    await gm.mutation(api.audio.play, { campaignId, trackId: one });
    await pass(30_000);
    await gm.mutation(api.audio.play, { campaignId, trackId: one });
    await pass(31_000);
    expect((await hears()).music).toBe("one");
    await pass(30_000);
    expect((await hears()).music).toBe("two");

    await gm.mutation(api.audio.play, { campaignId, trackId: one });
    await gm.mutation(api.audio.stop, { campaignId });
    await pass(61_000);
    expect((await hears()).music).toBeNull();
  });

  it("sets the timer when a playing track's length arrives or its repeat is switched off, and never for a repeating track", async () => {
    const { gm, campaignId, playlist, link, hears, pass } = await setup();
    const music = await playlist("Battle");
    const one = await link(music, "one");
    await link(music, "two");

    await gm.mutation(api.audio.play, { campaignId, trackId: one });
    await pass(10_000);
    await gm.mutation(api.audio.setDuration, { campaignId, trackId: one, durationMs: 60_000 });
    // A live stream's length and a second report within a second change nothing.
    await gm.mutation(api.audio.setDuration, { campaignId, trackId: one, durationMs: Number.POSITIVE_INFINITY });
    await gm.mutation(api.audio.setDuration, { campaignId, trackId: one, durationMs: 60_400 });
    await pass(49_000);
    expect((await hears()).music).toBe("one");
    await pass(2_000);
    expect((await hears()).music).toBe("two");

    await gm.mutation(api.audio.updateTrack, { campaignId, trackId: one, change: { repeat: true } });
    await gm.mutation(api.audio.play, { campaignId, trackId: one });
    await pass(200_000);
    expect((await hears()).music).toBe("one");
    // Switched off 200 s into a 60 s loop: its end has passed, so the table moves on at once.
    await gm.mutation(api.audio.updateTrack, { campaignId, trackId: one, change: { repeat: false } });
    await pass(1_000);
    expect((await hears()).music).toBe("two");
  });

  it("stops moving on by itself when no GM has acted for a long time", async () => {
    const { gm, campaignId, playlist, link, hears, pass } = await setup();
    const music = await playlist("Battle");
    const fiveHours = 5 * 60 * 60_000;
    expect(AUTO_ADVANCE_MS).toBeGreaterThan(2 * fiveHours);
    expect(AUTO_ADVANCE_MS).toBeLessThan(3 * fiveHours);
    const one = await link(music, "one", fiveHours);
    await gm.mutation(api.audio.play, { campaignId, trackId: one });
    // Its ends at 5 h and 10 h restart the one track; the end at 15 h is past the limit and stops the music.
    await pass(fiveHours + 1_000);
    expect((await hears()).music).toBe("one");
    await pass(fiveHours + 1_000);
    expect((await hears()).music).toBe("one");
    await pass(fiveHours + 1_000);
    expect((await hears()).music).toBeNull();
  });
});

describe("next() and a stale start (AV1)", () => {
  it("does nothing for a start time that is no longer the playing one, also in a one-track playlist", async () => {
    const { gm, player, campaignId, playlist, link } = await setup();
    const music = await playlist("Solo");
    const only = await link(music, "only");
    await gm.mutation(api.audio.play, { campaignId, trackId: only });
    const first = (await player.query(api.audio.nowPlaying, { campaignId })).track!.startedAt;
    await new Promise((resolve) => setTimeout(resolve, 5));
    // Two GM tabs report the same end: the first restarts the one track, the second must not restart it again.
    expect(await gm.mutation(api.audio.next, { campaignId, fromTrackId: only, fromStartedAt: first })).toEqual({ advanced: true });
    const second = (await player.query(api.audio.nowPlaying, { campaignId })).track!.startedAt;
    expect(second).toBeGreaterThan(first);
    expect(await gm.mutation(api.audio.next, { campaignId, fromTrackId: only, fromStartedAt: first })).toEqual({ advanced: false });
    expect((await player.query(api.audio.nowPlaying, { campaignId })).track!.startedAt).toBe(second);
  });
});
