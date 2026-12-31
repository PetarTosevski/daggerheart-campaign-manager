import { ConvexError, v, type Infer } from "convex/values";

import { BACKSTORY_LIMITS } from "../src/lib/backstory/limits";
import type { BackstoryTurn, SafeContext } from "../src/lib/backstory/prompt";
import { dropCutEnd, isNoIdeas, summaryEntries, summaryRequest, summaryTitle } from "../src/lib/backstory/summary";
import { appError, type AppError } from "../src/lib/errors/app-error";
import { costMicros } from "../src/lib/lorekeeper/pricing";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { failureCode, send } from "./backstoryRun";
import { buildSafeContext } from "./lib/backstory/safeContext";
import { reserveMessage, settleReserved } from "./lib/backstory/usage";
import {
  backstoryReservedValidator,
  backstorySummaryValidator,
  IN_FLIGHT,
  summaryFailureValidator,
  type BackstorySummary,
  type SummaryFailure,
} from "./lib/backstory/validators";
import { ClaudeFailure, lorekeeperAvailable, SONNET } from "./lib/claude";
import { requireFeature } from "./lib/features";
import { campaignMutation, campaignQuery } from "./lib/functions";
import { bumpCounts, currentJournal, ensureJournal, insertPage, ownsGmJournal } from "./lib/notes";
import { defaultVisibility, MAX_JOURNAL_ENTRIES, MAX_PAGES, TAPE_COUNT } from "./lib/validators/notes";

/**
 * The summary of a player's own ideas, saved as a page of their journal (plan backstory-assistant, BS2;
 * docs/tasks/TASK-BS2-BACKSTORY-EXTRAS.md). `request` marks the conversation's `summary` pending and schedules `run`;
 * the client follows `status`. Only the conversation's player asks for one or sees its state, sharing or not.
 *
 * The one model call reads the safe context and the conversation, never the GM's secrets, the checker or a flag. It
 * counts as one of the day's messages, with the same booking.
 *
 * The booking travels with the run, as in `lorekeeperRuleMatch.ts`, because the player may delete the conversation
 * meanwhile. `request` also schedules `release`, which ends a run that died: it gives the booking back and turns the
 * pending state into an error. `finish` cancels it.
 */

/** After this a run is dead (its model call ends after CLAUDE_TIMEOUT_MS, 2 minutes). */
export const RELEASE_MS = 5 * 60 * 1000;

/** One request: its conversation, when it was made (`summary.at`), and what it booked. */
const jobValidator = v.object({
  conversationId: v.id("backstoryConversations"),
  at: v.number(),
  userId: v.id("users"),
  campaignId: v.id("campaigns"),
  reserved: backstoryReservedValidator,
});
type Job = Infer<typeof jobValidator>;

type CampaignCtx = (QueryCtx | MutationCtx) & { user: Doc<"users">; campaign: Doc<"campaigns"> };

/** The caller's own conversation in this campaign, else BACKSTORY_NOT_FOUND (as in `backstory.ts`). */
async function ownConversation(ctx: CampaignCtx, id: Id<"backstoryConversations">) {
  const row = await ctx.db.get("backstoryConversations", id);
  if (row === null || row.campaignId !== ctx.campaign._id || row.userId !== ctx.user._id) throw appError("BACKSTORY_NOT_FOUND");
  return row;
}

/** Whether the caller has a reply or a summary on its way in this campaign. */
async function busy(ctx: CampaignCtx): Promise<boolean> {
  const userId = ctx.user._id;
  const campaignId = ctx.campaign._id;
  const summary = await ctx.db
    .query("backstoryConversations")
    .withIndex("by_user_campaign_summary", (q) => q.eq("userId", userId).eq("campaignId", campaignId).eq("summary.status", "pending"))
    .first();
  if (summary !== null) return true;
  for (const status of IN_FLIGHT) {
    const reply = await ctx.db
      .query("backstoryMessages")
      .withIndex("by_user_campaign_status", (q) => q.eq("userId", userId).eq("campaignId", campaignId).eq("status", status))
      .first();
    if (reply !== null) return true;
  }
  return false;
}

/** The conversation while it still waits for this request's summary, else null. */
async function waiting(ctx: QueryCtx, { conversationId, at }: Job): Promise<Doc<"backstoryConversations"> | null> {
  const row = await ctx.db.get("backstoryConversations", conversationId);
  return row?.summary?.status === "pending" && row.summary.at === at ? row : null;
}

