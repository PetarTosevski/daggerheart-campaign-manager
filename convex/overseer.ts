import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";

import { appError } from "../src/lib/errors/app-error";
import { connectionCode, OVERSEER_LIMITS, overseerPushRequestSchema } from "../src/lib/validation/overseer";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { env, internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { gmMutation, gmQuery } from "./lib/functions";
import { campaignScope, runOnce } from "./lib/operations";
import { applyDelivery, newToken, overseerLimiter, sha256Hex } from "./lib/overseer";
import { overseerChannelValidator, overseerSectionValidator, overseerStatusValidator } from "./tables/overseer";

/**
 * The Overseer (plan `.omc/plans/overseer.yaml`, bead dcm-comj): the desktop notetaker's sessions, GM-only (O-D1).
 *
 * | Function          | Wrapper          | Who                                                    |
 * |-------------------|------------------|--------------------------------------------------------|
 * | connections       | gmQuery          | the GM: connections, newest first (never a token)      |
 * | createConnection  | gmMutation       | the GM: a new token, returned once as a dh1. code      |
 * | revokeConnection  | gmMutation       | the GM                                                 |
 * | sessions          | gmQuery          | the GM: notetaker sessions, newest first               |
 * | session           | gmQuery          | the GM: one session, its notes, summary and D10 link   |
 * | transcript        | gmQuery          | the GM: a session's lines in order (paginated)         |
 * | deleteSession     | gmMutation       | the GM (O-D7)                                          |
 * | connectionByToken | internalQuery    | GET /notetaker/v1/connection                           |
 * | ingest            | internalMutation | POST /notetaker/v1/deliveries                          |
 * | deleteBatch       | internalMutation | deleteSession's batched cleanup                        |
 * | dropOldLines      | internalMutation | lines of a replaced transcript, in batches (O-D8)      |
 */

const LIST_LIMIT = 100;
const BATCH = 500;
/** lastUsedAt is refreshed at most this often (it is only shown as 'last used'). */
const TOUCH_MS = 60_000;

const connectionView = v.object({
  _id: v.id("overseerConnections"),
  label: v.string(),
  createdAt: v.number(),
  lastUsedAt: v.optional(v.number()),
  revokedAt: v.optional(v.number()),
});

export const connections = gmQuery({
  args: {},
  returns: v.array(connectionView),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("overseerConnections")
      .withIndex("by_campaign", (q) => q.eq("campaignId", ctx.campaign._id))
      .order("desc")
      .take(LIST_LIMIT);
    return rows.map(({ _id, label, createdAt, lastUsedAt, revokedAt }) => ({
      _id,
      label,
      createdAt,
      ...(lastUsedAt === undefined ? {} : { lastUsedAt }),
      ...(revokedAt === undefined ? {} : { revokedAt }),
    }));
  },
});

/** A new connection. The code holds the token and is shown once; only the token's hash is stored (O-D3). */
export const createConnection = gmMutation({
  args: { label: v.optional(v.string()) },
  returns: v.object({ connectionId: v.id("overseerConnections"), code: v.string() }),
  handler: async (ctx, { label }) => {
    const { ok } = await overseerLimiter.limit(ctx, "overseerConnect", { key: ctx.user._id });
    if (!ok) throw appError("RATE_LIMITED");
    const rows = await ctx.db
      .query("overseerConnections")
      .withIndex("by_campaign", (q) => q.eq("campaignId", ctx.campaign._id))
      .take(LIST_LIMIT);
    if (rows.filter((r) => r.revokedAt === undefined).length >= OVERSEER_LIMITS.CONNECTIONS_MAX) {
      throw appError("OVERSEER_CONNECTION_LIMIT");
    }
    if (rows.length >= LIST_LIMIT) throw appError("OVERSEER_CONNECTION_LIMIT");
    const name = (label ?? "").trim().slice(0, OVERSEER_LIMITS.CONNECTION_LABEL_MAX) || "Notetaker";
    const token = newToken();
    const connectionId = await ctx.db.insert("overseerConnections", {
      campaignId: ctx.campaign._id,
      label: name,
      tokenHash: await sha256Hex(token),
      createdBy: ctx.user._id,
      createdAt: Date.now(),
    });
    return { connectionId, code: connectionCode(env.CONVEX_SITE_URL, token) };
  },
});

export const revokeConnection = gmMutation({
  args: { connectionId: v.string() },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const id = ctx.db.normalizeId("overseerConnections", connectionId);
    const row = id === null ? null : await ctx.db.get("overseerConnections", id);
    if (row === null || row.campaignId !== ctx.campaign._id) throw appError("OVERSEER_CONNECTION_NOT_FOUND");
    if (row.revokedAt === undefined) await ctx.db.patch("overseerConnections", row._id, { revokedAt: Date.now() });
    return null;
  },
});

