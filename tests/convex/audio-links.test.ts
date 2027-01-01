// Music attached to a combat map (plan .omc/plans/audio-player.yaml, tracer AU3; docs/tasks/TASK-AU3-AUDIO-LINKS.md):
// setting a linked map live starts its playlist.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { startPlaceMusic } from "../../convex/lib/audio";
import { MAX_LAYERS } from "../../src/lib/domain/audio";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { errorCode, key, setupWithCampaign, stubSheet } from "./helpers";

async function setup() {
  const world = await setupWithCampaign();
  const { gm, campaignId } = world;
  const playlist = async (name: string, ...tracks: string[]) => {
    const { playlistId } = await gm.mutation(api.audio.createPlaylist, { campaignId, name });
    for (const track of tracks) await gm.mutation(api.audio.addUrlTrack, { campaignId, playlistId, url: `https://example.com/${track}.mp3` });
    return playlistId;
  };
  const map = async () => (await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() })).mapId;
  const hears = async () => (await gm.query(api.audio.nowPlaying, { campaignId })).track;
  const setLive = (mapId: string) => gm.mutation(api.combatMaps.setLive, { campaignId, mapId });
  const link = (target: string, playlistId: string | null) => gm.mutation(api.audio.setLink, { campaignId, target, playlistId });
  return { ...world, playlist, map, hears, setLive, link };
}

describe("combat map music (AU3)", () => {
  it("setting a linked map live starts its playlist; a map with no link leaves the music alone", async () => {
    const { playlist, map, hears, setLive, link } = await setup();
    const cave = await map();
    const road = await map();
    await link(cave, await playlist("Cave", "drips", "echo"));

    await setLive(road);
    expect(await hears()).toBeNull();
    await setLive(cave);
    expect(await hears()).toMatchObject({ name: "drips", playlist: "Cave" });
    // Back to the map with no music: what plays goes on.
    await setLive(road);
    expect(await hears()).toMatchObject({ name: "drips" });
  });

  it("does not restart a playlist that is already playing, and replaces another one", async () => {
    const { gm, campaignId, playlist, map, hears, setLive, link } = await setup();
    const cave = await map();
    const camp = await map();
    const cavePlaylist = await playlist("Cave", "drips", "echo");
    await link(cave, cavePlaylist);
    await link(camp, await playlist("Camp", "fire"));

    await setLive(cave);
    const first = (await hears())!;
    await gm.mutation(api.audio.next, { campaignId, fromTrackId: first.trackId });
    expect(await hears()).toMatchObject({ name: "echo" });
    await setLive(camp);
    expect(await hears()).toMatchObject({ name: "fire", playlist: "Camp" });
    await gm.mutation(api.audio.playPlaylist, { campaignId, playlistId: cavePlaylist });
    await gm.mutation(api.audio.next, { campaignId, fromTrackId: (await hears())!.trackId });
    await setLive(cave);
    // The Cave playlist was already on its second track: setting its map live leaves it there.
    expect(await hears()).toMatchObject({ name: "echo" });
  });

  it("an empty playlist or a soundboard starts nothing, and a deleted map's link goes with it", async () => {
    const { gm, campaignId, playlist, map, hears, setLive, link } = await setup();
    const hall = await map();
    const spare = await map();
    const empty = await playlist("Empty");
    await link(hall, empty);
    await setLive(hall);
    expect(await hears()).toBeNull();

    const board = await playlist("Board", "gong");
    await gm.mutation(api.audio.updatePlaylist, { campaignId, playlistId: board, change: { mode: "soundboard" } });
    await link(hall, board);
    await setLive(spare);
    await setLive(hall);
    expect(await hears()).toBeNull();

    await gm.mutation(api.combatMaps.remove, { campaignId, mapId: hall });
    expect((await gm.query(api.audio.library, { campaignId })).links).toEqual([]);
  });
});

