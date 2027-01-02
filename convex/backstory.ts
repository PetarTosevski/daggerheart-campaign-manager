import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v, type Infer } from "convex/values";

import { BACKSTORY_LIMITS, NEW_CONVERSATION_TITLE } from "../src/lib/backstory/limits";
import { appError } from "../src/lib/errors/app-error";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { deleteMessageBatch, isInFlight, WATCHDOG_MS } from "./backstoryRun";
import { dailyLimit, requireWeaver, weaverOn } from "./lib/backstory/settings";
import { remainingToday, reserveMessage, settleMessage } from "./lib/backstory/usage";
import { backstoryAboutValidator, backstoryFailureValidator, backstoryRoleValidator, backstoryStatusValidator, IN_FLIGHT } from "./lib/backstory/validators";
import { lorekeeperAvailable } from "./lib/claude";
import { campaignMutation, campaignQuery, gmQuery } from "./lib/functions";
import type { Permission } from "./lib/permissions";

/**
 * The backstory assistant's chat (plan backstory-assistant, BS1; docs/tasks/TASK-BS1-BACKSTORY-SERVER.md): it asks a
 * player questions that help them design their own backstory. `start` opens a conversation, with a first message or
 * with none (then the assistant speaks first); `ask` sends a message in one. Both store a pending reply and schedule
 * `backstoryRun.run`, which streams into it; clients see it through `listMessages`.
 *
 * Who reads what: a conversation is its player's. While they share it (`sharedWithGm`), the GM and co-GMs read it too.
 * For anyone else it does not exist: BACKSTORY_NOT_FOUND, the same as for one that is gone. The app owner's read-only
 * view reads what the GM reads, so never a private one. No other player ever reads one, and nothing here answers with
 * a flag, a steer, a cost or a model.
 *
 * The feature switch `backstory`: off, `available` and `access` say so and everything else throws FEATURE_OFF.
 */

// ---------------------------------------------------------------- shapes

const conversationView = v.object({
  _id: v.id("backstoryConversations"),
  title: v.string(),
  userId: v.id("users"),
  /** The player's display name. */
  playerName: v.string(),
  /** The caller's own: only then may they write, stop, share, rename and delete. */
  mine: v.boolean(),
  sharedWithGm: v.boolean(),
  messageCount: v.number(),
  lastAt: v.number(),
  createdAt: v.number(),
});
export type BackstoryConversationView = Infer<typeof conversationView>;

const messageView = v.object({
  _id: v.id("backstoryMessages"),
  _creationTime: v.number(),
  conversationId: v.id("backstoryConversations"),
  role: backstoryRoleValidator,
  status: backstoryStatusValidator,
  text: v.string(),
  errorCode: v.optional(backstoryFailureValidator),
  createdAt: v.number(),
  updatedAt: v.number(),
});
export type BackstoryMessageView = Infer<typeof messageView>;

const sentValidator = v.object({ conversationId: v.id("backstoryConversations"), answerId: v.id("backstoryMessages") });

type CampaignCtx = (QueryCtx | MutationCtx) & { user: Doc<"users">; campaign: Doc<"campaigns"> };

async function toConversationView(ctx: CampaignCtx, row: Doc<"backstoryConversations">): Promise<BackstoryConversationView> {
  const player = row.userId === ctx.user._id ? ctx.user : await ctx.db.get("users", row.userId);
  return {
    _id: row._id,
    title: row.title,
    userId: row.userId,
    playerName: player?.name?.trim() || player?.email?.split("@")[0] || "Player",
    mine: row.userId === ctx.user._id,
    sharedWithGm: row.sharedWithGm,
    messageCount: row.messageCount,
    lastAt: row.lastAt,
    createdAt: row.createdAt,
  };
}

