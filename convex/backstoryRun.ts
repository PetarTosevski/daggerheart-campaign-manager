import { v } from "convex/values";

import { checkerRequest, isEmptySecret, NO_RESULT, parseChecker, type SecretContext } from "../src/lib/backstory/checker";
import { BACKSTORY_LIMITS, HISTORY_LIMITS } from "../src/lib/backstory/limits";
import { talkerRequest, type BackstoryRequest, type BackstoryTurn, type SafeContext } from "../src/lib/backstory/prompt";
import type { Steer } from "../src/lib/backstory/steers";
import { addUsage, costMicros, ZERO_USAGE, type TokenUsage } from "../src/lib/lorekeeper/pricing";
import { REFUSAL_FALLBACK_BETA } from "../src/lib/lorekeeper/prompt";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { buildSafeContext } from "./lib/backstory/safeContext";
import { buildSecretContext } from "./lib/backstory/secretContext";
import { secretsCheckOn } from "./lib/backstory/settings";
import { settleMessage } from "./lib/backstory/usage";
import { backstoryFailureValidator, IN_FLIGHT, type BackstoryFailure } from "./lib/backstory/validators";
import { ClaudeFailure, messagesStream, SONNET } from "./lib/claude";

/**
 * The run behind one reply of the backstory assistant (plan backstory-assistant, BS1). `backstory.start` / `ask`
 * schedule `run` for a pending assistant row.
 *
 * Two model calls, so that the player's reader never sees a secret:
 *
 * 1. The checker (`check`) reads the GM's secrets (`prepareCheck`) and the conversation. Out of its reply come only a
 *    steer id of the fixed list and a flag; `check` stores the flag for the GM itself and returns nothing but the steer
 *    and the tokens used. A failed, late or unreadable reply is "none". Skipped when the opening turn has no message to
 *    check, when there is nothing secret, and when the campaign's check is off (`secretsCheckOn`).
 * 2. The talker reads the safe context (`prepare`), the conversation and the steer's fixed sentence, and streams into
 *    the row, patched about every PATCH_MS; Stop is noticed at the next patch.
 *
 * Nothing here logs a request, a reply or a flag. Money: `ask` booked both calls' worst case on the row; `finalize`
 * settles the real cost of both, also after a Stop or a failure.
 */

/** How often the run patches the streamed text (and checks for Stop). */
export const PATCH_MS = 250;
/** A reply in flight with no patch for this long is dead (one call takes at most 2 minutes). */
export const WATCHDOG_MS = 3 * 60 * 1000;
/** The player waits for the checker, so a slow one is given up and the talker goes on without a steer. */
export const CHECKER_TIMEOUT_MS = 30_000;
/** Messages deleted per transaction when a conversation is deleted. */
export const DELETE_BATCH = 100;

// ---------------------------------------------------------------- shared helpers (also used by backstory.ts)

type InFlight = Doc<"backstoryMessages"> & { status: (typeof IN_FLIGHT)[number] };

export function isInFlight(row: Doc<"backstoryMessages"> | null): row is InFlight {
  return row !== null && (row.status === "pending" || row.status === "streaming");
}

/** Ends a reply that nobody finishes (watchdog, hourly sweep): keeps its text, releases what it had booked. */
export async function endStuck(ctx: MutationCtx, row: Doc<"backstoryMessages">): Promise<void> {
  await ctx.db.patch("backstoryMessages", row._id, { status: "error", errorCode: "BACKSTORY_TIMEOUT", updatedAt: Date.now() });
  await settleMessage(ctx, row, 0);
}

/** Deletes up to DELETE_BATCH messages of a conversation; true when more may remain. */
export async function deleteMessageBatch(ctx: MutationCtx, conversationId: Id<"backstoryConversations">): Promise<boolean> {
  const rows = await ctx.db
    .query("backstoryMessages")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .take(DELETE_BATCH);
  for (const row of rows) await ctx.db.delete("backstoryMessages", row._id);
  return rows.length === DELETE_BATCH;
}

