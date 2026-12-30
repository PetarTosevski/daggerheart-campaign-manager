// Sounds placed on a combat map (plan .omc/plans/audio-player-v2.yaml, tracer AV4;
// docs/tasks/TASK-AV4-AUDIO-MAP-SOUNDS.md): the GM's edits and their limits, what each caller hears, and the deletes.
import { describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { DEFAULT_SPOT_RADIUS, MAX_SPOTS_PER_MAP } from "../../src/lib/domain/audio";
import { characterDraft } from "../fixtures/characters";
import { errorCode, key, setupWithCampaign } from "./helpers";

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

/** A campaign with a live 30 x 20 map, a player who owns Ash, the GM's own Bryn, and one track at half volume. */
async function setup() {
  const base = await setupWithCampaign();
  const { t, gm, other: player, campaignId } = base;
  await player.mutation(api.members.joinByCode, { code: await gm.mutation(api.members.rotateJoinCode, { campaignId }) });
  const { characterId: ash } = await player.mutation(api.characters.create, { campaignId, draft: characterDraft("Ash"), idempotencyKey: key() });
  const { characterId: bryn } = await gm.mutation(api.characters.create, { campaignId, draft: characterDraft("Bryn"), idempotencyKey: key() });
  const newMap = async () => (await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() })).mapId;
  const mapId = await newMap();
  const { playlistId } = await gm.mutation(api.audio.createPlaylist, { campaignId, name: "Places" });
  const link = async (name: string) => (await gm.mutation(api.audio.addUrlTrack, { campaignId, playlistId, url: `https://example.com/${name}.mp3` })).trackId;
  const fire = await link("fire");
  await gm.mutation(api.audio.updateTrack, { campaignId, trackId: fire, change: { volume: 0.5 } });

  /** Puts a character's token down with its centre on (x + 0.5, y + 0.5), or moves it there. */
  const stand = (characterId: Id<"characters">, x: number, y: number, on = mapId) =>
    t.run(async (ctx) => {
      const token = (await ctx.db.query("combatTokens").collect()).find((row) => row.mapId === on && row.ref.kind === "pc" && row.ref.characterId === characterId);
      if (token) await ctx.db.patch("combatTokens", token._id, { x, y });
      else await ctx.db.insert("combatTokens", { campaignId, mapId: on, ref: { kind: "pc", characterId }, side: "pc", x, y, size: 1, face: 0, light: "none", revealedTo: [] });
    });
  /** Places a track with its centre at (10.5, 10.5) and a radius of 10. */
  const place = async (trackId: string, on: string = mapId) => {
    const { spotId } = await gm.mutation(api.audioSpots.add, { campaignId, mapId: on, trackId });
    await gm.mutation(api.audioSpots.update, { campaignId, spotId, change: { x: 10.5, y: 10.5 } });
    await gm.mutation(api.audioSpots.update, { campaignId, spotId, change: { radius: 10 } });
    return spotId;
  };
  const hears = async (who: typeof gm) => (await who.query(api.audioSpots.heard, { campaignId })).map((s) => [s.name, s.gain]);
  const spots = () => t.run((ctx) => ctx.db.query("audioSpots").collect());
  return { ...base, player, ash, bryn, mapId, newMap, playlistId, link, fire, stand, place, hears, spots };
}

