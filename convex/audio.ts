import { v, type Infer } from "convex/values";

import {
  clampFade,
  clampVolume,
  cleanDuration,
  cleanName,
  cleanTrackUrl,
  DEFAULT_FADE_MS,
  isAllowedAudio,
  MAX_AUDIO_CAMPAIGN_BYTES,
  MAX_AUDIO_FILE_BYTES,
  MAX_LAYERS,
  MAX_PLAYLIST_NAME,
  MAX_PLAYLISTS,
  MAX_TRACK_NAME,
  MAX_TRACKS,
  nameFromSource,
} from "../src/lib/domain/audio/index";
import { appError } from "../src/lib/errors/app-error";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import {
  advanceFrom,
  campaignTracks,
  channelsOf,
  deleteTracks,
  layersOf,
  loadPlaylist,
  loadTrack,
  playbackOf,
  scheduleAdvance,
  startPlaylist,
  startTrack,
  stopChannel,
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

/** A playing track as a listener needs it: the music, or one layer. */
const playingValidator = v.object({
  trackId: v.id("audioTracks"),
  playlistId: v.id("audioPlaylists"),
  name: v.string(),
  playlist: v.string(),
  url: v.union(v.string(), v.null()),
  volume: v.number(),
  repeat: v.boolean(),
  fadeMs: v.number(),
  /** The track's length (ms) when a GM's device has reported it. A GM's device reports it while it is absent. */
  durationMs: v.optional(v.number()),
  /** The server time (ms) of the track's position 0. */
  startedAt: v.number(),
  /** Set while paused (the music only): the position (ms) it stopped at. */
  pausedAt: v.optional(v.number()),
});

const nowPlayingValidator = v.object({
  /** The table's music; null = silence. */
  track: v.union(v.null(), playingValidator),
  /** The layers playing alongside it (ambience), at most MAX_LAYERS. */
  layers: v.array(playingValidator),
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
    const campaignId = ctx.campaign._id;
    const playback = await playbackOf(ctx, campaignId);
    const layers = await layersOf(ctx, campaignId);
    const playing = async (trackId: Doc<"audioTracks">["_id"], startedAt: number, pausedAt?: number): Promise<Infer<typeof playingValidator> | null> => {
      const track = await ctx.db.get("audioTracks", trackId);
      const playlist = track === null ? null : await ctx.db.get("audioPlaylists", track.playlistId);
      if (track === null || playlist === null) return null;
      return {
        trackId: track._id,
        playlistId: playlist._id,
        name: track.name,
        playlist: playlist.name,
        url: await trackUrl(ctx, track),
        volume: track.volume,
        repeat: track.repeat,
        fadeMs: playlist.fadeMs,
        ...(track.durationMs === undefined ? {} : { durationMs: track.durationMs }),
        startedAt,
        ...(pausedAt === undefined ? {} : { pausedAt }),
      };
    };
    const shotTrack = playback?.shot === undefined ? null : await ctx.db.get("audioTracks", playback.shot.trackId);
    const shotUrl = shotTrack === null ? null : await trackUrl(ctx, shotTrack);
    return {
      track: playback?.trackId === undefined || playback.startedAt === undefined ? null : await playing(playback.trackId, playback.startedAt, playback.pausedAt),
      layers: (await Promise.all(layers.map((l) => playing(l.trackId, l.startedAt)))).filter((l) => l !== null),
      shot: playback?.shot === undefined || shotTrack === null || shotUrl === null ? null : { url: shotUrl, volume: shotTrack.volume, at: playback.shot.at, nonce: playback.shot.nonce },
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
      /** Plays alongside the music, on its own channel. */
      layered: v.boolean(),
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
          layered: p.layered === true,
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

/** Stops whatever plays from a playlist: the music when it is this playlist's, and its layer. */
async function stopPlaylist(ctx: MutationCtx, playlist: Doc<"audioPlaylists">): Promise<void> {
  for (const channel of await channelsOf(ctx, playlist.campaignId)) if (channel.playlistId === playlist._id) await stopChannel(ctx, playlist.campaignId, channel);
}

/**
 * GM: one change to a playlist: its name, mode, fade, or whether it is a layer (rule 12: a single field). Changing
 * `layered` stops what the playlist plays (it would be on the wrong channel).
 */
export const updatePlaylist = gmMutation({
  args: {
    playlistId: v.string(),
    change: v.union(v.object({ name: v.string() }), v.object({ mode: playlistModeValidator }), v.object({ fadeMs: v.number() }), v.object({ layered: v.boolean() })),
  },
  returns: v.null(),
  handler: async (ctx, { playlistId, change }) => {
    const playlist = await loadPlaylist(ctx, ctx.campaign._id, playlistId);
    if ("name" in change) await ctx.db.patch("audioPlaylists", playlist._id, { name: cleanName(change.name, MAX_PLAYLIST_NAME, playlist.name) });
    else if ("mode" in change) await ctx.db.patch("audioPlaylists", playlist._id, { mode: change.mode });
    else if ("layered" in change) {
      if ((playlist.layered === true) !== change.layered) {
        await stopPlaylist(ctx, playlist);
        await ctx.db.patch("audioPlaylists", playlist._id, { layered: change.layered });
      }
    } else await ctx.db.patch("audioPlaylists", playlist._id, { fadeMs: clampFade(change.fadeMs) });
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

/** Sets the server's end-of-track timer for a track that is playing now (not paused). */
async function scheduleIfPlaying(ctx: MutationCtx, track: Doc<"audioTracks">): Promise<void> {
  const channel = (await channelsOf(ctx, track.campaignId)).find((c) => c.trackId === track._id);
  if (channel !== undefined && channel.pausedAt === undefined) await scheduleAdvance(ctx, track, channel.startedAt);
}

/** GM: one change to a track: its name, volume (for the table) or repeat. */
export const updateTrack = gmMutation({
  args: { trackId: v.string(), change: v.union(v.object({ name: v.string() }), v.object({ volume: v.number() }), v.object({ repeat: v.boolean() })) },
  returns: v.null(),
  handler: async (ctx, { trackId, change }) => {
    const track = await loadTrack(ctx, ctx.campaign._id, trackId);
    if ("name" in change) await ctx.db.patch("audioTracks", track._id, { name: cleanName(change.name, MAX_TRACK_NAME, track.name) });
    else if ("volume" in change) await ctx.db.patch("audioTracks", track._id, { volume: clampVolume(change.volume) });
    else {
      await ctx.db.patch("audioTracks", track._id, { repeat: change.repeat });
      // Repeat switched off while the track plays: the server's timer for its end was never set.
      if (!change.repeat && track.repeat) await scheduleIfPlaying(ctx, { ...track, repeat: false });
    }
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

/**
 * GM: the track's length, reported by the GM's device when it has loaded the track (its `loadedmetadata` event). Stored
 * when none is known or it differs by more than a second; if the track is playing, the server's timer for its end is
 * set. An unusable length (a live stream) changes nothing.
 */
export const setDuration = gmMutation({
  args: { trackId: v.string(), durationMs: v.number() },
  returns: v.null(),
  handler: async (ctx, { trackId, durationMs }) => {
    const track = await loadTrack(ctx, ctx.campaign._id, trackId);
    const clean = cleanDuration(durationMs);
    if (clean === null || (track.durationMs !== undefined && Math.abs(track.durationMs - clean) <= 1000)) return null;
    await ctx.db.patch("audioTracks", track._id, { durationMs: clean });
    await scheduleIfPlaying(ctx, { ...track, durationMs: clean });
    return null;
  },
});

/** GM: plays a track for the table from its beginning (as the music, or on its playlist's layer). */
export const play = gmMutation({
  args: { trackId: v.string() },
  returns: v.null(),
  handler: async (ctx, { trackId }) => {
    const track = await loadTrack(ctx, ctx.campaign._id, trackId);
    await startTrack(ctx, track, await loadPlaylist(ctx, ctx.campaign._id, track.playlistId));
    return null;
  },
});

/** GM: plays a playlist: its first track, or a random one when it shuffles. INVALID for a soundboard or an empty one. */
export const playPlaylist = gmMutation({
  args: { playlistId: v.string() },
  returns: v.null(),
  handler: async (ctx, { playlistId }) => {
    const playlist = await loadPlaylist(ctx, ctx.campaign._id, playlistId);
    const result = await startPlaylist(ctx, playlist);
    if (result === "soundboard") throw appError("INVALID", "A soundboard plays one sound at a time.");
    if (result === "empty") throw appError("INVALID", "That playlist has no tracks yet.");
    if (result === "full") throw appError("INVALID", `At most ${MAX_LAYERS} layers play at once. Stop one first.`);
    return null;
  },
});

/** GM: pauses the table's music where it is (layers play on). Nothing playing, or paused already: nothing changes. */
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
    const startedAt = Date.now() - playback.pausedAt;
    await writePlayback(ctx, ctx.campaign._id, { startedAt, pausedAt: undefined, touchedAt: Date.now() });
    const track = await ctx.db.get("audioTracks", playback.trackId);
    if (track !== null) await scheduleAdvance(ctx, track, startedAt);
    return null;
  },
});

/**
 * GM: stops what plays from one playlist (the music when it is that playlist's, or its layer), or with no playlist
 * everything: the music and every layer.
 */
export const stop = gmMutation({
  args: { playlistId: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { playlistId }) => {
    const campaignId = ctx.campaign._id;
    for (const channel of await channelsOf(ctx, campaignId)) if (playlistId === undefined || channel.playlistId === playlistId) await stopChannel(ctx, campaignId, channel);
    return null;
  },
});

/**
 * GM: moves on from `fromTrackId` to its playlist's next track (`lib/audio:advanceFrom`). Called by the Skip button
 * and by the GM's browser when a track ends, for the music or a layer. It only acts while `fromTrackId` is still what
 * plays (and, with `fromStartedAt`, still from that start), so two GM tabs, or a retry, never skip twice.
 */
export const next = gmMutation({
  args: { fromTrackId: v.string(), fromStartedAt: v.optional(v.number()) },
  returns: v.object({ advanced: v.boolean() }),
  handler: async (ctx, { fromTrackId, fromStartedAt }) => ({ advanced: await advanceFrom(ctx, ctx.campaign._id, fromTrackId, fromStartedAt, false) }),
});

/**
 * The server's end-of-track timer (set by `lib/audio:scheduleAdvance`): moves a finished track on when no GM page did.
 * Nothing when the track was paused, skipped, stopped or restarted since (`advanceFrom`, auto).
 */
export const advance = internalMutation({
  args: { campaignId: v.id("campaigns"), trackId: v.id("audioTracks"), startedAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { campaignId, trackId, startedAt }) => {
    await advanceFrom(ctx, campaignId, trackId, startedAt, true);
    return null;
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
