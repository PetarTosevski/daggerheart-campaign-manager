import { defineTable } from "convex/server";
import { v, type Infer } from "convex/values";

/**
 * The Overseer (plan `.omc/plans/overseer.yaml`, bead dcm-comj): sessions the desktop notetaker pushes over HTTP push
 * v1. GM-only (O-D1). Every row carries its `campaignId` and goes with the campaign's purge (convex/cleanup.ts);
 * deleting an Overseer session deletes its segments and notes in batches (O-D7). Typed fields only, no blob.
 */

/** A notes section as the notetaker's summary profile writes it ('Scenes', 'NPCs met', 'Loot'…). */
export const overseerSectionValidator = v.object({
  key: v.string(),
  title: v.string(),
  items: v.array(v.object({ text: v.string() })),
});
export type OverseerSection = Infer<typeof overseerSectionValidator>;

export const overseerChannelValidator = v.union(v.literal("mic"), v.literal("system"));

/** live: still recording on the GM's laptop; ended: the notetaker sent session.end. */
export const overseerStatusValidator = v.union(v.literal("live"), v.literal("ended"));

export const overseerTables = {
  /**
   * A notetaker connected to the campaign (O-D3). Only the token's SHA-256 (hex) is stored; `revokedAt` set = the
   * token no longer works. At most CONNECTIONS_MAX live ones per campaign.
   * - `by_tokenHash`: the HTTP routes find the connection of a bearer token.
   * - `by_campaign`: the GM's list, the cap and the purge.
   */
  overseerConnections: defineTable({
    campaignId: v.id("campaigns"),
    label: v.string(),
    tokenHash: v.string(),
    createdBy: v.id("users"),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_campaign", ["campaignId"]),

  /**
   * One notetaker session (its id is `externalId`). `sessionId`: the D10 session it was recorded during (O-D4).
   * `transcriptVersion`: the newest whole transcript the notetaker sent (O-D8); absent while only live batches came.
   * - `by_campaign_started`: the list newest first, and the purge.
   * - `by_campaign_external`: a delivery finds its session.
   */
  overseerSessions: defineTable({
    campaignId: v.id("campaigns"),
    connectionId: v.id("overseerConnections"),
    externalId: v.string(),
    title: v.string(),
    profile: v.string(),
    status: overseerStatusValidator,
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
    sessionId: v.optional(v.id("sessions")),
    transcriptVersion: v.optional(v.number()),
    /** Set by deleteSession: hidden at once, rows removed in batches. */
    deletingAt: v.optional(v.number()),
  })
    .index("by_campaign_started", ["campaignId", "startedAt"])
    .index("by_campaign_external", ["campaignId", "externalId"]),

  /**
   * Transcript lines (O-D2), unique per (session, transcriptVersion, seq); at most SEGMENTS_PER_SESSION per session
   * and version. `transcriptVersion`: the sending the line came with (absent: a live batch). Only the lines of the
   * session's own `transcriptVersion` are shown; the others are deleted in batches (O-D8).
   * - `by_session_version_seq`: the shown transcript in order (paginated), the duplicate check, the lines of older
   *   versions (cleanup), and every line of a session (delete).
   * - `by_campaign`: the purge.
   */
  overseerSegments: defineTable({
    campaignId: v.id("campaigns"),
    overseerSessionId: v.id("overseerSessions"),
    seq: v.number(),
    channel: overseerChannelValidator,
    speaker: v.optional(v.string()),
    text: v.string(),
    startMs: v.number(),
    endMs: v.number(),
    transcriptVersion: v.optional(v.number()),
  })
    .index("by_session_version_seq", ["overseerSessionId", "transcriptVersion", "seq"])
    .index("by_campaign", ["campaignId"]),

  /**
   * The latest rolling notes (kind 'notes', newest `version` wins) and the final summary (kind 'summary') of a session:
   * at most one row of each. Kept out of overseerSessions because notes change every few minutes (rule 6).
   * - `by_session_kind`: a session's notes or summary.
   * - `by_campaign`: the purge.
   */
  overseerNotes: defineTable({
    campaignId: v.id("campaigns"),
    overseerSessionId: v.id("overseerSessions"),
    kind: v.union(v.literal("notes"), v.literal("summary")),
    version: v.number(),
    overview: v.optional(v.string()),
    sections: v.array(overseerSectionValidator),
    createdAt: v.number(),
  })
    .index("by_session_kind", ["overseerSessionId", "kind"])
    .index("by_campaign", ["campaignId"]),
};
