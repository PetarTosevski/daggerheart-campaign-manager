import { v, type Infer } from "convex/values";

import {
  clampFade,
  clampVolume,
  cleanName,
  cleanTrackUrl,
  DEFAULT_FADE_MS,
  isAllowedAudio,
  MAX_AUDIO_CAMPAIGN_BYTES,
  MAX_AUDIO_FILE_BYTES,
  MAX_PLAYLIST_NAME,
  MAX_PLAYLISTS,
  MAX_TRACK_NAME,
  MAX_TRACKS,
  nameFromSource,
  nextTrackId,
} from "../src/lib/domain/audio/index";
import { appError } from "../src/lib/errors/app-error";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  campaignTracks,
  deleteTracks,
  loadPlaylist,
  loadTrack,
  playbackOf,
  SILENCE,
  startPlaylist,
  startTrack,
  tracksOf,
  uploadedBytes,
  writePlayback,
} from "./lib/audio";
import { claimFile, isClaimed } from "./lib/fileClaims";
import { campaignQuery, gmMutation, gmQuery } from "./lib/functions";
import { playlistModeValidator } from "./tables/audio";

/**
 * The music and sound player (plan .omc/plans/audio-player.yaml, AU1; docs/tasks/TASK-AU1-AUDIO-SERVER.md). The GM
 * keeps playlists and decides what the table hears; every member reads `nowPlaying` and plays it on their own device
 * from the shared start time. Only the GM (and co-GMs) may call anything but `nowPlaying`.
 */

// ---------------------------------------------------------------- reads

/** A track's address for a listener: the stored link, or the uploaded file's URL (null when the file is gone). */
async function trackUrl(ctx: QueryCtx, track: Doc<"audioTracks">): Promise<string | null> {
  if (track.source.kind === "url") return track.source.url;
  const file = await ctx.db.get("files", track.source.fileId);
  return file === null ? null : ctx.storage.getUrl(file.storageId).catch(() => null);
}

const nowPlayingValidator = v.object({
  /** The table's music; null = silence. */
  track: v.union(
    v.null(),
    v.object({
      trackId: v.id("audioTracks"),
      name: v.string(),
      playlist: v.string(),
      url: v.union(v.string(), v.null()),
      volume: v.number(),
      repeat: v.boolean(),
      fadeMs: v.number(),
      /** The server time (ms) of the track's position 0. */
      startedAt: v.number(),
      /** Set while paused: the position (ms) it stopped at. */
      pausedAt: v.optional(v.number()),
    }),
  ),
  /** The last one-shot sound: played once per `nonce`, and only while `at` is recent. */
  shot: v.union(v.null(), v.object({ url: v.string(), volume: v.number(), at: v.number(), nonce: v.number() })),
});
export type NowPlaying = Infer<typeof nowPlayingValidator>;

/**
 * What the table hears, for every member of the campaign (players too): the playing track with its address, the GM's
 * volume for it and its start time, and the last one-shot. Names are shown to players as they are.
 */
export const nowPlaying = campaignQuery({
  need: "view",
  args: {},
  returns: nowPlayingValidator,
  handler: async (ctx): Promise<NowPlaying> => {
    const playback = await playbackOf(ctx, ctx.campaign._id);
    if (playback === null) return { track: null, shot: null };
    const track = playback.trackId === undefined ? null : await ctx.db.get("audioTracks", playback.trackId);
    const playlist = track === null ? null : await ctx.db.get("audioPlaylists", track.playlistId);
    const shotTrack = playback.shot === undefined ? null : await ctx.db.get("audioTracks", playback.shot.trackId);
    const shotUrl = shotTrack === null ? null : await trackUrl(ctx, shotTrack);
    return {
      track:
        track === null || playlist === null || playback.startedAt === undefined
          ? null
          : {
              trackId: track._id,
              name: track.name,
              playlist: playlist.name,
              url: await trackUrl(ctx, track),
              volume: track.volume,
              repeat: track.repeat,
              fadeMs: playlist.fadeMs,
              startedAt: playback.startedAt,
              ...(playback.pausedAt === undefined ? {} : { pausedAt: playback.pausedAt }),
            },
      shot: playback.shot === undefined || shotTrack === null || shotUrl === null ? null : { url: shotUrl, volume: shotTrack.volume, at: playback.shot.at, nonce: playback.shot.nonce },
    };
  },
});