const sessionView = v.object({
  _id: v.id("overseerSessions"),
  title: v.string(),
  profile: v.string(),
  status: overseerStatusValidator,
  startedAt: v.number(),
  endedAt: v.optional(v.number()),
  /** The D10 session it was recorded during (O-D4): its number and title, for 'Session 6 · Ambush'. */
  linked: v.union(v.null(), v.object({ sessionId: v.id("sessions"), n: v.number(), title: v.optional(v.string()) })),
});

async function viewOf(ctx: QueryCtx, s: Doc<"overseerSessions">) {
  const linkedSession = s.sessionId === undefined ? null : await ctx.db.get("sessions", s.sessionId);
  return {
    _id: s._id,
    title: s.title,
    profile: s.profile,
    status: s.status,
    startedAt: s.startedAt,
    ...(s.endedAt === undefined ? {} : { endedAt: s.endedAt }),
    linked:
      linkedSession === null
        ? null
        : { sessionId: linkedSession._id, n: linkedSession.n, ...(linkedSession.title ? { title: linkedSession.title } : {}) },
  };
}

export const sessions = gmQuery({
  args: {},
  returns: v.array(sessionView),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("overseerSessions")
      .withIndex("by_campaign_started", (q) => q.eq("campaignId", ctx.campaign._id))
      .order("desc")
      .take(LIST_LIMIT);
    return Promise.all(rows.filter((s) => s.deletingAt === undefined).map((s) => viewOf(ctx, s)));
  },
});

/** An Overseer session of this campaign from an untrusted id, else OVERSEER_SESSION_NOT_FOUND. */
async function loadSession(ctx: QueryCtx, campaignId: Id<"campaigns">, raw: string): Promise<Doc<"overseerSessions">> {
  const id = ctx.db.normalizeId("overseerSessions", raw);
  const row = id === null ? null : await ctx.db.get("overseerSessions", id);
  if (row === null || row.campaignId !== campaignId || row.deletingAt !== undefined) throw appError("OVERSEER_SESSION_NOT_FOUND");
  return row;
}

const notesView = v.object({ version: v.number(), overview: v.optional(v.string()), sections: v.array(overseerSectionValidator), createdAt: v.number() });

export const session = gmQuery({
  args: { overseerSessionId: v.string() },
  returns: v.object({ session: sessionView, notes: v.union(v.null(), notesView), summary: v.union(v.null(), notesView) }),
  handler: async (ctx, { overseerSessionId }) => {
    const row = await loadSession(ctx, ctx.campaign._id, overseerSessionId);
    const note = async (kind: "notes" | "summary") => {
      const n = await ctx.db
        .query("overseerNotes")
        .withIndex("by_session_kind", (q) => q.eq("overseerSessionId", row._id).eq("kind", kind))
        .unique();
      return n === null
        ? null
        : { version: n.version, sections: n.sections, createdAt: n.createdAt, ...(n.overview === undefined ? {} : { overview: n.overview }) };
    };
    return { session: await viewOf(ctx, row), notes: await note("notes"), summary: await note("summary") };
  },
});

const lineView = v.object({
  _id: v.id("overseerSegments"),
  seq: v.number(),
  channel: overseerChannelValidator,
  speaker: v.optional(v.string()),
  text: v.string(),
  startMs: v.number(),
  endMs: v.number(),
});