describe("placing sounds (AV4)", () => {
  it("adds a track in the middle of the map, changes one thing at a time within the limits, and removes it", async () => {
    const { gm, campaignId, mapId, fire } = await setup();
    const list = () => gm.query(api.audioSpots.list, { campaignId, mapId });
    const { spotId } = await gm.mutation(api.audioSpots.add, { campaignId, mapId, trackId: fire });
    const added = { _id: spotId, trackId: fire, name: "fire", x: 15, y: 10, radius: DEFAULT_SPOT_RADIUS, volume: 1, on: true };
    expect(await list()).toEqual([added]);

    const change = (c: { x: number; y: number } | { radius: number } | { volume: number } | { on: boolean }) => gm.mutation(api.audioSpots.update, { campaignId, spotId, change: c });
    await change({ x: 3.25, y: 7.5 });
    await change({ radius: 12 });
    await change({ volume: 0.4 });
    await change({ on: false });
    expect(await list()).toEqual([{ ...added, x: 3.25, y: 7.5, radius: 12, volume: 0.4, on: false }]);
    await change({ x: -5, y: 500 });
    await change({ radius: 900 });
    await change({ volume: 3 });
    expect(await list()).toEqual([{ ...added, x: 0, y: 20, radius: 60, volume: 1, on: false }]);
    await change({ radius: 0 });
    expect((await list())[0]!.radius).toBe(1);

    await gm.mutation(api.audioSpots.remove, { campaignId, spotId });
    expect(await list()).toEqual([]);
    expect(await code(change({ on: true }))).toBe("NOT_FOUND");
    expect(await code(gm.mutation(api.audioSpots.remove, { campaignId, spotId }))).toBe("NOT_FOUND");
  });

  it("refuses a sound past the cap, a draft, and another campaign's map, track or sound", async () => {
    const { t, gm, campaignId, mapId, fire, place } = await setup();
    const add = (map: string, trackId: string) => gm.mutation(api.audioSpots.add, { campaignId, mapId: map, trackId });
    const draftId = await t.run(async (ctx) => {
      const { _id, _creationTime, ...map } = (await ctx.db.get("combatMaps", mapId))!;
      void _creationTime;
      return ctx.db.insert("combatMaps", { ...map, live: false, draftOf: _id });
    });
    expect(await code(add(draftId, fire))).toBe("NOT_FOUND");
    expect(await gm.query(api.audioSpots.list, { campaignId, mapId: draftId })).toEqual([]);
    expect(await code(add("nonsense", fire))).toBe("NOT_FOUND");
    expect(await code(add(mapId, "nonsense"))).toBe("NOT_FOUND");

    const { campaignId: elsewhere } = await gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Elsewhere", idempotencyKey: key() });
    const { mapId: theirMap } = await gm.mutation(api.combatMaps.create, { campaignId: elsewhere, size: "small", idempotencyKey: key() });
    const { playlistId } = await gm.mutation(api.audio.createPlaylist, { campaignId: elsewhere, name: "Theirs" });
    const { trackId: theirTrack } = await gm.mutation(api.audio.addUrlTrack, { campaignId: elsewhere, playlistId, url: "https://example.com/x.mp3" });
    expect(await code(add(theirMap, fire))).toBe("NOT_FOUND");
    expect(await code(add(mapId, theirTrack))).toBe("NOT_FOUND");
    const { spotId: theirSpot } = await gm.mutation(api.audioSpots.add, { campaignId: elsewhere, mapId: theirMap, trackId: theirTrack });
    expect(await code(gm.mutation(api.audioSpots.update, { campaignId, spotId: theirSpot, change: { on: false } }))).toBe("NOT_FOUND");
    expect(await code(gm.mutation(api.audioSpots.remove, { campaignId, spotId: theirSpot }))).toBe("NOT_FOUND");
    expect(await gm.query(api.audioSpots.list, { campaignId, mapId: theirMap })).toEqual([]);

    for (let i = 0; i < MAX_SPOTS_PER_MAP; i++) await place(fire);
    expect(await code(add(mapId, fire))).toBe("INVALID");
  });
});

describe("hearing placed sounds (AV4)", () => {
  it("gives a player a gain by their own nearest token, and nothing out of earshot or without one", async () => {
    const { gm, player, ash, bryn, stand, place, fire, hears, campaignId } = await setup();
    const spotId = await place(fire);
    expect(await hears(player)).toEqual([]);
    // Someone else's token beside the sound is not the player's ear; the GM hears with it.
    await stand(bryn, 10, 10);
    expect(await hears(player)).toEqual([]);
    expect(await hears(gm)).toEqual([["fire", 0.5]]);

    await stand(ash, 10, 10);
    expect(await player.query(api.audioSpots.heard, { campaignId })).toEqual([{ spotId, trackId: fire, name: "fire", url: "https://example.com/fire.mp3", gain: 0.5 }]);
    await stand(ash, 15, 10);
    expect(await hears(player)).toEqual([["fire", 0.25]]);
    await stand(ash, 20, 10);
    expect(await hears(player)).toEqual([]);
    // The GM hears what the party hears: the nearest of all of them.
    expect(await hears(gm)).toEqual([["fire", 0.5]]);
    await stand(bryn, 18, 10);
    expect(await hears(gm)).toEqual([["fire", 0.1]]);

    await stand(ash, 10, 10);
    await gm.mutation(api.audioSpots.update, { campaignId, spotId, change: { volume: 0.5 } });
    expect(await hears(player)).toEqual([["fire", 0.25]]);
    await gm.mutation(api.audioSpots.update, { campaignId, spotId, change: { volume: 0 } });
    expect(await hears(player)).toEqual([]);
  });

  it("leaves out a sound that is off, on a map that is not live, or whose file is gone", async () => {
    const { t, gm, player, ash, stand, place, fire, hears, campaignId, mapId, newMap } = await setup();
    await stand(ash, 10, 10);
    const spotId = await place(fire);
    await gm.mutation(api.audioSpots.update, { campaignId, spotId, change: { on: false } });
    expect(await hears(player)).toEqual([]);
    await gm.mutation(api.audioSpots.update, { campaignId, spotId, change: { on: true } });
    expect(await hears(player)).toHaveLength(1);

    const second = await newMap();
    await stand(ash, 10, 10, second);
    await gm.mutation(api.combatMaps.setLive, { campaignId, mapId: second });
    expect(await hears(player)).toEqual([]);
    expect(await hears(gm)).toEqual([]);
    await gm.mutation(api.combatMaps.setLive, { campaignId, mapId });
    expect(await hears(player)).toHaveLength(1);

    // An uploaded track whose `files` row is gone has no address to play.
    await t.run(async (ctx) => {
      const track = (await ctx.db.get("audioTracks", fire))!;
      const storageId = await ctx.storage.store(new Blob(["x"]));
      const fileId = await ctx.db.insert("files", { storageId, campaignId, uploadedBy: (await ctx.db.get("campaigns", campaignId))!.ownerId, kind: "audio", refId: track.playlistId, createdAt: 0 });
      await ctx.db.patch("audioTracks", fire, { source: { kind: "file", fileId, bytes: 1 } });
      await ctx.db.delete("files", fileId);
    });
    expect(await hears(player)).toEqual([]);
  });
});