const libraryValidator = v.object({
  playlists: v.array(
    v.object({
      _id: v.id("audioPlaylists"),
      name: v.string(),
      mode: playlistModeValidator,
      fadeMs: v.number(),
      tracks: v.array(
        v.object({
          _id: v.id("audioTracks"),
          name: v.string(),
          volume: v.number(),
          repeat: v.boolean(),
          source: v.union(v.literal("file"), v.literal("url")),
          url: v.union(v.string(), v.null()),
        }),
      ),
    }),
  ),
  /** Playlists attached to places: "world" or a combat map's id. */
  links: v.array(v.object({ target: v.string(), playlistId: v.id("audioPlaylists") })),
  bytesUsed: v.number(),
  bytesMax: v.number(),
});

/** GM: every playlist with its tracks in order, the place links and how much of the upload room is used. */
export const library = gmQuery({
  args: {},
  returns: libraryValidator,
  handler: async (ctx): Promise<Infer<typeof libraryValidator>> => {
    const campaignId = ctx.campaign._id;
    const playlists = await ctx.db
      .query("audioPlaylists")
      .withIndex("by_campaign", (q) => q.eq("campaignId", campaignId))
      .take(MAX_PLAYLISTS);
    const all = await campaignTracks(ctx, campaignId);
    const links = await ctx.db
      .query("audioLinks")
      .withIndex("by_campaign_target", (q) => q.eq("campaignId", campaignId))
      .take(100);
    return {
      playlists: await Promise.all(
        playlists.map(async (p) => ({
          _id: p._id,
          name: p.name,
          mode: p.mode,
          fadeMs: p.fadeMs,
          tracks: await Promise.all(
            all
              .filter((t) => t.playlistId === p._id)
              .sort((a, b) => a.order - b.order)
              .map(async (t) => ({ _id: t._id, name: t.name, volume: t.volume, repeat: t.repeat, source: t.source.kind, url: await trackUrl(ctx, t) })),
          ),
        })),
      ),
      links: links.map((l) => ({ target: l.target, playlistId: l.playlistId })),
      bytesUsed: uploadedBytes(all),
      bytesMax: MAX_AUDIO_CAMPAIGN_BYTES,
    };
  },
});

// ---------------------------------------------------------------- playlists

/** GM: a new, empty playlist. */
export const createPlaylist = gmMutation({
  args: { name: v.string(), mode: v.optional(playlistModeValidator) },
  returns: v.object({ playlistId: v.id("audioPlaylists") }),
  handler: async (ctx, { name, mode }) => {
    const campaignId = ctx.campaign._id;
    const count = (
      await ctx.db
        .query("audioPlaylists")
        .withIndex("by_campaign", (q) => q.eq("campaignId", campaignId))
        .take(MAX_PLAYLISTS)
    ).length;
    if (count >= MAX_PLAYLISTS) throw appError("INVALID", `A campaign holds at most ${MAX_PLAYLISTS} playlists. Delete one first.`);
    const playlistId = await ctx.db.insert("audioPlaylists", {
      campaignId,
      name: cleanName(name, MAX_PLAYLIST_NAME, `Playlist ${count + 1}`),
      mode: mode ?? "sequential",
      fadeMs: DEFAULT_FADE_MS,
      createdAt: Date.now(),
    });
    return { playlistId };
  },
});

/** GM: one change to a playlist: its name, mode or fade (rule 12: a single field). */
export const updatePlaylist = gmMutation({
  args: {
    playlistId: v.string(),
    change: v.union(v.object({ name: v.string() }), v.object({ mode: playlistModeValidator }), v.object({ fadeMs: v.number() })),
  },
  returns: v.null(),
  handler: async (ctx, { playlistId, change }) => {
    const playlist = await loadPlaylist(ctx, ctx.campaign._id, playlistId);
    if ("name" in change) await ctx.db.patch("audioPlaylists", playlist._id, { name: cleanName(change.name, MAX_PLAYLIST_NAME, playlist.name) });
    else if ("mode" in change) await ctx.db.patch("audioPlaylists", playlist._id, { mode: change.mode });
    else await ctx.db.patch("audioPlaylists", playlist._id, { fadeMs: clampFade(change.fadeMs) });
    return null;
  },
});

