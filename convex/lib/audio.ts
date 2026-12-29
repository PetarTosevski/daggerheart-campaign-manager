import { MAX_TRACKS } from "../../src/lib/domain/audio/index";
import { appError } from "../../src/lib/errors/app-error";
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

/** Bytes of the campaign's uploaded audio. */
export const uploadedBytes = (tracks: readonly Doc<"audioTracks">[]) => tracks.reduce((sum, t) => sum + (t.source.kind === "file" ? t.source.bytes : 0), 0);

/** The campaign's playback row, or null before the first play. */
export function playbackOf(ctx: QueryCtx, campaignId: Id<"campaigns">): Promise<Doc<"audioPlayback"> | null> {
  return ctx.db
    .query("audioPlayback")
    .withIndex("by_campaign", (q) => q.eq("campaignId", campaignId))
    .first();
}

type PlaybackPatch = Partial<Pick<Doc<"audioPlayback">, "trackId" | "playlistId" | "startedAt" | "pausedAt" | "shot">>;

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

/** Starts a track for the table from its beginning. */
export async function startTrack(ctx: MutationCtx, track: Doc<"audioTracks">): Promise<void> {
  await writePlayback(ctx, track.campaignId, { trackId: track._id, playlistId: track.playlistId, startedAt: Date.now(), pausedAt: undefined });
}

/**
 * Starts a playlist: its first track in order, a random one when it shuffles. False when it has no track or is a
 * soundboard (nothing changes). AU3 calls it when a linked combat map goes live.
 */
export async function startPlaylist(ctx: MutationCtx, playlist: Doc<"audioPlaylists">): Promise<boolean> {
  if (playlist.mode === "soundboard") return false;
  const tracks = await tracksOf(ctx, playlist._id);
  const first = playlist.mode === "shuffle" ? tracks[Math.floor(Math.random() * tracks.length)] : tracks[0];
  if (first === undefined) return false;
  await startTrack(ctx, first);
  return true;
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
 * Deletes tracks with their files. If one of them is what the table hears, the music stops; a one-shot naming one is
 * cleared (its sound is gone).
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
  for (const track of tracks) {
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
  await ctx.db.delete("audioTracks", track._id);
}