// The same start for the world map's link (plan answers-0101, AL1); ending a scene calls it (AL2, below).
describe("starting the world map's playlist (AL1)", () => {
  async function world() {
    const base = await setup();
    const { t, gm, campaignId } = base;
    return {
      ...base,
      startWorld: () => t.run((ctx) => startPlaceMusic(ctx, campaignId, "world")),
      layers: async () => (await gm.query(api.audio.nowPlaying, { campaignId })).layers.length,
      change: (playlistId: string, change: { mode: "soundboard" } | { layered: boolean }) => gm.mutation(api.audio.updatePlaylist, { campaignId, playlistId, change }),
    };
  }

  it("replaces the music with the linked playlist and does not restart it", async () => {
    const { gm, campaignId, playlist, map, hears, setLive, link, startWorld } = await world();
    const cave = await map();
    await link(cave, await playlist("Cave", "drips"));
    await link("world", await playlist("Road", "walk", "ride"));
    await setLive(cave);
    await startWorld();
    expect(await hears()).toMatchObject({ name: "walk", playlist: "Road" });
    await gm.mutation(api.audio.next, { campaignId, fromTrackId: (await hears())!.trackId });
    await startWorld();
    expect(await hears()).toMatchObject({ name: "ride" });
  });

  it("changes nothing with no link, an empty playlist, a soundboard or a full set of layers", async () => {
    const { gm, campaignId, playlist, hears, link, startWorld, layers, change } = await world();
    await gm.mutation(api.audio.playPlaylist, { campaignId, playlistId: await playlist("Cave", "drips") });
    const same = async () => {
      const before = await hears();
      await startWorld();
      expect(await hears()).toEqual(before);
    };
    await same();
    await link("world", await playlist("Empty"));
    await same();
    const board = await playlist("Board", "gong");
    await change(board, { mode: "soundboard" });
    await link("world", board);
    await same();

    for (let i = 0; i < MAX_LAYERS; i++) {
      const layer = await playlist(`Layer ${i}`, "rain");
      await change(layer, { layered: true });
      await gm.mutation(api.audio.playPlaylist, { campaignId, playlistId: layer });
    }
    const wind = await playlist("Wind", "wind");
    await change(wind, { layered: true });
    await link("world", wind);
    await same();
    expect(await layers()).toBe(MAX_LAYERS);
  });
});

