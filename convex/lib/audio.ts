import { MAX_LAYERS, MAX_TRACKS, msUntilEnd, nextTrackId } from "../../src/lib/domain/audio/index";
import { appError } from "../../src/lib/errors/app-error";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { deleteBlob } from "./fileClaims";

// The music and sound player's shared helpers (plan audio-player AU1; docs/tasks/TASK-AU1-AUDIO-SERVER.md): loaders
// that keep a playlist or track inside the caller's campaign, the one playback row, and the deletes that take a
// track's file and anything playing it along. The rules themselves are src/lib/domain/audio.

/** The campaign's playlist with this id; NOT_FOUND for a bad id or another campaign's. */
export async function loadPlaylist(ctx: QueryCtx, campaignId: Id<"campaigns">, playlistId: string): Promise<Doc<"audioPlaylists">> {
  const id = ctx.db.normalizeId("audioPlaylists", playlistId);
  const row = id === null ? null : await ctx.db.get("audioPlaylists", id);
  if (row === null || row.campaignId !== campaignId) throw appError("NOT_FOUND", "That playlist is gone.");
  return row;
}

/** The campaign's track with this id; NOT_FOUND for a bad id or another campaign's. */
export async function loadTrack(ctx: QueryCtx, campaignId: Id<"campaigns">, trackId: string): Promise<Doc<"audioTracks">> {
  const id = ctx.db.normalizeId("audioTracks", trackId);
  const row = id === null ? null : await ctx.db.get("audioTracks", id);
  if (row === null || row.campaignId !== campaignId) throw appError("NOT_FOUND", "That track is gone.");
  return row;
}

/** A playlist's tracks in playing order (a campaign holds at most MAX_TRACKS). */
export function tracksOf(ctx: QueryCtx, playlistId: Id<"audioPlaylists">): Promise<Doc<"audioTracks">[]> {
  return ctx.db
    .query("audioTracks")
    .withIndex("by_playlist", (q) => q.eq("playlistId", playlistId))
    .take(MAX_TRACKS);
}

/** Every track of the campaign (at most MAX_TRACKS, checked on add). */
export function campaignTracks(ctx: QueryCtx, campaignId: Id<"campaigns">): Promise<Doc<"audioTracks">[]> {
  return ctx.db
    .query("audioTracks")
    .withIndex("by_campaign", (q) => q.eq("campaignId", campaignId))
    .take(MAX_TRACKS + 1);
}

/** A track's address for a listener: the stored link, or the uploaded file's URL (null when the file is gone). */
export async function trackUrl(ctx: QueryCtx, track: Doc<"audioTracks">): Promise<string | null> {
  if (track.source.kind === "url") return track.source.url;
  const file = await ctx.db.get("files", track.source.fileId);
  return file === null ? null : ctx.storage.getUrl(file.storageId).catch(() => null);
}

/** Bytes of the campaign's uploaded audio. */
export const uploadedBytes = (tracks: readonly Doc<"audioTracks">[]) => tracks.reduce((sum, t) => sum + (t.source.kind === "file" ? t.source.bytes : 0), 0);

/** The campaign's playback row, or null before the first play. */
export function playbackOf(ctx: QueryCtx, campaignId: Id<"campaigns">): Promise<Doc<"audioPlayback"> | null> {
  return ctx.db
    .query("audioPlayback")
    .withIndex("by_campaign", (q) => q.eq("campaignId", campaignId))
    .first();
}

type PlaybackPatch = Partial<Pick<Doc<"audioPlayback">, "trackId" | "playlistId" | "startedAt" | "pausedAt" | "shot" | "touchedAt">>;

/** Writes the campaign's playback row (made on the first write). An `undefined` field is cleared. */
export async function writePlayback(ctx: MutationCtx, campaignId: Id<"campaigns">, patch: PlaybackPatch): Promise<void> {
  const row = await playbackOf(ctx, campaignId);
  const now = Date.now();
  if (row === null) {
    const set = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as PlaybackPatch;
    await ctx.db.insert("audioPlayback", { campaignId, ...set, updatedAt: now });
    return;
  }
  await ctx.db.patch("audioPlayback", row._id, { ...patch, updatedAt: now });
}