describe("what takes placed sounds with it (AV4)", () => {
  it("a deleted track and a deleted playlist", async () => {
    const { gm, campaignId, playlistId, link, fire, place, spots } = await setup();
    const river = await link("river");
    await place(fire);
    await place(fire);
    const kept = await place(river);
    await gm.mutation(api.audio.removeTrack, { campaignId, trackId: fire });
    expect((await spots()).map((s) => s._id)).toEqual([kept]);
    await gm.mutation(api.audio.removePlaylist, { campaignId, playlistId });
    expect(await spots()).toEqual([]);
  });

  it("an uploaded track the byte check refuses", async () => {
    vi.useFakeTimers();
    try {
      const { t, gm, campaignId, playlistId, place, spots } = await setup();
      // Text sent as audio/mpeg: accepted on its recorded type, then removed by the byte check. convex-test keeps no type.
      const storageId = await t.run(async (ctx) => {
        const id = await ctx.storage.store(new Blob(["not a sound at all"], { type: "audio/mpeg" }));
        await (ctx.db as unknown as { patch: (id: Id<"_storage">, value: Record<string, unknown>) => Promise<void> }).patch(id, { contentType: "audio/mpeg" });
        return id;
      });
      const added = await gm.mutation(api.audio.addFileTrack, { campaignId, playlistId, storageId });
      if (!added.ok) throw new Error("expected the recorded type to pass");
      await place(added.trackId);
      expect(await spots()).toHaveLength(1);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await t.run((ctx) => ctx.db.get("audioTracks", added.trackId))).toBeNull();
      expect(await spots()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a deleted map, also when its rows go in batches", async () => {
    const { t, gm, campaignId, mapId, newMap, fire, place, spots } = await setup();
    const second = await newMap();
    const kept = await place(fire, second);
    await place(fire);
    await gm.mutation(api.combatMaps.remove, { campaignId, mapId });
    expect((await spots()).map((s) => s._id)).toEqual([kept]);
    // The scheduled continuation on a map whose row is gone.
    await t.run((ctx) => ctx.db.delete("combatMaps", second));
    await t.mutation(internal.combatMaps.deleteChildren, { mapId: second });
    expect(await spots()).toEqual([]);
  });

  // The campaign's purge: tests/convex/cleanup.test.ts seeds an audioSpots row and expects no row left.
});

describe("placed sounds follow their map (AV4 follow-up)", () => {
  it("a duplicated map gets copies of its sounds", async () => {
    const { gm, campaignId, mapId, fire, place } = await setup();
    await place(fire);
    const { mapId: copyId } = await gm.mutation(api.combatMaps.duplicate, { campaignId, mapId, idempotencyKey: key() });
    const copied = await gm.query(api.audioSpots.list, { campaignId, mapId: copyId });
    expect(copied.map((s) => [s.trackId, s.x, s.y, s.radius, s.on])).toEqual([[fire, 10.5, 10.5, 10, true]]);
    expect(await gm.query(api.audioSpots.list, { campaignId, mapId })).toHaveLength(1);
  });

  it("publishing a map grown on its left and top moves its sounds with the content", async () => {
    const { gm, campaignId, mapId, fire, place } = await setup();
    await place(fire);
    await gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 4, top: 2, right: 0, bottom: 0 });
    expect(await gm.mutation(api.combatMapDraft.publish, { campaignId, mapId })).toEqual({ published: true });
    const [spot] = await gm.query(api.audioSpots.list, { campaignId, mapId });
    expect([spot!.x, spot!.y]).toEqual([14.5, 12.5]);
  });
});
