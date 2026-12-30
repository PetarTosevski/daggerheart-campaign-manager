import { api } from "../../../convex/_generated/api";
import type { TableNames } from "../../../convex/_generated/dataModel";
import { key } from "../helpers";
import type { Area } from "./harness";

/**
 * Authz matrix: the music and sound player (plan audio-player AU1, docs/tasks/TASK-AU1-AUDIO-SERVER.md). Every member
 * reads what the table hears (`nowPlaying`, and `audioSpots.heard` for sounds on the live map); everything else is the GM's. What they do: tests/convex/audio.test.ts, audio-spots.test.ts.
 */
const ids = { playlistId: "", trackId: "", mapId: "", spotId: "" };

const audio: Area = {
  area: "audio",
  setup: async (w) => {
    const gm = w.as("gm");
    const { playlistId } = await gm.mutation(api.audio.createPlaylist, { campaignId: w.campaignId, name: "Matrix" });
    const { trackId } = await gm.mutation(api.audio.addUrlTrack, { campaignId: w.campaignId, playlistId, url: "https://example.com/a.mp3" });
    await gm.mutation(api.audio.addUrlTrack, { campaignId: w.campaignId, playlistId, url: "https://example.com/b.mp3" });
    ids.playlistId = playlistId;
    ids.trackId = trackId;
    const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId: w.campaignId, size: "small", idempotencyKey: key() });
    ids.mapId = mapId;
    ids.spotId = (await gm.mutation(api.audioSpots.add, { campaignId: w.campaignId, mapId, trackId })).spotId;
    // An unclaimed stored file for `addFileTrack` (refused as not audio and deleted, which is still "access granted").
    const storageId = await w.t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array([0x49, 0x44, 0x33])], { type: "audio/mpeg" })));
    w.use("_storage" as TableNames, storageId);
  },
  entries: [
    { fn: api.audio.nowPlaying, access: "view" },
    { fn: api.audio.library, access: "gm" },
    { fn: api.audio.createPlaylist, access: "gm", args: () => ({ name: "Another" }) },
    { fn: api.audio.updatePlaylist, access: "gm", args: () => ({ playlistId: ids.playlistId, change: { name: "Renamed" } }) },
    { fn: api.audio.uploadUrl, access: "gm" },
    { fn: api.audio.addUrlTrack, access: "gm", args: () => ({ playlistId: ids.playlistId, url: "https://example.com/c.mp3" }) },
    { fn: api.audio.addFileTrack, access: "gm", args: () => ({ playlistId: ids.playlistId }) },
    { fn: api.audio.updateTrack, access: "gm", args: () => ({ trackId: ids.trackId, change: { volume: 0.5 } }) },
    { fn: api.audio.moveTrack, access: "gm", args: () => ({ trackId: ids.trackId, direction: "down" }) },
    { fn: api.audio.setDuration, access: "gm", args: () => ({ trackId: ids.trackId, durationMs: 60_000 }) },
    { fn: api.audio.play, access: "gm", args: () => ({ trackId: ids.trackId }) },
    { fn: api.audio.playPlaylist, access: "gm", args: () => ({ playlistId: ids.playlistId }) },
    { fn: api.audio.pause, access: "gm" },
    { fn: api.audio.resume, access: "gm" },
    { fn: api.audio.next, access: "gm", args: () => ({ fromTrackId: ids.trackId }) },
    { fn: api.audio.shot, access: "gm", args: () => ({ trackId: ids.trackId }) },
    { fn: api.audio.stop, access: "gm" },
    { fn: api.audio.setLink, access: "gm", args: () => ({ target: "world", playlistId: ids.playlistId }) },
    { fn: api.audioSpots.heard, access: "view" },
    { fn: api.audioSpots.list, access: "gm", args: () => ({ mapId: ids.mapId }) },
    { fn: api.audioSpots.add, access: "gm", args: () => ({ mapId: ids.mapId, trackId: ids.trackId }) },
    { fn: api.audioSpots.update, access: "gm", args: () => ({ spotId: ids.spotId, change: { on: false } }) },
    { fn: api.audioSpots.remove, access: "gm", args: () => ({ spotId: ids.spotId }) },
    { fn: api.audio.removeTrack, access: "gm", args: () => ({ trackId: ids.trackId }) },
    { fn: api.audio.removePlaylist, access: "gm", args: () => ({ playlistId: ids.playlistId }) },
  ],
};

export default audio;