/** Silence: no track, playlist or position. The last one-shot stays (it has played). */
export const SILENCE: PlaybackPatch = { trackId: undefined, playlistId: undefined, startedAt: undefined, pausedAt: undefined };

/** The campaign's playing layers (at most MAX_LAYERS; the take leaves room to see a row too many). */
export function layersOf(ctx: QueryCtx, campaignId: Id<"campaigns">): Promise<Doc<"audioLayers">[]> {
  return ctx.db
    .query("audioLayers")
    .withIndex("by_campaign", (q) => q.eq("campaignId", campaignId))
    .take(MAX_LAYERS * 4);
}

/**
 * Something that is playing (plan audio-player-v2 AV1): the one music channel (the `audioPlayback` row) or a layer
 * (an `audioLayers` row). `touchedAt`: when a GM last acted on it (see AUTO_ADVANCE_MS).
 */
export type Channel =
  | { kind: "music"; trackId: Id<"audioTracks">; playlistId: Id<"audioPlaylists"> | undefined; startedAt: number; pausedAt: number | undefined; touchedAt: number }
  | { kind: "layer"; rowId: Id<"audioLayers">; trackId: Id<"audioTracks">; playlistId: Id<"audioPlaylists">; startedAt: number; pausedAt: undefined; touchedAt: number };

/** Every playing channel of the campaign: the music (when a track plays or is paused) and the layers. */
export async function channelsOf(ctx: QueryCtx, campaignId: Id<"campaigns">): Promise<Channel[]> {
  const playback = await playbackOf(ctx, campaignId);
  const layers = await layersOf(ctx, campaignId);
  const music: Channel[] =
    playback?.trackId === undefined || playback.startedAt === undefined
      ? []
      : [{ kind: "music", trackId: playback.trackId, playlistId: playback.playlistId, startedAt: playback.startedAt, pausedAt: playback.pausedAt, touchedAt: playback.touchedAt ?? playback.updatedAt }];
  return [...music, ...layers.map((l): Channel => ({ kind: "layer", rowId: l._id, trackId: l.trackId, playlistId: l.playlistId, startedAt: l.startedAt, pausedAt: undefined, touchedAt: l.touchedAt }))];
}

/** Stops one channel: the music goes silent, a layer's row is deleted. */
export async function stopChannel(ctx: MutationCtx, campaignId: Id<"campaigns">, channel: Channel): Promise<void> {
  if (channel.kind === "music") await writePlayback(ctx, campaignId, SILENCE);
  else await ctx.db.delete("audioLayers", channel.rowId);
}

/**
 * The server moves a channel on by itself (no GM page open) for this long after a GM last acted on it; then the
 * channel stops instead, so a forgotten playlist does not run scheduled functions for ever.
 */
export const AUTO_ADVANCE_MS = 12 * 60 * 60 * 1000;

/**
 * Schedules the move to the next track for the moment this one ends, when its length is known and it does not
 * repeat. `audio.advance` acts only if the same track with the same start time still plays, so a pause, skip or
 * stop in between makes it do nothing.
 */
export async function scheduleAdvance(ctx: MutationCtx, track: Doc<"audioTracks">, startedAt: number): Promise<void> {
  if (track.repeat || track.durationMs === undefined) return;
  await ctx.scheduler.runAfter(msUntilEnd(startedAt, track.durationMs, Date.now()), internal.audio.advance, { campaignId: track.campaignId, trackId: track._id, startedAt });
}

/**
 * Starts a track for the table from its beginning: on its playlist's own layer when the playlist is layered (INVALID
 * past MAX_LAYERS), else as the music. `touchedAt` is passed on by the server's own advance; absent = a GM acted now.
 */
