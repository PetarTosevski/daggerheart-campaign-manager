// The music and sound player on the server (plan .omc/plans/audio-player.yaml, tracer AU1;
// docs/tasks/TASK-AU1-AUDIO-SERVER.md): playlists, tracks, uploads, what the table hears, and the deletes.
import { describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { MAX_AUDIO_CAMPAIGN_BYTES, MAX_AUDIO_FILE_BYTES, MAX_PLAYLISTS } from "../../src/lib/domain/audio";
import { errorCode, setupWithCampaign } from "./helpers";

const MP3 = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4]);
const HTML = new TextEncoder().encode("<!doctype html><script>alert(1)</script>");

async function setup() {
  const base = await setupWithCampaign();
  const { t, gm, campaignId } = base;
  // A player at the table: a member who is not the GM.
  const playerId = await t.run((ctx) => ctx.db.insert("users", { email: "listener@example.com", emailVerificationTime: 1 }));
  await t.run((ctx) => ctx.db.insert("campaignMembers", { campaignId, userId: playerId, joinedAt: 0, lastOpenedAt: 0 }));
  const world = { ...base, player: t.withIdentity({ subject: `${playerId}|session` }) };
  // convex-test records no content type or size override, so set what an upload would carry.
  const store = (contentType: string, bytes: Uint8Array = MP3, size?: number) =>
    t.run(async (c) => {
      const id = await c.storage.store(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: contentType }));
      await (c.db as unknown as { patch: (id: Id<"_storage">, value: Record<string, unknown>) => Promise<void> }).patch(id, { contentType, ...(size === undefined ? {} : { size }) });
      return id;
    });
  const blobExists = (storageId: Id<"_storage">) => t.run(async (c) => (await c.db.system.get("_storage", storageId)) !== null);
  const { playlistId } = await gm.mutation(api.audio.createPlaylist, { campaignId, name: "  Tavern   night " });
  const library = () => gm.query(api.audio.library, { campaignId });
  const link = async (name: string) => (await gm.mutation(api.audio.addUrlTrack, { campaignId, playlistId, url: `https://example.com/${name}.mp3` })).trackId;
  const hears = async () => (await world.player.query(api.audio.nowPlaying, { campaignId })).track?.name ?? null;
  return { ...world, playlistId, store, blobExists, library, link, hears };
}

describe("audio playlists and tracks (AU1)", () => {
  it("keeps playlists and tracks in order, with cleaned names and clamped values", async () => {
    const { gm, campaignId, playlistId, library, link } = await setup();
    const a = await link("first_song");
    const b = await link("second");
    await gm.mutation(api.audio.updateTrack, { campaignId, trackId: a, change: { volume: 7 } });
    await gm.mutation(api.audio.updateTrack, { campaignId, trackId: b, change: { name: "  Boss  fight " } });
    await gm.mutation(api.audio.updateTrack, { campaignId, trackId: b, change: { repeat: true } });
    await gm.mutation(api.audio.updatePlaylist, { campaignId, playlistId, change: { fadeMs: 999_999 } });
    await gm.mutation(api.audio.updatePlaylist, { campaignId, playlistId, change: { mode: "shuffle" } });
    await gm.mutation(api.audio.moveTrack, { campaignId, trackId: b, direction: "up" });
    await gm.mutation(api.audio.moveTrack, { campaignId, trackId: b, direction: "up" });
    const [playlist] = (await library()).playlists;
    expect(playlist).toMatchObject({ name: "Tavern night", mode: "shuffle", fadeMs: 10_000 });
    expect(playlist!.tracks.map((t) => [t.name, t.volume, t.repeat, t.source])).toEqual([
      ["Boss fight", 1, true, "url"],
      ["first song", 1, false, "url"],
    ]);
    expect(playlist!.tracks[1]!.url).toBe("https://example.com/first_song.mp3");
  });

  it("refuses a link that is not https, a playlist past the cap and another campaign's ids", async () => {
    const { gm, campaignId, playlistId, link } = await setup();
    const add = (url: string) => gm.mutation(api.audio.addUrlTrack, { campaignId, playlistId, url }).catch((e) => e);
    expect(errorCode(await add("http://example.com/a.mp3"))).toBe("INVALID");
    expect(errorCode(await add("javascript:alert(1)"))).toBe("INVALID");
    for (let i = 1; i < MAX_PLAYLISTS; i++) await gm.mutation(api.audio.createPlaylist, { campaignId, name: "" });
    expect(errorCode(await gm.mutation(api.audio.createPlaylist, { campaignId, name: "one more" }).catch((e) => e))).toBe("INVALID");

    const other = await setupWithCampaign();
    const trackId = await link("mine");
    expect(errorCode(await other.gm.mutation(api.audio.play, { campaignId: other.campaignId, trackId }).catch((e) => e))).toBe("NOT_FOUND");
    expect(errorCode(await other.gm.mutation(api.audio.removePlaylist, { campaignId: other.campaignId, playlistId }).catch((e) => e))).toBe("NOT_FOUND");
    expect(errorCode(await other.gm.mutation(api.audio.setLink, { campaignId: other.campaignId, target: "world", playlistId }).catch((e) => e))).toBe("NOT_FOUND");
  });
});

