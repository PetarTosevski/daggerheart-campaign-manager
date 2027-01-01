// Music attached to a combat map (plan .omc/plans/audio-player.yaml, tracer AU3; docs/tasks/TASK-AU3-AUDIO-LINKS.md):
// setting a linked map live starts its playlist.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { startPlaceMusic } from "../../convex/lib/audio";
import { MAX_LAYERS } from "../../src/lib/domain/audio";
import { key, setupWithCampaign } from "./helpers";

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

// The same start for the world map's link (plan answers-0101, AL1). No mutation calls it with "world" yet: see
// docs/tasks/TASK-AL1-AUDIO-LIMITS-WORLD.md, "Open".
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