export async function startTrack(ctx: MutationCtx, track: Doc<"audioTracks">, playlist: Doc<"audioPlaylists">, touchedAt?: number): Promise<void> {
  const startedAt = Date.now();
  const touched = touchedAt ?? startedAt;
  if (playlist.layered === true && playlist.mode !== "soundboard") {
    const layers = await layersOf(ctx, track.campaignId);
    const own = layers.find((l) => l.playlistId === playlist._id);
    if (own !== undefined) await ctx.db.patch("audioLayers", own._id, { trackId: track._id, startedAt, touchedAt: touched });
    else if (layers.length >= MAX_LAYERS) throw appError("INVALID", `At most ${MAX_LAYERS} layers play at once. Stop one first.`);
    else await ctx.db.insert("audioLayers", { campaignId: track.campaignId, playlistId: playlist._id, trackId: track._id, startedAt, touchedAt: touched });
  } else {
    await writePlayback(ctx, track.campaignId, { trackId: track._id, playlistId: track.playlistId, startedAt, pausedAt: undefined, touchedAt: touched });
  }
  await scheduleAdvance(ctx, track, startedAt);
}

/**
 * Starts a playlist: its first track in order, a random one when it shuffles. Nothing changes when it has no track
 * ("empty"), is a soundboard, or is a layer with MAX_LAYERS others playing ("full").
 */
export async function startPlaylist(ctx: MutationCtx, playlist: Doc<"audioPlaylists">): Promise<"started" | "empty" | "soundboard" | "full"> {
  if (playlist.mode === "soundboard") return "soundboard";
  const tracks = await tracksOf(ctx, playlist._id);
  const first = playlist.mode === "shuffle" ? tracks[Math.floor(Math.random() * tracks.length)] : tracks[0];
  if (first === undefined) return "empty";
  if (playlist.layered === true) {
    const layers = await layersOf(ctx, playlist.campaignId);
    if (layers.length >= MAX_LAYERS && !layers.some((l) => l.playlistId === playlist._id)) return "full";
  }
  await startTrack(ctx, first, playlist);
  return "started";
}

/** The playlist attached to a place (plan audio-player AU3: `audioLinks`; "world" or a combat map's id), or null. */
export function musicLinkOf(ctx: QueryCtx, campaignId: Id<"campaigns">, target: string): Promise<Doc<"audioLinks"> | null> {
  return ctx.db
    .query("audioLinks")
    .withIndex("by_campaign_target", (q) => q.eq("campaignId", campaignId).eq("target", target))
    .first();
}

/**
 * The table moved to a place: its attached playlist starts (a combat map set live, plan audio-player AU3). Nothing
 * changes when the place has no playlist, when that playlist is already playing as the music or as a layer (it does not
 * restart), or when it is empty, a soundboard, or a layer with the most layers already playing (audio-player-v2 AV1).
 */
export async function startPlaceMusic(ctx: MutationCtx, campaignId: Id<"campaigns">, target: string): Promise<void> {
  const link = await musicLinkOf(ctx, campaignId, target);
  if (link === null) return;
  if ((await channelsOf(ctx, campaignId)).some((channel) => channel.playlistId === link.playlistId)) return;
  const playlist = await ctx.db.get("audioPlaylists", link.playlistId);
  if (playlist !== null) await startPlaylist(ctx, playlist);
}

/**
 * Moves the channel that plays `trackId` on to its playlist's next track (in order, wrapping; a random other one when
 * it shuffles); a soundboard or an emptied playlist stops the channel. It acts only while that track still plays and,
 * when `startedAt` is given, only for that start, so two GM tabs, a retry or the server's own timer never skip twice
 * (also in a one-track playlist, where the next track has the same id). False when nothing changed.
 *
 * `auto` (the server's timer, `audio.advance`): also nothing while paused, for a track that repeats now, or before the
 * track's stored length has passed (its length was corrected after this timer was set; the newer timer acts). Past
 * AUTO_ADVANCE_MS without a GM's action the channel stops.
 */