/** GM: deletes a playlist with its tracks, their files and its place links; music playing from it stops. */
export const removePlaylist = gmMutation({
  args: { playlistId: v.string() },
  returns: v.null(),
  handler: async (ctx, { playlistId }) => {
    const playlist = await loadPlaylist(ctx, ctx.campaign._id, playlistId);
    await deleteTracks(ctx, ctx.campaign._id, await tracksOf(ctx, playlist._id));
    const links = await ctx.db
      .query("audioLinks")
      .withIndex("by_playlist", (q) => q.eq("playlistId", playlist._id))
      .take(100);
    for (const link of links) await ctx.db.delete("audioLinks", link._id);
    await ctx.db.delete("audioPlaylists", playlist._id);
    return null;
  },
});

// ---------------------------------------------------------------- tracks

/** The place a new track takes: after the playlist's last. Refuses a campaign at its track cap. */
async function nextOrder(ctx: MutationCtx, playlist: Doc<"audioPlaylists">, all: readonly Doc<"audioTracks">[]): Promise<number> {
  if (all.length >= MAX_TRACKS) throw appError("INVALID", `A campaign holds at most ${MAX_TRACKS} tracks. Delete some first.`);
  return all.filter((t) => t.playlistId === playlist._id).reduce((max, t) => Math.max(max, t.order), -1) + 1;
}

/** GM: an upload URL for an audio file. Rate-limited (uploadUrl). */
export const uploadUrl = gmMutation({
  rateLimit: "uploadUrl",
  args: {},
  returns: v.string(),
  handler: async (ctx) => ctx.storage.generateUploadUrl(),
});

const addResultValidator = v.union(
  v.object({ ok: v.literal(true), trackId: v.id("audioTracks") }),
  v.object({ ok: v.literal(false), code: v.literal("INVALID"), message: v.string() }),
);

/**
 * GM: a just-uploaded audio file as a playlist's last track. The file must be unclaimed, of an allowed audio type, at
 * most 20 MB, and fit the campaign's 300 MB; otherwise it is deleted and the result is `{ ok: false }` (as
 * `combatMaps.attachImage`, CF16). The byte check then removes a file whose bytes are not audio, with its track.
 */
export const addFileTrack = gmMutation({
  args: { playlistId: v.string(), storageId: v.id("_storage"), name: v.optional(v.string()) },
  returns: addResultValidator,
  handler: async (ctx, { playlistId, storageId, name }): Promise<Infer<typeof addResultValidator>> => {
    const campaignId = ctx.campaign._id;
    // The target is checked first, so a refusal below never leaves a file for a playlist the caller cannot use.
    const playlist = await loadPlaylist(ctx, campaignId, playlistId);
    const meta = await ctx.db.system.get("_storage", storageId);
    // Only an unclaimed file may be added, so the rejections below only ever delete unclaimed files.
    if (meta === null || (await isClaimed(ctx, storageId))) throw appError("NOT_FOUND");
    const refuse = async (message: string) => {
      await ctx.storage.delete(storageId);
      return { ok: false as const, code: "INVALID" as const, message };
    };
    if (!isAllowedAudio(meta, MAX_AUDIO_FILE_BYTES)) return refuse("Tracks must be MP3, OGG, WAV, FLAC, M4A or WebM files of at most 20 MB.");
    const all = await campaignTracks(ctx, campaignId);
    if (uploadedBytes(all) + meta.size > MAX_AUDIO_CAMPAIGN_BYTES) return refuse("This campaign's 300 MB of uploaded audio is full. Delete a track, or add this one as a link.");
    if (all.length >= MAX_TRACKS) return refuse(`A campaign holds at most ${MAX_TRACKS} tracks. Delete some first.`);
    const order = await nextOrder(ctx, playlist, all);
    const fileId = await claimFile(ctx, { storageId, campaignId, uploadedBy: ctx.user._id, kind: "audio", refId: playlist._id });
    const trackId = await ctx.db.insert("audioTracks", {
      campaignId,
      playlistId: playlist._id,
      name: cleanName(name ?? "", MAX_TRACK_NAME, "Track"),
      source: { kind: "file", fileId, bytes: meta.size },
      volume: 1,
      repeat: false,
      order,
      createdAt: Date.now(),
    });
    return { ok: true, trackId };
  },
});

