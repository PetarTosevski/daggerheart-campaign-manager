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
    updatedAt: v.number(),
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
};
