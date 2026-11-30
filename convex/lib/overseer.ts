import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter";

import { OVERSEER_LIMITS, type OverseerDelivery } from "../../src/lib/validation/overseer";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/**
 * The Overseer's server helpers (plan `.omc/plans/overseer.yaml`): token hashing, the per-connection rate limit and
 * applying one notetaker delivery to the tables. The HTTP routes (convex/overseerHttp.ts) call these through the
 * internal functions in convex/overseer.ts.
 */

/** Lower-case hex SHA-256 of a string (tokens are stored only this way, O-D3). */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 'dhn_' + 32 random bytes, base64url (O-D3). */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return "dhn_" + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Deliveries per connection (O-D5) and code creation per GM. */
export const overseerLimiter = new RateLimiter(components.rateLimiter, {
  overseerDelivery: { kind: "token bucket", rate: 600, period: MINUTE, capacity: 600 },
  overseerConnect: { kind: "token bucket", rate: 10, period: MINUTE },
});

/** What ingesting a delivery did; `full`: the session already has SEGMENTS_PER_SESSION lines (the rest is dropped). */
export type IngestResult = { overseerSessionId: Id<"overseerSessions">; full?: true };

/** Finds or creates the Overseer session a delivery belongs to (every delivery carries its session). */
async function ensureSession(
  ctx: MutationCtx,
  connection: Doc<"overseerConnections">,
  d: OverseerDelivery,
  now: number,
): Promise<Doc<"overseerSessions">> {
  const campaignId = connection.campaignId;
  const found = await ctx.db
    .query("overseerSessions")
    .withIndex("by_campaign_external", (q) => q.eq("campaignId", campaignId).eq("externalId", d.session.id))
    .unique();
  if (found !== null) return found;
  // O-D4: link to the D10 session that is live right now, if any.
  const live = await ctx.db
    .query("sessions")
    .withIndex("by_campaign_status_n", (q) => q.eq("campaignId", campaignId).eq("status", "live"))
    .first();
  const id = await ctx.db.insert("overseerSessions", {
    campaignId,
    connectionId: connection._id,
    externalId: d.session.id,
    title: d.session.title,
    profile: d.session.profile,
    status: "live",
    startedAt: d.session.startedAt ?? d.session.createdAt ?? now,
    ...(live ? { sessionId: live._id } : {}),
  });
  return (await ctx.db.get("overseerSessions", id))!;
}

async function upsertNotes(
  ctx: MutationCtx,
  session: Doc<"overseerSessions">,
  kind: "notes" | "summary",
  next: { version: number; overview?: string; sections: Doc<"overseerNotes">["sections"]; createdAt: number },
): Promise<void> {
  const existing = await ctx.db
    .query("overseerNotes")
    .withIndex("by_session_kind", (q) => q.eq("overseerSessionId", session._id).eq("kind", kind))
    .unique();
  const row = { campaignId: session.campaignId, overseerSessionId: session._id, kind, ...next };
  if (existing === null) await ctx.db.insert("overseerNotes", row);
  // Notes are full replacements; an older version arriving late never overwrites a newer one.
  else if (next.version >= existing.version) await ctx.db.replace("overseerNotes", existing._id, row);
}

/** Applies one delivery. Idempotent by itself too: segments are unique per (session, seq), notes keep the newest. */
export async function applyDelivery(
  ctx: MutationCtx,
  connection: Doc<"overseerConnections">,
  d: OverseerDelivery,
  now: number,
): Promise<IngestResult> {
  const session = await ensureSession(ctx, connection, d, now);
  const result: IngestResult = { overseerSessionId: session._id };
  if (session.deletingAt !== undefined) return result;
  switch (d.kind) {
    case "session.start":
      if (session.title !== d.session.title) await ctx.db.patch("overseerSessions", session._id, { title: d.session.title });
      break;
    case "segments": {
      const last = await ctx.db
        .query("overseerSegments")
        .withIndex("by_session_seq", (q) => q.eq("overseerSessionId", session._id))
        .order("desc")
        .first();
      for (const s of d.segments) {
        if (s.seq >= OVERSEER_LIMITS.SEGMENTS_PER_SESSION) {
          result.full = true;
          continue;
        }
        // Batches arrive in order; only a retried or overlapping batch needs the point lookup.
        if (last !== null && s.seq <= last.seq) {
          const dup = await ctx.db
            .query("overseerSegments")
            .withIndex("by_session_seq", (q) => q.eq("overseerSessionId", session._id).eq("seq", s.seq))
            .first();
          if (dup !== null) continue;
        }
        await ctx.db.insert("overseerSegments", {
          campaignId: session.campaignId,
          overseerSessionId: session._id,
          seq: s.seq,
          channel: s.channel,
          ...(s.speaker ? { speaker: s.speaker } : {}),
          text: s.text,
          startMs: s.startMs,
          endMs: Math.max(s.endMs, s.startMs),
        });
      }
      break;
    }
    case "notes":
      await upsertNotes(ctx, session, "notes", { version: d.notes.version, sections: d.notes.sections, createdAt: d.notes.createdAt });
      break;
    case "summary":
      await upsertNotes(ctx, session, "summary", { version: 1, overview: d.summary.overview, sections: d.summary.sections, createdAt: d.summary.createdAt });
      break;
    case "session.end":
      await ctx.db.patch("overseerSessions", session._id, { status: "ended", endedAt: d.session.endedAt ?? now });
      break;
  }
  return result;
}