/** GM: a direct https link to an audio file as a playlist's last track. The server never fetches it. */
export const addUrlTrack = gmMutation({
  args: { playlistId: v.string(), url: v.string(), name: v.optional(v.string()) },
  returns: v.object({ trackId: v.id("audioTracks") }),
  handler: async (ctx, { playlistId, url, name }) => {
    const campaignId = ctx.campaign._id;
    const playlist = await loadPlaylist(ctx, campaignId, playlistId);
    const clean = cleanTrackUrl(url);
    if (clean === null) throw appError("INVALID", "A linked track needs an https:// address of an audio file.");
    const order = await nextOrder(ctx, playlist, await campaignTracks(ctx, campaignId));
    const trackId = await ctx.db.insert("audioTracks", {
      campaignId,
      playlistId: playlist._id,
      name: cleanName(name ?? "", MAX_TRACK_NAME, nameFromSource(clean)),
      source: { kind: "url", url: clean },
      volume: 1,
      repeat: false,
      order,
      createdAt: Date.now(),
    });
    return { trackId };
  },
});

/** GM: one change to a track: its name, volume (for the table) or repeat. */
export const updateTrack = gmMutation({
  args: { trackId: v.string(), change: v.union(v.object({ name: v.string() }), v.object({ volume: v.number() }), v.object({ repeat: v.boolean() })) },
  returns: v.null(),
  handler: async (ctx, { trackId, change }) => {
    const track = await loadTrack(ctx, ctx.campaign._id, trackId);
    if ("name" in change) await ctx.db.patch("audioTracks", track._id, { name: cleanName(change.name, MAX_TRACK_NAME, track.name) });
    else if ("volume" in change) await ctx.db.patch("audioTracks", track._id, { volume: clampVolume(change.volume) });
    else await ctx.db.patch("audioTracks", track._id, { repeat: change.repeat });
    return null;
  },
});

/** GM: moves a track one place up or down its playlist. At the end already: nothing changes. */
export const moveTrack = gmMutation({
  args: { trackId: v.string(), direction: v.union(v.literal("up"), v.literal("down")) },
  returns: v.null(),
  handler: async (ctx, { trackId, direction }) => {
    const track = await loadTrack(ctx, ctx.campaign._id, trackId);
    const tracks = await tracksOf(ctx, track.playlistId);
    const index = tracks.findIndex((t) => t._id === track._id);
    const other = tracks[index + (direction === "up" ? -1 : 1)];
    if (index < 0 || other === undefined) return null;
    await ctx.db.patch("audioTracks", track._id, { order: other.order });
    await ctx.db.patch("audioTracks", other._id, { order: track.order });
    return null;
  },
});

/** GM: deletes a track and its file; if the table is hearing it, the music stops. */
export const removeTrack = gmMutation({
  args: { trackId: v.string() },
  returns: v.null(),
  handler: async (ctx, { trackId }) => {
    const track = await loadTrack(ctx, ctx.campaign._id, trackId);
    await deleteTracks(ctx, ctx.campaign._id, [track]);
    return null;
  },
});

// ---------------------------------------------------------------- playback

/** GM: plays a track for the table from its beginning. */
export const play = gmMutation({
  args: { trackId: v.string() },
  returns: v.null(),
  handler: async (ctx, { trackId }) => {
    await startTrack(ctx, await loadTrack(ctx, ctx.campaign._id, trackId));
    return null;
  },
});

/** GM: plays a playlist: its first track, or a random one when it shuffles. INVALID for a soundboard or an empty one. */
export const playPlaylist = gmMutation({
  args: { playlistId: v.string() },
  returns: v.null(),
  handler: async (ctx, { playlistId }) => {
    const playlist = await loadPlaylist(ctx, ctx.campaign._id, playlistId);
    if (!(await startPlaylist(ctx, playlist))) {
      throw appError("INVALID", playlist.mode === "soundboard" ? "A soundboard plays one sound at a time." : "That playlist has no tracks yet.");
    }
    return null;
  },
});