/** Continues deleting a deleted conversation's messages, rescheduling itself while a full batch went. */
export const purgeConversation = internalMutation({
  args: { conversationId: v.id("backstoryConversations") },
  returns: v.null(),
  handler: async (ctx, { conversationId }) => {
    if (await deleteMessageBatch(ctx, conversationId)) await ctx.scheduler.runAfter(0, internal.backstoryRun.purgeConversation, { conversationId });
    return null;
  },
});

// ---------------------------------------------------------------- what the two calls read

/** A pending reply with its player, campaign and the conversation before it; null when it is no longer pending. */
async function pendingReply(ctx: QueryCtx, answerId: Id<"backstoryMessages">) {
  const answer = await ctx.db.get("backstoryMessages", answerId);
  if (answer === null || answer.role !== "assistant" || !isInFlight(answer)) return null;
  const [user, campaign, conversation] = await Promise.all([
    ctx.db.get("users", answer.userId),
    ctx.db.get("campaigns", answer.campaignId),
    ctx.db.get("backstoryConversations", answer.conversationId),
  ]);
  if (user === null || campaign === null) return null;
  // Twice the messages the prompt keeps: failed replies have no text and drop out.
  const recent = await ctx.db
    .query("backstoryMessages")
    .withIndex("by_conversation", (q) => q.eq("conversationId", answer.conversationId).lt("_creationTime", answer._creationTime))
    .order("desc")
    .take(HISTORY_LIMITS.messages * 2);
  const history: BackstoryTurn[] = recent.reverse().map((m) => ({ role: m.role, text: m.text }));
  return { user, campaign, history, about: conversation?.about };
}

/** What the talker reads. Nothing GM-only passes through here. */
export const prepare = internalQuery({
  args: { answerId: v.id("backstoryMessages") },
  handler: async (ctx, { answerId }): Promise<{ safe: SafeContext; history: BackstoryTurn[] } | null> => {
    const reply = await pendingReply(ctx, answerId);
    return reply && { safe: await buildSafeContext(ctx, reply.user, reply.campaign, reply.about), history: reply.history };
  },
});

/** What only the checker reads; null when there is nothing to check. */
export const prepareCheck = internalQuery({
  args: { answerId: v.id("backstoryMessages") },
  handler: async (ctx, { answerId }): Promise<SecretContext | null> => {
    const reply = await pendingReply(ctx, answerId);
    if (reply === null || reply.history.at(-1)?.role !== "player" || !(await secretsCheckOn(ctx, reply.campaign))) return null;
    const secret = await buildSecretContext(ctx, reply.campaign);
    return isEmptySecret(secret) ? null : secret;
  },
});

// ---------------------------------------------------------------- writes

/** Stores the checker's note for the GM, also for a private conversation. */
export const saveFlag = internalMutation({
  args: { answerId: v.id("backstoryMessages"), text: v.string() },
  returns: v.null(),
  handler: async (ctx, { answerId, text }) => {
    const row = await ctx.db.get("backstoryMessages", answerId);
    if (row === null) return null;
    const { campaignId, conversationId, userId } = row;
    await ctx.db.insert("backstoryFlags", { campaignId, conversationId, userId, text: text.slice(0, BACKSTORY_LIMITS.flag), createdAt: Date.now() });
    return null;
  },
});

/**
 * One streaming patch: the text so far, or with no `text` only a sign of life for the watchdog. `go: false` once the
 * row was stopped, ended by the watchdog or deleted.
 */
export const append = internalMutation({
  args: { answerId: v.id("backstoryMessages"), text: v.optional(v.string()) },
  returns: v.object({ go: v.boolean() }),
  handler: async (ctx, { answerId, text }) => {
    const row = await ctx.db.get("backstoryMessages", answerId);
    if (!isInFlight(row)) return { go: false };
    await ctx.db.patch("backstoryMessages", row._id, {
      status: "streaming",
      updatedAt: Date.now(),
      ...(text === undefined ? {} : { text: text.slice(0, BACKSTORY_LIMITS.answer) }),
    });
    return { go: true };
  },
});