// Plan answers-0101, AL2 (user 2027-01-01): "End encounter and End scene: any scene ending brings the world map's
// playlist back, whether or not there was a fight." docs/tasks/TASK-AL2-WORLD-MUSIC-BYTES.md
describe("ending a scene starts the world map's playlist (AL2)", () => {
  async function table() {
    const base = await setup();
    const { gm, campaignId, playlist } = base;
    const cave = await playlist("Cave", "drips");
    const endScene = (idempotencyKey = key()) => gm.mutation(api.combatScenes.end, { campaignId, idempotencyKey });
    const endDashboard = (idempotencyKey = key()) => gm.mutation(api.scenes.end, { campaignId, idempotencyKey });
    const encounter = async () => {
      const { encounterId } = await gm.mutation(api.encounters.create, { campaignId, name: "Den", idempotencyKey: key() });
      await gm.mutation(api.encounters.start, { campaignId, encounterId });
      return encounterId;
    };
    const endEncounter = (encounterId: string) => gm.mutation(api.encounters.end, { campaignId, encounterId });
    const ways = {
      "End encounter": async () => void (await endEncounter(await encounter())),
      "End scene on the Combat Map": async () => void (await endScene()),
      "End scene on the dashboard": async () => void (await endDashboard()),
    };
    return {
      ...base,
      cave,
      playCave: () => gm.mutation(api.audio.playPlaylist, { campaignId, playlistId: cave }),
      now: () => gm.query(api.audio.nowPlaying, { campaignId }),
      change: (playlistId: string, change: { mode: "soundboard" } | { layered: boolean }) => gm.mutation(api.audio.updatePlaylist, { campaignId, playlistId, change }),
      encounter,
      endEncounter,
      endScene,
      endDashboard,
      ways,
    };
  }
  const WAYS = ["End encounter", "End scene on the Combat Map", "End scene on the dashboard"] as const;

  for (const way of WAYS) {
    it(`${way}: replaces the fight's music, also with nothing on the sheets to end`, async () => {
      const { playlist, link, hears, playCave, ways } = await table();
      await link("world", await playlist("Road", "walk", "ride"));
      await playCave();
      await ways[way]();
      expect(await hears()).toMatchObject({ name: "walk", playlist: "Road" });
    });

    it(`${way}: each guard leaves the music as it is`, async () => {
      const { gm, campaignId, playlist, link, now, playCave, change, ways } = await table();
      await playCave();
      const same = async () => {
        const before = await now();
        await ways[way]();
        expect(await now()).toEqual(before);
      };
      await same(); // no link
      await link("world", await playlist("Empty"));
      await same();
      const board = await playlist("Board", "gong");
      await change(board, { mode: "soundboard" });
      await link("world", board);
      await same();

      const road = await playlist("Road", "walk", "ride");
      await link("world", road);
      await gm.mutation(api.audio.playPlaylist, { campaignId, playlistId: road });
      await gm.mutation(api.audio.next, { campaignId, fromTrackId: (await now()).track!.trackId });
      await same(); // already playing, on its second track
      await gm.mutation(api.audio.pause, { campaignId });
      await same(); // paused

      for (let i = 0; i < MAX_LAYERS; i++) {
        const layer = await playlist(`Layer ${i}`, "rain");
        await change(layer, { layered: true });
        await gm.mutation(api.audio.playPlaylist, { campaignId, playlistId: layer });
      }
      const wind = await playlist("Wind", "wind");
      await change(wind, { layered: true });
      await link("world", wind);
      await same(); // full layers
    });
  }

  it("a retried End scene does not start the music again", async () => {
    const { playlist, link, hears, playCave, endScene, endDashboard } = await table();
    await link("world", await playlist("Road", "walk"));
    for (const end of [endScene, endDashboard]) {
      const again = key();
      await end(again);
      expect(await hears()).toMatchObject({ playlist: "Road" });
      await playCave();
      await end(again);
      expect(await hears()).toMatchObject({ playlist: "Cave" });
    }
  });

  it("ending an encounter that is not running is refused and starts nothing", async () => {
    const { gm, campaignId, playlist, link, hears, playCave, encounter, endEncounter } = await table();
    const code = (encounterId: string) => endEncounter(encounterId).then(() => "ok", errorCode);
    await link("world", await playlist("Road", "walk"));
    await playCave();
    const { encounterId: draft } = await gm.mutation(api.encounters.create, { campaignId, name: "Later", idempotencyKey: key() });
    expect(await code(draft)).toBe("ENCOUNTER_NOT_RUNNING");
    expect(await hears()).toMatchObject({ playlist: "Cave" });

    const den = await encounter();
    await endEncounter(den);
    await playCave();
    expect(await code(den)).toBe("ENCOUNTER_NOT_RUNNING");
    expect(await hears()).toMatchObject({ playlist: "Cave" });
  });

  it("ending the session starts nothing", async () => {
    const { gm, campaignId, playlist, link, hears, playCave } = await table();
    await link("world", await playlist("Road", "walk"));
    await gm.mutation(api.sessions.start, { campaignId, idempotencyKey: key() });
    await playCave();
    await gm.mutation(api.sessions.end, { campaignId, idempotencyKey: key() });
    expect(await hears()).toMatchObject({ playlist: "Cave" });
  });

  it("undoing the scene end brings the sheets back and leaves the music on", async () => {
    const { t, gm, campaignId, playlist, link, hears, playCave, endScene } = await table();
    await link("world", await playlist("Road", "walk"));
    await playCave();
    const characterId = await t.run(async (ctx) => {
      const ownerId = (await ctx.db.get("campaigns", campaignId))!.ownerId;
      const id = await ctx.db.insert("characters", { campaignId, ownerId, createdBy: ownerId, status: "active", sheet: stubSheet(), createdAt: 0, updatedAt: 0 });
      const sheet = readSheet((await ctx.db.get("characters", id))!.sheet);
      await saveSheet(ctx, id, { ...sheet, effects: [{ id: "s1", source: "Test", text: "scene", until: "scene", mods: {} }] });
      return id;
    });
    const effects = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", characterId))!.sheet).effects.length);
    const { ended, entryId } = await endScene();
    expect([ended, await effects()]).toEqual([1, 0]);
    expect(await hears()).toMatchObject({ playlist: "Road" });
    await gm.mutation(api.actionLog.undo, { entryId: entryId!, idempotencyKey: key() });
    expect(await effects()).toBe(1);
    expect(await hears()).toMatchObject({ playlist: "Road" });
  });
});