export const transcript = gmQuery({
  args: { overseerSessionId: v.string(), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(lineView),
  handler: async (ctx, { overseerSessionId, paginationOpts }) => {
    const row = await loadSession(ctx, ctx.campaign._id, overseerSessionId);
    const page = await ctx.db
      .query("overseerSegments")
      .withIndex("by_session_version_seq", (q) => q.eq("overseerSessionId", row._id).eq("transcriptVersion", row.transcriptVersion))
      .paginate(paginationOpts);
    return {
      ...page,
      page: page.page.map(({ _id, seq, channel, speaker, text, startMs, endMs }) => ({
        _id,
        seq,
        channel,
        text,
        startMs,
        endMs,
        ...(speaker === undefined ? {} : { speaker }),
      })),
    };
  },
});

/** Hides the session at once and removes its rows in batches (O-D7). */
export const deleteSession = gmMutation({
  args: { overseerSessionId: v.string() },
  returns: v.null(),
  handler: async (ctx, { overseerSessionId }) => {
    const row = await loadSession(ctx, ctx.campaign._id, overseerSessionId);
    await ctx.db.patch("overseerSessions", row._id, { deletingAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.overseer.deleteBatch, { overseerSessionId: row._id });
    return null;
  },
});

export const deleteBatch = internalMutation({
  args: { overseerSessionId: v.id("overseerSessions") },
  returns: v.null(),
  handler: async (ctx, { overseerSessionId }) => {
    const segments = await ctx.db
      .query("overseerSegments")
      .withIndex("by_session_version_seq", (q) => q.eq("overseerSessionId", overseerSessionId))
      .take(BATCH);
    for (const s of segments) await ctx.db.delete("overseerSegments", s._id);
    if (segments.length === BATCH) {
      await ctx.scheduler.runAfter(0, internal.overseer.deleteBatch, { overseerSessionId });
      return null;
    }
    const notes = await ctx.db
      .query("overseerNotes")
      .withIndex("by_session_kind", (q) => q.eq("overseerSessionId", overseerSessionId))
      .take(BATCH);
    for (const n of notes) await ctx.db.delete("overseerNotes", n._id);
    if ((await ctx.db.get("overseerSessions", overseerSessionId)) !== null) await ctx.db.delete("overseerSessions", overseerSessionId);
    return null;
  },
});

/**
 * Deletes the lines a newer whole transcript replaced (O-D8): the ones of an older version and the live ones, which
 * have none (a missing version sorts before every number). The transcript query never shows them meanwhile.
 */
export const dropOldLines = internalMutation({
  args: { overseerSessionId: v.id("overseerSessions") },
  returns: v.null(),
  handler: async (ctx, { overseerSessionId }) => {
    const session = await ctx.db.get("overseerSessions", overseerSessionId);
    const version = session?.transcriptVersion;
    // No version: nothing was replaced. A session being deleted is emptied by deleteBatch.
    if (session === null || version === undefined || session.deletingAt !== undefined) return null;
    const old = await ctx.db
      .query("overseerSegments")
      .withIndex("by_session_version_seq", (q) => q.eq("overseerSessionId", overseerSessionId).lt("transcriptVersion", version))
      .take(BATCH);
    for (const s of old) await ctx.db.delete("overseerSegments", s._id);
    if (old.length === BATCH) await ctx.scheduler.runAfter(0, internal.overseer.dropOldLines, { overseerSessionId });
    return null;
  },
});

// ---------------------------------------------------------------- HTTP push v1 (convex/overseerHttp.ts)

/** The live connection of a token hash, with its campaign; null when unknown, revoked or the campaign is gone. */
async function liveConnection(ctx: QueryCtx, tokenHash: string) {
  const connection = await ctx.db
    .query("overseerConnections")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
  if (connection === null || connection.revokedAt !== undefined) return null;
  const campaign = await ctx.db.get("campaigns", connection.campaignId);
  if (campaign === null || campaign.deletedAt !== undefined) return null;
  return { connection, campaign };
}

export const connectionByToken = internalQuery({
  args: { tokenHash: v.string() },
  returns: v.union(v.null(), v.object({ campaignName: v.string() })),
  handler: async (ctx, { tokenHash }) => {
    const live = await liveConnection(ctx, tokenHash);
    return live === null ? null : { campaignName: live.campaign.name };
  },
});

/** What the deliveries route answers (overseerHttp.ts maps it to an HTTP status). */
const ingestResult = v.union(
  v.object({ status: v.literal("ok"), duplicate: v.boolean() }),
  v.object({ status: v.literal("unauthorized") }),
  v.object({ status: v.literal("invalid") }),
  v.object({ status: v.literal("conflict") }),
  v.object({ status: v.literal("rate_limited") }),
);

/**
 * Applies one delivery (body: the request's JSON text) for a token hash. A key seen before with the same request answers
 * duplicate: true and changes nothing; with another request, conflict (O-D6).
 */
export const ingest = internalMutation({
  args: { tokenHash: v.string(), body: v.string() },
  returns: ingestResult,
  handler: async (ctx, { tokenHash, body }) => {
    const live = await liveConnection(ctx, tokenHash);
    if (live === null) return { status: "unauthorized" as const };
    const { connection } = live;

    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      return { status: "invalid" as const };
    }
    const parsed = overseerPushRequestSchema.safeParse(json);
    if (!parsed.success) return { status: "invalid" as const };
    const delivery = parsed.data.delivery;

    const { ok } = await overseerLimiter.limit(ctx, "overseerDelivery", { key: connection._id });
    if (!ok) return { status: "rate_limited" as const };

    const now = Date.now();
    if (connection.lastUsedAt === undefined || now - connection.lastUsedAt > TOUCH_MS) {
      await ctx.db.patch("overseerConnections", connection._id, { lastUsedAt: now });
    }

    const scopeKey = campaignScope(connection.campaignId);
    const key = `ot:${delivery.idempotencyKey}`;
    const seen = await ctx.db
      .query("operations")
      .withIndex("by_scope_key", (q) => q.eq("scopeKey", scopeKey).eq("idempotencyKey", key))
      .unique();
    try {
      await runOnce(
        ctx,
        { scopeKey, key, kind: "overseer_delivery", request: delivery, createdBy: connection.createdBy, campaignId: connection.campaignId },
        async () => {
          const applied = await applyDelivery(ctx, connection, delivery, now);
          if (applied.replaced) await ctx.scheduler.runAfter(0, internal.overseer.dropOldLines, { overseerSessionId: applied.overseerSessionId });
          return null;
        },
      );
    } catch (e) {
      if (e instanceof ConvexError && (e.data as { code?: string }).code === "IDEMPOTENCY_MISMATCH") return { status: "conflict" as const };
      throw e;
    }
    return { status: "ok" as const, duplicate: seen !== null };
  },
});