/** Whether the reply is still wanted; read between patches while no new text arrived. */
export const going = internalQuery({
  args: { answerId: v.id("backstoryMessages") },
  returns: v.boolean(),
  handler: async (ctx, { answerId }) => isInFlight(await ctx.db.get("backstoryMessages", answerId)),
});

/**
 * The run's last write: how the reply ended, its text, and the real cost of both calls. A row that Stop already ended
 * keeps `stopped` and takes the final text so far; one the watchdog ended keeps its error.
 */
export const finalize = internalMutation({
  args: {
    answerId: v.id("backstoryMessages"),
    text: v.string(),
    errorCode: v.optional(backstoryFailureValidator),
    usage: v.object({ input: v.number(), output: v.number(), cacheRead: v.number(), cacheWrite: v.number() }),
    costMicros: v.number(),
    model: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { answerId, text, errorCode, usage, costMicros: cost, model }) => {
    const row = await ctx.db.get("backstoryMessages", answerId);
    if (row === null) return null;
    const stored = text.trim().slice(0, BACKSTORY_LIMITS.answer);
    await ctx.db.patch("backstoryMessages", row._id, {
      usage: { ...usage, costMicros: cost },
      updatedAt: Date.now(),
      ...(model === undefined ? {} : { model }),
      ...(isInFlight(row)
        ? errorCode === undefined
          ? { status: "done" as const, text: stored }
          : { status: "error" as const, errorCode, text: "" }
        : row.status === "stopped" && stored.length > row.text.length
          ? { text: stored }
          : {}),
    });
    await settleMessage(ctx, row, cost);
    return null;
  },
});

/** Queued with each reply: ends it once it made no progress for WATCHDOG_MS. `backstoryRetention` is the backstop. */
export const watchdog = internalMutation({
  args: { answerId: v.id("backstoryMessages") },
  returns: v.null(),
  handler: async (ctx, { answerId }) => {
    const row = await ctx.db.get("backstoryMessages", answerId);
    if (!isInFlight(row)) return null;
    const idle = Date.now() - row.updatedAt;
    if (idle < WATCHDOG_MS) await ctx.scheduler.runAfter(WATCHDOG_MS - idle, internal.backstoryRun.watchdog, { answerId });
    else await endStuck(ctx, row);
    return null;
  },
});

// ---------------------------------------------------------------- the run

type Spent = { usage: TokenUsage; micros: number };
const NOTHING: Spent = { usage: ZERO_USAGE, micros: 0 };
const spentOn = (usage: TokenUsage, model: string): Spent => ({ usage, micros: costMicros(usage, model) });

/** One backstory model call. */
export function send(body: BackstoryRequest, onText: (delta: string) => void, signal: AbortSignal) {
  return messagesStream(body, onText, () => {}, signal, { betas: [REFUSAL_FALLBACK_BETA] });
}

/** The checker call. Returns only a steer id and the cost: its words end here, the flag in the GM's table. */
async function check(ctx: ActionCtx, answerId: Id<"backstoryMessages">, safe: SafeContext, history: BackstoryTurn[]): Promise<{ steer: Steer; spent: Spent }> {
  const secret = await ctx.runQuery(internal.backstoryRun.prepareCheck, { answerId });
  if (secret === null) return { steer: "none", spent: NOTHING };
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), CHECKER_TIMEOUT_MS);
  let result = NO_RESULT;
  let spent: Spent;
  try {
    const reply = await send(checkerRequest(secret, safe, history, SONNET), () => {}, late.signal);
    spent = spentOn(reply.usage, reply.model || SONNET);
    result = parseChecker(reply.text);
  } catch (error) {
    if (!(error instanceof ClaudeFailure)) throw error;
    spent = spentOn(error.partial.usage, SONNET);
  } finally {
    clearTimeout(timer);
  }
  if (result.flag !== null) await ctx.runMutation(internal.backstoryRun.saveFlag, { answerId, text: result.flag });
  return { steer: result.steer, spent };
}