export async function advanceFrom(ctx: MutationCtx, campaignId: Id<"campaigns">, trackId: string, startedAt: number | undefined, auto: boolean): Promise<boolean> {
  const channel = (await channelsOf(ctx, campaignId)).find((c) => c.trackId === trackId);
  if (channel === undefined || (startedAt !== undefined && channel.startedAt !== startedAt)) return false;
  const now = Date.now();
  if (auto) {
    const current = await ctx.db.get("audioTracks", channel.trackId);
    if (channel.pausedAt !== undefined || current === null || current.repeat) return false;
    if (current.durationMs === undefined || now < channel.startedAt + current.durationMs - 500) return false;
    if (now - channel.touchedAt > AUTO_ADVANCE_MS) {
      await stopChannel(ctx, campaignId, channel);
      return true;
    }
  }
  const playlist = channel.playlistId === undefined ? null : await ctx.db.get("audioPlaylists", channel.playlistId);
  const tracks = playlist === null ? [] : await tracksOf(ctx, playlist._id);
  const id = playlist === null ? null : nextTrackId<Id<"audioTracks">>(playlist.mode, tracks.map((t) => t._id), channel.trackId, (n) => Math.floor(Math.random() * n));
  const track = tracks.find((t) => t._id === id);
  if (track === undefined || playlist === null) await stopChannel(ctx, campaignId, channel);
  else await startTrack(ctx, track, playlist, auto ? channel.touchedAt : undefined);
  return true;
}

/**
 * One read for all of a track's placed sounds: more than the maps of a campaign can hold (30 maps with
 * MAX_SPOTS_PER_MAP each).
 */
const TRACK_SPOTS_TAKE = 1000;

/** Deletes a track's sounds placed on combat maps (plan audio-player-v2 AV4). */
async function deleteTrackSpots(ctx: MutationCtx, trackId: Id<"audioTracks">): Promise<void> {
  const spots = await ctx.db
    .query("audioSpots")
    .withIndex("by_track", (q) => q.eq("trackId", trackId))
    .take(TRACK_SPOTS_TAKE);
  for (const spot of spots) await ctx.db.delete("audioSpots", spot._id);
}

/** Deletes an uploaded track's `files` row and bytes (a linked track has none). */
async function deleteTrackFile(ctx: MutationCtx, track: Doc<"audioTracks">): Promise<void> {
  if (track.source.kind !== "file") return;
  const file = await ctx.db.get("files", track.source.fileId);
  if (file === null) return;
  await ctx.db.delete("files", file._id);
  await deleteBlob(ctx, file.storageId);
}

/**
 * Deletes tracks with their files. If one of them is what the table hears, the music stops, and a layer playing one
 * stops; a one-shot naming one is cleared (its sound is gone). Their sounds placed on combat maps go too.
 */
export async function deleteTracks(ctx: MutationCtx, campaignId: Id<"campaigns">, tracks: readonly Doc<"audioTracks">[]): Promise<void> {
  if (tracks.length === 0) return;
  const ids = new Set<string>(tracks.map((t) => t._id));
  const playback = await playbackOf(ctx, campaignId);
  if (playback !== null) {
    const stop = playback.trackId !== undefined && ids.has(playback.trackId);
    const shotGone = playback.shot !== undefined && ids.has(playback.shot.trackId);
    if (stop || shotGone) await writePlayback(ctx, campaignId, { ...(stop ? SILENCE : {}), ...(shotGone ? { shot: undefined } : {}) });
  }
  for (const layer of await layersOf(ctx, campaignId)) if (ids.has(layer.trackId)) await ctx.db.delete("audioLayers", layer._id);
  for (const track of tracks) {
    await deleteTrackSpots(ctx, track._id);
    await deleteTrackFile(ctx, track);
    await ctx.db.delete("audioTracks", track._id);
  }
}

/** The byte check's verdict on an uploaded track (`lib/files:rejectUpload`): the track that uses the file goes. */
export async function detachAudioFile(ctx: MutationCtx, file: Doc<"files">): Promise<void> {
  const playlistId = ctx.db.normalizeId("audioPlaylists", file.refId);
  if (playlistId === null) return;
  const track = (await tracksOf(ctx, playlistId)).find((t) => t.source.kind === "file" && t.source.fileId === file._id);
  if (track === undefined) return;
  // The caller deletes the `files` row and blob; here only the track and what plays it.
  const playback = await playbackOf(ctx, file.campaignId);
  if (playback?.trackId === track._id) await writePlayback(ctx, file.campaignId, SILENCE);
  if (playback?.shot?.trackId === track._id) await writePlayback(ctx, file.campaignId, { shot: undefined });
  for (const layer of await layersOf(ctx, file.campaignId)) if (layer.trackId === track._id) await ctx.db.delete("audioLayers", layer._id);
  await deleteTrackSpots(ctx, track._id);
  await ctx.db.delete("audioTracks", track._id);
}