// ---------------------------------------------------------------- public

/**
 * Asks for a summary of the caller's own conversation, saved as a new page of their journal. Counts as one of today's
 * messages. Each request makes a new page; the ones before it stay.
 */
export const request = campaignMutation({
  need: "view",
  rateLimit: "backstoryAsk",
  args: { conversationId: v.id("backstoryConversations") },
  returns: v.null(),
  handler: async (ctx, { conversationId }) => {
    await requireFeature(ctx, ctx.user, "backstory");
    const conversation = await ownConversation(ctx, conversationId);
    if (!lorekeeperAvailable()) throw appError("BACKSTORY_UNAVAILABLE");
    if (await busy(ctx)) throw appError("BACKSTORY_BUSY");
    // The assistant writes at most one message before the player's first.
    const first = await ctx.db
      .query("backstoryMessages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .take(2);
    if (!first.some((m) => m.role === "player")) throw appError("BACKSTORY_NO_IDEAS");
    // A full journal is refused before anything is spent; `savePage` checks again with the real number of entries.
    const { journal } = await currentJournal(ctx);
    if (journal !== null && journal.pageCount >= MAX_PAGES) throw appError("NOTE_PAGE_LIMIT");
    if (journal !== null && journal.entryCount >= MAX_JOURNAL_ENTRIES) throw appError("NOTE_JOURNAL_FULL");

    const at = Date.now();
    const reserved = await reserveMessage(ctx, ctx.user, ctx.campaign._id, at);
    await ctx.db.patch("backstoryConversations", conversation._id, { summary: { status: "pending", at } });
    const job: Job = { conversationId: conversation._id, at, userId: ctx.user._id, campaignId: ctx.campaign._id, reserved };
    const releaseId = await ctx.scheduler.runAfter(RELEASE_MS, internal.backstorySummary.release, { job });
    await ctx.scheduler.runAfter(0, internal.backstorySummary.run, { job, releaseId });
    return null;
  },
});

/** The latest summary of the caller's own conversation; null when none was asked for. No `pageId` once its page is torn out. */
export const status = campaignQuery({
  need: "view",
  args: { conversationId: v.id("backstoryConversations") },
  returns: v.union(backstorySummaryValidator, v.null()),
  handler: async (ctx, { conversationId }): Promise<BackstorySummary | null> => {
    await requireFeature(ctx, ctx.user, "backstory");
    const { summary } = await ownConversation(ctx, conversationId);
    if (summary === undefined) return null;
    const { pageId, ...rest } = summary;
    const page = pageId === undefined ? null : await ctx.db.get("journalPages", pageId);
    return page === null || page.binnedAt !== undefined ? rest : { ...rest, pageId: page._id };
  },
});

// ---------------------------------------------------------------- the run

/** What the summary call reads; null when nobody waits for it any more. Nothing GM-only passes through here. */
export const prepare = internalQuery({
  args: { job: jobValidator },
  handler: async (ctx, { job }): Promise<{ safe: SafeContext; history: BackstoryTurn[] } | null> => {
    const conversation = await waiting(ctx, job);
    const [user, campaign] = await Promise.all([ctx.db.get("users", job.userId), ctx.db.get("campaigns", job.campaignId)]);
    if (conversation === null || user === null || campaign === null) return null;
    const messages = await ctx.db
      .query("backstoryMessages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .take(BACKSTORY_LIMITS.messagesPerConversation);
    return { safe: await buildSafeContext(ctx, user, campaign, conversation.about), history: messages.map((m) => ({ role: m.role, text: m.text })) };
  },
});

type Saved = { pageId: Id<"journalPages"> } | { errorCode: SummaryFailure };

/** Writes the page with its entries, or says why not. Every refusal comes before the first write of the page. */
async function savePage(ctx: MutationCtx, conversation: Doc<"backstoryConversations">, text: string): Promise<Saved> {
  const entries = summaryEntries(text);
  if (entries.length === 0) return { errorCode: isNoIdeas(text) ? "BACKSTORY_NO_IDEAS" : "BACKSTORY_FAILED" };
  const [user, campaign] = await Promise.all([ctx.db.get("users", conversation.userId), ctx.db.get("campaigns", conversation.campaignId)]);
  if (user === null || campaign === null || campaign.deletedAt !== undefined || campaign.archivedAt !== undefined) return { errorCode: "BACKSTORY_FAILED" };

  let journal: Doc<"journals">;
  let pageId: Id<"journalPages">;
  try {
    ({ journal } = await ensureJournal(Object.assign({}, ctx, { user, campaign })));
    if (journal.entryCount + entries.length > MAX_JOURNAL_ENTRIES) return { errorCode: "NOTE_JOURNAL_FULL" };
    pageId = await insertPage(ctx, journal, {
      kind: "collection",
      title: summaryTitle(conversation.title),
      tape: journal.pageCount % TAPE_COUNT,
      visibility: defaultVisibility(ownsGmJournal(campaign, user._id)),
    });
  } catch (error) {
    const code = error instanceof ConvexError ? (error.data as AppError).code : null;
    if (code === "NOTE_PAGE_LIMIT") return { errorCode: code };
    // The player left the campaign meanwhile.
    if (code === "NOT_FOUND") return { errorCode: "BACKSTORY_FAILED" };
    throw error;
  }

  const now = Date.now();
  for (const [order, entry] of entries.entries()) {
    await ctx.db.insert("journalEntries", {
      campaignId: campaign._id,
      journalId: journal._id,
      pageId,
      authorId: user._id,
      ...(journal.characterId === undefined ? {} : { authorCharacterId: journal.characterId }),
      kind: "note",
      state: "open",
      star: false,
      text: entry,
      order,
      open: false,
      createdAt: now,
      updatedAt: now,
    });
  }
  const page = await ctx.db.get("journalPages", pageId);
  if (page === null) throw new Error("A page inserted in this mutation is missing.");
  await bumpCounts(ctx, page, { entries: entries.length });
  return { pageId };
}

/** The run's one write: settles the real cost, saves the page and records how it ended, all or nothing. */
export const finish = internalMutation({
  args: {
    job: jobValidator,
    releaseId: v.id("_scheduled_functions"),
    actualMicros: v.number(),
    result: v.union(v.object({ text: v.string() }), v.object({ errorCode: summaryFailureValidator })),
  },
  returns: v.null(),
  handler: async (ctx, { job, releaseId, actualMicros, result }) => {
    const scheduled = await ctx.db.system.get("_scheduled_functions", releaseId);
    const booked = scheduled?.state.kind === "pending";
    if (booked) await ctx.scheduler.cancel(releaseId);
    await settleReserved(ctx, job, booked ? job.reserved : { ...job.reserved, micros: 0 }, actualMicros);
    const conversation = await waiting(ctx, job);
    if (conversation === null) return null;
    const saved = "text" in result ? await savePage(ctx, conversation, result.text) : result;
    const status = "pageId" in saved ? "done" : "error";
    await ctx.db.patch("backstoryConversations", conversation._id, { summary: { status, at: job.at, ...saved } });
    return null;
  },
});

/** Ends a request whose run died: gives its booking back and frees the player. */
export const release = internalMutation({
  args: { job: jobValidator },
  returns: v.null(),
  handler: async (ctx, { job }) => {
    await settleReserved(ctx, job, job.reserved, 0);
    const conversation = await waiting(ctx, job);
    if (conversation !== null) {
      await ctx.db.patch("backstoryConversations", conversation._id, { summary: { status: "error", at: job.at, errorCode: "BACKSTORY_TIMEOUT" } });
    }
    return null;
  },
});

export const run = internalAction({
  args: { job: jobValidator, releaseId: v.id("_scheduled_functions") },
  returns: v.null(),
  handler: async (ctx, { job, releaseId }): Promise<null> => {
    const prep = await ctx.runQuery(internal.backstorySummary.prepare, { job });
    let actualMicros = 0;
    let result: { text: string } | { errorCode: SummaryFailure } = { errorCode: "BACKSTORY_FAILED" };
    if (prep !== null) {
      try {
        const reply = await send(summaryRequest(prep.safe, prep.history, SONNET), () => {}, new AbortController().signal);
        actualMicros = costMicros(reply.usage, reply.model || SONNET);
        result = { text: reply.text };
      } catch (error) {
        if (!(error instanceof ClaudeFailure)) throw error;
        const { text, usage, model } = error.partial;
        actualMicros = costMicros(usage, model || SONNET);
        // Cut at max_tokens: the whole sentences before the cut are still the player's ideas.
        result = error.reason === "too long" && text.trim() !== "" ? { text: dropCutEnd(text) } : { errorCode: failureCode(error) };
      }
    }
    await ctx.runMutation(internal.backstorySummary.finish, { job, releaseId, actualMicros, result });
    return null;
  },
});