function toMessageView(row: Doc<"backstoryMessages">): BackstoryMessageView {
  return {
    _id: row._id,
    _creationTime: row._creationTime,
    conversationId: row.conversationId,
    role: row.role,
    status: row.status,
    text: row.text,
    ...(row.errorCode === undefined ? {} : { errorCode: row.errorCode }),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// ---------------------------------------------------------------- access

/** The caller's own conversation in this campaign, else BACKSTORY_NOT_FOUND. */
async function ownConversation(ctx: CampaignCtx, id: Id<"backstoryConversations">) {
  const row = await ctx.db.get("backstoryConversations", id);
  if (row === null || row.campaignId !== ctx.campaign._id || row.userId !== ctx.user._id) throw appError("BACKSTORY_NOT_FOUND");
  return row;
}

/** The caller's own, or one shared with the GM when the caller is the GM or a co-GM; else BACKSTORY_NOT_FOUND. */
async function readableConversation(ctx: CampaignCtx & { permission: Permission }, id: Id<"backstoryConversations">) {
  const row = await ctx.db.get("backstoryConversations", id);
  if (row === null || row.campaignId !== ctx.campaign._id) throw appError("BACKSTORY_NOT_FOUND");
  if (row.userId !== ctx.user._id && !(row.sharedWithGm && ctx.permission === "owner")) throw appError("BACKSTORY_NOT_FOUND");
  return row;
}

/** The caller's reply in flight in this campaign, if any (at most one). */
async function inFlightReply(ctx: CampaignCtx) {
  for (const status of IN_FLIGHT) {
    const row = await ctx.db
      .query("backstoryMessages")
      .withIndex("by_user_campaign_status", (q) => q.eq("userId", ctx.user._id).eq("campaignId", ctx.campaign._id).eq("status", status))
      .first();
    if (row !== null) return row;
  }
  return null;
}

// ---------------------------------------------------------------- writing

function validMessage(message: string): string {
  const text = message.trim();
  if (text === "" || text.length > BACKSTORY_LIMITS.message) throw appError("BACKSTORY_MESSAGE_INVALID");
  return text;
}

/** A title from the player's first message: one line, cut. */
function titleOf(message: string): string {
  const line = message.replace(/\s+/g, " ").trim();
  return line.length <= BACKSTORY_LIMITS.title ? line : `${line.slice(0, BACKSTORY_LIMITS.title - 1).trimEnd()}…`;
}

/** Refuses a caller who may not get a reply now, before anything is counted or stored. */
async function assertCanSend(ctx: CampaignCtx): Promise<void> {
  if (!lorekeeperAvailable()) throw appError("BACKSTORY_UNAVAILABLE");
  if ((await inFlightReply(ctx)) !== null) throw appError("BACKSTORY_BUSY");
  // A summary on its way (`backstorySummary.request`) counts too: one model job per person per campaign.
  const summary = await ctx.db
    .query("backstoryConversations")
    .withIndex("by_user_campaign_summary", (q) => q.eq("userId", ctx.user._id).eq("campaignId", ctx.campaign._id).eq("summary.status", "pending"))
    .first();
  if (summary !== null) throw appError("BACKSTORY_BUSY");
}

/** Stores the player's message (if any) and a pending reply, and schedules the run and its watchdog. */
async function send(
  ctx: MutationCtx & CampaignCtx,
  conversationId: Id<"backstoryConversations">,
  message: string | undefined,
  booking: { now: number; reserved: NonNullable<Doc<"backstoryMessages">["reserved"]> },
) {
  const { now, reserved } = booking;
  const base = { conversationId, campaignId: ctx.campaign._id, userId: ctx.user._id, createdAt: now, updatedAt: now };
  if (message !== undefined) await ctx.db.insert("backstoryMessages", { ...base, role: "player", status: "done", text: message });
  const answerId = await ctx.db.insert("backstoryMessages", { ...base, role: "assistant", status: "pending", text: "", reserved });
  await ctx.scheduler.runAfter(0, internal.backstoryRun.run, { answerId });
  await ctx.scheduler.runAfter(WATCHDOG_MS, internal.backstoryRun.watchdog, { answerId });
  return { conversationId, answerId };
}

// ---------------------------------------------------------------- queries

/** Whether the assistant can answer the caller: the feature is on for them and the server has a model. */
export const available = campaignQuery({
  need: "view",
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => lorekeeperAvailable() && (await weaverOn(ctx)),
});

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * What the composer needs. The client passes the current UTC `day` ("YYYY-MM-DD"), so the query stays cached (CF10).
 * `canAsk`: a member with the feature on, on a server with a model, messages left today and budget left this month.
 * `remaining` is the caller's own count (9999 for the app owner, who is never capped); `budgetReached` says that the
 * app's monthly budget is used up.
 */
export const access = campaignQuery({
  need: "view",
  args: { day: v.string() },
  returns: v.object({ available: v.boolean(), canAsk: v.boolean(), remaining: v.number(), budgetReached: v.boolean() }),
  handler: async (ctx, { day }) => {
    if (!DAY.test(day)) throw appError("INVALID");
    const isAvailable = lorekeeperAvailable() && (await weaverOn(ctx));
    const left = await remainingToday(ctx, ctx.user, ctx.campaign, day);
    return { available: isAvailable, canAsk: isAvailable && !ctx.ownerView && left.remaining > 0 && !left.budgetReached, ...left };
  },
});

/** The GM's settings section: the app's own daily limit per person, the most a campaign's limit can be. */
export const appDailyLimit = gmQuery({
  args: {},
  returns: v.number(),
  handler: async (ctx) => dailyLimit(ctx),
});

const LISTED = 30;

/** The caller's own conversations and, for the GM and co-GMs, the ones players share with them; newest first. */
export const listConversations = campaignQuery({
  need: "view",
  // ctx.permission must be exact up to "owner": only GMs get the shared ones.
  enough: "owner",
  args: {},
  returns: v.object({ mine: v.array(conversationView), shared: v.array(conversationView) }),
  handler: async (ctx) => {
    await requireWeaver(ctx);
    const mine = await ctx.db
      .query("backstoryConversations")
      .withIndex("by_user_campaign_last", (q) => q.eq("userId", ctx.user._id).eq("campaignId", ctx.campaign._id))
      .order("desc")
      .take(LISTED);
    // Read past the caller's own shared ones, so the players' still fill the list.
    const shared =
      ctx.permission === "owner"
        ? await ctx.db
            .query("backstoryConversations")
            .withIndex("by_campaign_shared_last", (q) => q.eq("campaignId", ctx.campaign._id).eq("sharedWithGm", true))
            .order("desc")
            .take(LISTED * 2)
        : [];
    const others = shared.filter((row) => row.userId !== ctx.user._id).slice(0, LISTED);
    return {
      mine: await Promise.all(mine.map((row) => toConversationView(ctx, row))),
      shared: await Promise.all(others.map((row) => toConversationView(ctx, row))),
    };
  },
});

export const getConversation = campaignQuery({
  need: "view",
  enough: "owner",
  args: { conversationId: v.id("backstoryConversations") },
  returns: conversationView,
  handler: async (ctx, { conversationId }) => {
    await requireWeaver(ctx);
    return toConversationView(ctx, await readableConversation(ctx, conversationId));
  },
});

/** A readable conversation's messages, newest first (the client reverses them), paginated. */
export const listMessages = campaignQuery({
  need: "view",
  enough: "owner",
  args: { conversationId: v.id("backstoryConversations"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(messageView),
  handler: async (ctx, { conversationId, paginationOpts }) => {
    await requireWeaver(ctx);
    const conversation = await readableConversation(ctx, conversationId);
    const result = await ctx.db
      .query("backstoryMessages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id))
      .order("desc")
      .paginate(paginationOpts);
    return { ...result, page: result.page.map(toMessageView) };
  },
});

// ---------------------------------------------------------------- mutations

/**
 * Opens a conversation. With `message` it is the player's first message; without one the assistant greets the player
 * and asks the first question. Either way the reply counts as one of today's messages. Private unless `sharedWithGm`.
 */
export const start = campaignMutation({
  need: "view",
  rateLimit: "backstoryAsk",
  args: { message: v.optional(v.string()), sharedWithGm: v.optional(v.boolean()), about: v.optional(backstoryAboutValidator) },
  returns: sentValidator,
  handler: async (ctx, { message, sharedWithGm, about }) => {
    await requireWeaver(ctx);
    const text = message === undefined ? undefined : validMessage(message);
    await assertCanSend(ctx);
    const now = Date.now();
    const reserved = await reserveMessage(ctx, ctx.user, ctx.campaign, now);
    const conversationId = await ctx.db.insert("backstoryConversations", {
      campaignId: ctx.campaign._id,
      userId: ctx.user._id,
      title: text === undefined ? NEW_CONVERSATION_TITLE : titleOf(text),
      sharedWithGm: sharedWithGm ?? false,
      // Which character it is about (the wizard link sends the draft, the sheet link its character). A character that
      // is not the caller's own is not refused here: the context builder falls back to their own (no id is an oracle).
      ...(about === undefined ? {} : { about }),
      messageCount: text === undefined ? 1 : 2,
      lastAt: now,
      createdAt: now,
    });
    return send(ctx, conversationId, text, { now, reserved });
  },
});

/** Sends the player's next message in their own conversation. The first one names a conversation that has no name yet. */
export const ask = campaignMutation({
  need: "view",
  rateLimit: "backstoryAsk",
  args: { conversationId: v.id("backstoryConversations"), message: v.string() },
  returns: sentValidator,
  handler: async (ctx, { conversationId, message }) => {
    await requireWeaver(ctx);
    const conversation = await ownConversation(ctx, conversationId);
    const text = validMessage(message);
    if (conversation.messageCount + 2 > BACKSTORY_LIMITS.messagesPerConversation) throw appError("BACKSTORY_CONVERSATION_FULL");
    await assertCanSend(ctx);
    const now = Date.now();
    const reserved = await reserveMessage(ctx, ctx.user, ctx.campaign, now);
    const unnamed = conversation.messageCount === 1 && conversation.title === NEW_CONVERSATION_TITLE;
    await ctx.db.patch("backstoryConversations", conversation._id, {
      messageCount: conversation.messageCount + 2,
      lastAt: now,
      ...(unnamed ? { title: titleOf(text) } : {}),
    });
    return send(ctx, conversation._id, text, { now, reserved });
  },
});

/**
 * Stops the caller's own reply: it ends as `stopped` with the text so far, and the run aborts at its next patch and
 * books what it really cost. A finished reply is left as it is.
 */
export const stop = campaignMutation({
  need: "view",
  args: { answerId: v.id("backstoryMessages") },
  returns: v.null(),
  handler: async (ctx, { answerId }) => {
    await requireWeaver(ctx);
    const row = await ctx.db.get("backstoryMessages", answerId);
    if (row === null || row.campaignId !== ctx.campaign._id || row.userId !== ctx.user._id || row.role !== "assistant") throw appError("BACKSTORY_NOT_FOUND");
    if (!isInFlight(row)) return null;
    await ctx.db.patch("backstoryMessages", row._id, { status: "stopped", updatedAt: Date.now() });
    await settleMessage(ctx, row, 0);
    return null;
  },
});

/** Lets the GM and co-GMs read the caller's conversation, or takes that back. Only its player decides. */
export const setSharedWithGm = campaignMutation({
  need: "view",
  args: { conversationId: v.id("backstoryConversations"), sharedWithGm: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { conversationId, sharedWithGm }) => {
    await requireWeaver(ctx);
    const row = await ownConversation(ctx, conversationId);
    if (row.sharedWithGm !== sharedWithGm) await ctx.db.patch("backstoryConversations", row._id, { sharedWithGm });
    return null;
  },
});

/** Renames the caller's conversation. */
export const rename = campaignMutation({
  need: "view",
  args: { conversationId: v.id("backstoryConversations"), title: v.string() },
  returns: v.null(),
  handler: async (ctx, { conversationId, title }) => {
    await requireWeaver(ctx);
    const row = await ownConversation(ctx, conversationId);
    const next = title.replace(/\s+/g, " ").trim();
    if (next === "" || next.length > BACKSTORY_LIMITS.title) throw appError("BACKSTORY_TITLE_INVALID");
    if (next !== row.title) await ctx.db.patch("backstoryConversations", row._id, { title: next });
    return null;
  },
});

/**
 * Deletes the caller's conversation with its messages (in bounded batches, the rest by a scheduled job). Refused with
 * BACKSTORY_BUSY while a reply is on its way in it. Flags about it stay for the GM: they are the GM's notes.
 */
export const removeConversation = campaignMutation({
  need: "view",
  args: { conversationId: v.id("backstoryConversations") },
  returns: v.null(),
  handler: async (ctx, { conversationId }) => {
    await requireWeaver(ctx);
    const row = await ownConversation(ctx, conversationId);
    if ((await inFlightReply(ctx))?.conversationId === row._id) throw appError("BACKSTORY_BUSY");
    await ctx.db.delete("backstoryConversations", row._id);
    if (await deleteMessageBatch(ctx, row._id)) await ctx.scheduler.runAfter(0, internal.backstoryRun.purgeConversation, { conversationId: row._id });
    return null;
  },
});