/** GM: pauses the table's music where it is. Nothing playing, or paused already: nothing changes. */
export const pause = gmMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const playback = await playbackOf(ctx, ctx.campaign._id);
    if (playback?.trackId === undefined || playback.startedAt === undefined || playback.pausedAt !== undefined) return null;
    await writePlayback(ctx, ctx.campaign._id, { pausedAt: Math.max(0, Date.now() - playback.startedAt) });
    return null;
  },
});

/** GM: goes on from where the music was paused. */
export const resume = gmMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const playback = await playbackOf(ctx, ctx.campaign._id);
    if (playback?.trackId === undefined || playback.pausedAt === undefined) return null;
    await writePlayback(ctx, ctx.campaign._id, { startedAt: Date.now() - playback.pausedAt, pausedAt: undefined });
    return null;
  },
});

/** GM: stops the table's music. */
export const stop = gmMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if ((await playbackOf(ctx, ctx.campaign._id))?.trackId !== undefined) await writePlayback(ctx, ctx.campaign._id, SILENCE);
    return null;
  },
});

/**
 * GM: moves on from `fromTrackId` to its playlist's next track (in order, wrapping; a random other one when it
 * shuffles). Called by the Skip button and by the GM's browser when a track ends. It only acts while `fromTrackId` is
 * still what plays, so two GM tabs, or a retry, never skip twice. A soundboard or an emptied playlist goes silent.
 */
export const next = gmMutation({
  args: { fromTrackId: v.string() },
  returns: v.object({ advanced: v.boolean() }),
  handler: async (ctx, { fromTrackId }) => {
    const campaignId = ctx.campaign._id;
    const playback = await playbackOf(ctx, campaignId);
    if (playback?.trackId === undefined || playback.trackId !== fromTrackId) return { advanced: false };
    const playlist = playback.playlistId === undefined ? null : await ctx.db.get("audioPlaylists", playback.playlistId);
    const tracks = playlist === null ? [] : await tracksOf(ctx, playlist._id);
    const id = playlist === null ? null : nextTrackId<Id<"audioTracks">>(playlist.mode, tracks.map((t) => t._id), playback.trackId, (n) => Math.floor(Math.random() * n));
    const track = tracks.find((t) => t._id === id);
    if (track === undefined) await writePlayback(ctx, campaignId, SILENCE);
    else await startTrack(ctx, track);
    return { advanced: true };
  },
});

/** GM: plays a track once for the table, over whatever music is playing (the soundboard). */
export const shot = gmMutation({
  args: { trackId: v.string() },
  returns: v.null(),
  handler: async (ctx, { trackId }) => {
    const track = await loadTrack(ctx, ctx.campaign._id, trackId);
    await writePlayback(ctx, ctx.campaign._id, { shot: { trackId: track._id, at: Date.now(), nonce: Math.floor(Math.random() * 1e9) } });
    return null;
  },
});

// ---------------------------------------------------------------- place links

/**
 * GM: attaches a playlist to a place, or detaches it (`playlistId: null`). `target` is "world" (the world map) or one
 * of the campaign's combat maps. One playlist per place.
 */
export const setLink = gmMutation({
  args: { target: v.string(), playlistId: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { target, playlistId }) => {
    const campaignId = ctx.campaign._id;
    if (target !== "world") {
      const mapId = ctx.db.normalizeId("combatMaps", target);
      const map = mapId === null ? null : await ctx.db.get("combatMaps", mapId);
      if (map === null || map.campaignId !== campaignId || map.draftOf !== undefined) throw appError("NOT_FOUND", "That map is gone.");
    }
    const playlist = playlistId === null ? null : await loadPlaylist(ctx, campaignId, playlistId);
    const existing = await ctx.db
      .query("audioLinks")
      .withIndex("by_campaign_target", (q) => q.eq("campaignId", campaignId).eq("target", target))
      .first();
    if (playlist === null) {
      if (existing !== null) await ctx.db.delete("audioLinks", existing._id);
    } else if (existing === null) await ctx.db.insert("audioLinks", { campaignId, target, playlistId: playlist._id });
    else await ctx.db.patch("audioLinks", existing._id, { playlistId: playlist._id });
    return null;
  },
});