describe("audio uploads (AU1)", () => {
  it("adds an allowed file as a track and deletes a refused one", async () => {
    const { gm, campaignId, playlistId, store, blobExists, library } = await setup();
    const add = (storageId: Id<"_storage">) => gm.mutation(api.audio.addFileTrack, { campaignId, playlistId, storageId, name: "Rain" });

    const good = await store("audio/mpeg");
    expect(await add(good)).toMatchObject({ ok: true });
    // Claimed: the same file cannot be added twice.
    expect(errorCode(await add(good).catch((e) => e))).toBe("NOT_FOUND");

    const wrongType = await store("video/mp4");
    expect(await add(wrongType)).toMatchObject({ ok: false, code: "INVALID" });
    expect(await blobExists(wrongType)).toBe(false);

    const tooBig = await store("audio/mpeg", MP3, MAX_AUDIO_FILE_BYTES + 1);
    expect(await add(tooBig)).toMatchObject({ ok: false, code: "INVALID" });
    expect(await blobExists(tooBig)).toBe(false);

    const lib = await library();
    expect(lib.playlists[0]!.tracks.map((t) => [t.name, t.source])).toEqual([["Rain", "file"]]);
    expect(lib.bytesUsed).toBe(MP3.length);
    expect(lib.bytesMax).toBe(MAX_AUDIO_CAMPAIGN_BYTES);
  });

  it("takes files of 100 MB until the campaign holds 2 GB, then refuses and deletes the next", async () => {
    const { gm, campaignId, playlistId, store, blobExists, library } = await setup();
    const MB = 1024 * 1024;
    const add = (storageId: Id<"_storage">) => gm.mutation(api.audio.addFileTrack, { campaignId, playlistId, storageId });
    for (let i = 0; i < 20; i++) expect(await add(await store("audio/ogg", MP3, 100 * MB))).toMatchObject({ ok: true });
    // 48 MB are left: one byte more does not fit, exactly that does.
    const over = await store("audio/ogg", MP3, 48 * MB + 1);
    expect(await add(over)).toMatchObject({ ok: false, code: "INVALID" });
    expect(await blobExists(over)).toBe(false);
    expect(await add(await store("audio/ogg", MP3, 48 * MB))).toMatchObject({ ok: true });
    expect((await library()).bytesUsed).toBe(2048 * MB);
    const next = await store("audio/ogg");
    expect(await add(next)).toMatchObject({ ok: false, code: "INVALID" });
    expect(await blobExists(next)).toBe(false);
  });

  it("the byte check removes a track whose bytes are not audio, and stops it if it is playing", async () => {
    vi.useFakeTimers();
    try {
      const { t, gm, campaignId, playlistId, store, blobExists, library, hears } = await setup();
      const real = await store("audio/mpeg", MP3);
      const fake = await store("audio/mpeg", HTML);
      await gm.mutation(api.audio.addFileTrack, { campaignId, playlistId, storageId: real, name: "Real" });
      const added = await gm.mutation(api.audio.addFileTrack, { campaignId, playlistId, storageId: fake, name: "Fake" });
      if (!added.ok) throw new Error("expected the recorded type to pass");
      await gm.mutation(api.audio.play, { campaignId, trackId: added.trackId });
      expect(await hears()).toBe("Fake");
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect((await library()).playlists[0]!.tracks.map((x) => x.name)).toEqual(["Real"]);
      expect(await blobExists(fake)).toBe(false);
      expect(await blobExists(real)).toBe(true);
      expect(await hears()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what the table hears (AU1)", () => {
  it("plays, pauses, resumes and stops for every member", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const { gm, player, campaignId, link } = await setup();
      const now = () => player.query(api.audio.nowPlaying, { campaignId });
      expect(await now()).toEqual({ track: null, layers: [], shot: null });
      const trackId = await link("road");
      await gm.mutation(api.audio.play, { campaignId, trackId });
      expect((await now()).track).toMatchObject({ trackId, name: "road", playlist: "Tavern night", url: "https://example.com/road.mp3", startedAt: 1_000_000, volume: 1, repeat: false });
      vi.setSystemTime(1_004_000);
      await gm.mutation(api.audio.pause, { campaignId });
      expect((await now()).track).toMatchObject({ pausedAt: 4000 });
      vi.setSystemTime(1_010_000);
      await gm.mutation(api.audio.resume, { campaignId });
      const resumed = (await now()).track!;
      expect(resumed.pausedAt).toBeUndefined();
      expect(resumed.startedAt).toBe(1_006_000);
      await gm.mutation(api.audio.stop, { campaignId });
      expect((await now()).track).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("next moves on once per track: a second call for the same track does nothing", async () => {
    const { gm, campaignId, playlistId, link, hears } = await setup();
    const a = await link("a");
    await link("b");
    await link("c");
    await gm.mutation(api.audio.playPlaylist, { campaignId, playlistId });
    expect(await hears()).toBe("a");
    expect(await gm.mutation(api.audio.next, { campaignId, fromTrackId: a })).toEqual({ advanced: true });
    // The GM's second tab heard the same track end.
    expect(await gm.mutation(api.audio.next, { campaignId, fromTrackId: a })).toEqual({ advanced: false });
    expect(await hears()).toBe("b");
  });

  it("wraps in order, picks another track when shuffling, and a soundboard only fires one-shots", async () => {
    const { gm, player, campaignId, playlistId, link, hears } = await setup();
    const a = await link("a");
    const b = await link("b");
    await gm.mutation(api.audio.play, { campaignId, trackId: b });
    await gm.mutation(api.audio.next, { campaignId, fromTrackId: b });
    expect(await hears()).toBe("a");
    await gm.mutation(api.audio.updatePlaylist, { campaignId, playlistId, change: { mode: "shuffle" } });
    await gm.mutation(api.audio.next, { campaignId, fromTrackId: a });
    expect(await hears()).toBe("b");

    await gm.mutation(api.audio.updatePlaylist, { campaignId, playlistId, change: { mode: "soundboard" } });
    expect(errorCode(await gm.mutation(api.audio.playPlaylist, { campaignId, playlistId }).catch((e) => e))).toBe("INVALID");
    await gm.mutation(api.audio.shot, { campaignId, trackId: a });
    const heard = await player.query(api.audio.nowPlaying, { campaignId });
    expect(heard.shot).toMatchObject({ url: "https://example.com/a.mp3", volume: 1 });
    // The music under the one-shot goes on.
    expect(heard.track?.name).toBe("b");
    // A soundboard track that ends leads nowhere.
    await gm.mutation(api.audio.next, { campaignId, fromTrackId: b });
    expect(await hears()).toBeNull();
  });

  it("deleting what plays stops it and deletes its file; deleting a playlist takes its tracks and links", async () => {
    const { gm, campaignId, playlistId, store, blobExists, library, link, hears } = await setup();
    const storageId = await store("audio/mpeg");
    const added = await gm.mutation(api.audio.addFileTrack, { campaignId, playlistId, storageId, name: "Storm" });
    if (!added.ok) throw new Error("expected ok");
    await gm.mutation(api.audio.play, { campaignId, trackId: added.trackId });
    await gm.mutation(api.audio.shot, { campaignId, trackId: added.trackId });
    await gm.mutation(api.audio.removeTrack, { campaignId, trackId: added.trackId });
    expect(await hears()).toBeNull();
    expect((await gm.query(api.audio.nowPlaying, { campaignId })).shot).toBeNull();
    expect(await blobExists(storageId)).toBe(false);

    const second = await store("audio/mpeg");
    await gm.mutation(api.audio.addFileTrack, { campaignId, playlistId, storageId: second });
    const linked = await link("z");
    await gm.mutation(api.audio.setLink, { campaignId, target: "world", playlistId });
    await gm.mutation(api.audio.play, { campaignId, trackId: linked });
    await gm.mutation(api.audio.removePlaylist, { campaignId, playlistId });
    expect(await hears()).toBeNull();
    expect(await blobExists(second)).toBe(false);
    expect(await library()).toMatchObject({ playlists: [], links: [], bytesUsed: 0 });
  });
});

describe("audio place links (AU1)", () => {
  it("one playlist per place; null detaches; a combat map must be this campaign's", async () => {
    const { gm, campaignId, playlistId, library } = await setup();
    const { playlistId: other } = await gm.mutation(api.audio.createPlaylist, { campaignId, name: "Battle" });
    const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: crypto.randomUUID() });
    await gm.mutation(api.audio.setLink, { campaignId, target: "world", playlistId });
    await gm.mutation(api.audio.setLink, { campaignId, target: "world", playlistId: other });
    await gm.mutation(api.audio.setLink, { campaignId, target: mapId, playlistId });
    expect((await library()).links).toEqual(expect.arrayContaining([{ target: "world", playlistId: other }, { target: mapId, playlistId }]));
    expect((await library()).links).toHaveLength(2);
    await gm.mutation(api.audio.setLink, { campaignId, target: "world", playlistId: null });
    expect((await library()).links).toEqual([{ target: mapId, playlistId }]);
    expect(errorCode(await gm.mutation(api.audio.setLink, { campaignId, target: "nope", playlistId }).catch((e) => e))).toBe("NOT_FOUND");
  });
});

describe("campaign purge (AU1)", () => {
  it("removes playlists, tracks, playback, links and uploaded audio", async () => {
    vi.useFakeTimers();
    try {
      const { t, gm, campaignId, playlistId, store, blobExists, link } = await setup();
      const storageId = await store("audio/mpeg");
      await gm.mutation(api.audio.addFileTrack, { campaignId, playlistId, storageId });
      await gm.mutation(api.audio.play, { campaignId, trackId: await link("x") });
      await gm.mutation(api.audio.setLink, { campaignId, target: "world", playlistId });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      await t.run((c) => c.db.patch("campaigns", campaignId, { deletedAt: 1 }));
      await t.mutation(internal.cleanup.purgeCampaign, { campaignId });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const left = await t.run(async (c) => {
        const counts: Record<string, number> = {};
        for (const table of ["audioPlaylists", "audioTracks", "audioPlayback", "audioLinks"] as const) counts[table] = (await c.db.query(table).collect()).length;
        return counts;
      });
      expect(left).toEqual({ audioPlaylists: 0, audioTracks: 0, audioPlayback: 0, audioLinks: 0 });
      expect(await blobExists(storageId)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
