import { defineTable } from "convex/server";
import { v } from "convex/values";

import { PLAYLIST_MODES } from "../../src/lib/domain/audio/index";

/**
 * The music and sound player (plan .omc/plans/audio-player.yaml, AU1; docs/tasks/TASK-AU1-AUDIO-SERVER.md). The GM
 * keeps playlists of tracks; one `audioPlayback` row per campaign says what the whole table hears. Every table goes
 * with its campaign's purge (convex/cleanup.ts); an uploaded track's bytes are a `files` row (kind "audio").
 */
export const playlistModeValidator = v.union(...PLAYLIST_MODES.map((mode) => v.literal(mode)));

/** Where a track's sound comes from: an uploaded file (its `files` row and size) or a direct https link. */
export const trackSourceValidator = v.union(
  v.object({ kind: v.literal("file"), fileId: v.id("files"), bytes: v.number() }),
  v.object({ kind: v.literal("url"), url: v.string() }),
);

export const audioTables = {
  /** A campaign's playlists, at most MAX_PLAYLISTS. */
  audioPlaylists: defineTable({
    campaignId: v.id("campaigns"),
    name: v.string(),
    mode: playlistModeValidator,
    /** Fade in and out of its tracks, in ms (0 to MAX_FADE_MS). */
    fadeMs: v.number(),
    /**
     * Plays alongside the music, on its own channel (ambience: rain, a tavern crowd; plan audio-player-v2 AV1).
     * Widened; absent = false: the playlist shares the one music channel.
     */
    layered: v.optional(v.boolean()),
    createdAt: v.number(),
  }).index("by_campaign", ["campaignId"]),

  /** A playlist's tracks in playing order (`order`), at most MAX_TRACKS in a campaign. */
  audioTracks: defineTable({
    campaignId: v.id("campaigns"),
    playlistId: v.id("audioPlaylists"),
    name: v.string(),
    source: trackSourceValidator,
    /** 0 to 1, set by the GM for the table; each listener's own volume scales it on their device. */
    volume: v.number(),
    /** The track loops on its own instead of moving to the next. */
    repeat: v.boolean(),
    /**
     * The track's length in ms, reported by a GM's device the first time it loads the track (AV1). Widened; absent =
     * not known yet. With it the server moves the table on at the track's end without a GM page open.
     */
    durationMs: v.optional(v.number()),
    order: v.number(),
    createdAt: v.number(),
  })
    .index("by_playlist", ["playlistId", "order"])
    .index("by_campaign", ["campaignId"]),

  /**
   * What the table hears, one row per campaign (written on the first play). It changes on every play, pause and skip,
   * so it is its own row (rule 6) and the only audio row members read while listening.
   */
  audioPlayback: defineTable({
    campaignId: v.id("campaigns"),
    /** The playing track and its playlist; absent = silence. */
    trackId: v.optional(v.id("audioTracks")),
    playlistId: v.optional(v.id("audioPlaylists")),
    /** The server time (ms) at which the track's position 0 falls; moved forward by a resume. */
    startedAt: v.optional(v.number()),
    /** Set while paused: the position (ms) it stopped at. */
    pausedAt: v.optional(v.number()),
    /** The last one-shot sound (soundboard): each listener plays it once when `nonce` changes and `at` is recent. */
    shot: v.optional(v.object({ trackId: v.id("audioTracks"), at: v.number(), nonce: v.number() })),
    /**
     * When a GM last acted on the music (AV1; the server's own advance keeps it). Widened; absent = `updatedAt`. Past
     * AUTO_ADVANCE_MS without one the server stops moving the music on (convex/lib/audio.ts).
     */
    touchedAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_campaign", ["campaignId"]),

  /**
   * A layered playlist that is playing (AV1): one row per playing layer, at most MAX_LAYERS per campaign and one per
   * playlist. The row is deleted when the layer stops. Read by every member with `audioPlayback`.
   */
  audioLayers: defineTable({
    campaignId: v.id("campaigns"),
    playlistId: v.id("audioPlaylists"),
    trackId: v.id("audioTracks"),
    /** The server time (ms) at which the track's position 0 falls. */
    startedAt: v.number(),
    /** When a GM last acted on this layer (the server's own advance keeps it; convex/lib/audio.ts AUTO_ADVANCE_MS). */
    touchedAt: v.number(),
  }).index("by_campaign", ["campaignId"]),

  /**
   * A playlist attached to a place: `target` is "world" (the world map) or a combat map's id. At most one row per
   * target. AU3 reads it: a linked combat map's playlist starts when the map is set live.
   */
  audioLinks: defineTable({
    campaignId: v.id("campaigns"),
    target: v.string(),
    playlistId: v.id("audioPlaylists"),
  })
    .index("by_campaign_target", ["campaignId", "target"])
    .index("by_playlist", ["playlistId"]),

  /**
   * A track placed on a published combat map (plan audio-player-v2 AV4): it loops there, and each listener hears it by
   * how far their token stands from its centre (`audioSpots.heard`). At most MAX_SPOTS_PER_MAP per map; goes with its
   * map, its track and its campaign.
   */
  audioSpots: defineTable({
    campaignId: v.id("campaigns"),
    mapId: v.id("combatMaps"),
    trackId: v.id("audioTracks"),
    /** The centre, in squares from the map's top-left corner; may be a fraction. */
    x: v.number(),
    y: v.number(),
    /** Squares from the centre to silence (MIN_SPOT_RADIUS to MAX_SPOT_RADIUS). */
    radius: v.number(),
    /** 0 to 1, on top of the track's own volume. */
    volume: v.number(),
    on: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_map", ["mapId"])
    .index("by_campaign", ["campaignId"])
    .index("by_track", ["trackId"]),
};