/** Patches the row with the text so far every PATCH_MS and aborts `controller` once the reply is no longer wanted. */
class ReplyWriter {
  readonly controller = new AbortController();
  text = "";
  private written = "";
  private timer: ReturnType<typeof setTimeout> | null = null;
  private patching: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly ctx: ActionCtx,
    private readonly answerId: Id<"backstoryMessages">,
  ) {
    this.schedule();
  }

  private schedule() {
    if (this.closed) return;
    this.timer = setTimeout(() => {
      this.patching = this.patch().finally(() => this.schedule());
    }, PATCH_MS);
  }

  private async patch() {
    const { answerId } = this;
    const text = this.text;
    try {
      const go = text === this.written ? await this.ctx.runQuery(internal.backstoryRun.going, { answerId }) : (await this.ctx.runMutation(internal.backstoryRun.append, { answerId, text })).go;
      this.written = text;
      if (!go) this.controller.abort();
    } catch (error) {
      // A failed patch is not fatal: the next one carries the whole text again.
      console.error("Backstory assistant: a streaming patch failed.", error instanceof Error ? error.name : typeof error);
    }
  }

  async close() {
    this.closed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    await this.patching;
  }
}

export function failureCode({ reason }: ClaudeFailure): BackstoryFailure {
  if (reason === "refusal") return "BACKSTORY_REFUSED";
  if (reason === "timeout") return "BACKSTORY_TIMEOUT";
  if (reason === "unavailable") return "BACKSTORY_UNAVAILABLE";
  return "BACKSTORY_FAILED";
}

/** Writes one reply. A model failure never throws: every path ends in one `finalize`. */
export const run = internalAction({
  args: { answerId: v.id("backstoryMessages") },
  returns: v.null(),
  handler: async (ctx, { answerId }) => {
    const prep = await ctx.runQuery(internal.backstoryRun.prepare, { answerId });
    // Stopped before the run started (Stop released the booking), or deleted.
    if (prep === null) return null;
    const { safe, history } = prep;

    const { steer, spent: checked } = await check(ctx, answerId, safe, history);
    const end = (text: string, talked: Spent, extra: { errorCode?: BackstoryFailure; model?: string } = {}) => {
      const { input, output, cacheRead, cacheWrite } = addUsage(checked.usage, talked.usage);
      return ctx.runMutation(internal.backstoryRun.finalize, {
        answerId,
        text,
        usage: { input, output, cacheRead, cacheWrite },
        costMicros: checked.micros + talked.micros,
        ...extra,
      });
    };
    // Tells the watchdog that the run lives, and skips the talker when the player pressed Stop meanwhile.
    const { go } = await ctx.runMutation(internal.backstoryRun.append, { answerId });
    if (!go) {
      await end("", NOTHING);
      return null;
    }

    const writer = new ReplyWriter(ctx, answerId);
    try {
      const reply = await send(talkerRequest(safe, history, steer, SONNET), (delta) => void (writer.text += delta), writer.controller.signal);
      await writer.close();
      const model = reply.model || SONNET;
      const failed = reply.text.trim() === "";
      await end(reply.text, spentOn(reply.usage, model), failed ? { model, errorCode: "BACKSTORY_FAILED" } : { model });
    } catch (error) {
      await writer.close();
      if (!(error instanceof ClaudeFailure)) throw error;
      const { text, usage, model } = error.partial;
      // Cut at max_tokens: what the player already read stays.
      const kept = error.reason === "too long" && text.trim() !== "";
      await end(text, spentOn(usage, model || SONNET), kept ? { model } : { errorCode: failureCode(error) });
    }
    return null;
  },
});
