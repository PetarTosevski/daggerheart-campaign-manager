import { makeFunctionReference } from "convex/server";

import { CHECKER_MAX_TOKENS } from "../../../src/lib/backstory/checker";
import { TALKER_MAX_TOKENS } from "../../../src/lib/backstory/prompt";
import { appError } from "../../../src/lib/errors/app-error";
import { reserveMicros } from "../../../src/lib/lorekeeper/pricing";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { readAppConfig } from "../appConfig";
import { appConfigRow, isAppOwner } from "../appOwner";
import { SONNET } from "../claude";
import { SPEND_ALERT_SHARE, UNCAPPED_LEFT, usageDay, usageMonth } from "../lorekeeper/caps";
import { campaignDailyLimit, dailyLimit } from "./settings";
import type { BackstoryReserved } from "./validators";

/**
 * The backstory assistant's counters (plan backstory-assistant, BS1). A message counts on its own `backstoryUsage` row
 * (person, day, campaign), against the app's daily limit over all campaigns and the GM's own for this one (the lower
 * wins); its cost counts there and on the app's monthly counter, the
 * Lorekeeper's `lorekeeperUsage` row of kind "deployment", so one monthly budget covers both. The Lorekeeper's
 * per-campaign and per-person counters, and its question count, are never touched.
 *
 * `lib/lorekeeper/caps.ts` always books its three counters together, so the monthly row is booked here. At the monthly
 * limit a message is refused with LOREKEEPER_CAP_DEPLOYMENT whatever the owner's "at the limit" choice for the
 * Lorekeeper is: "GMs only" and "Shorter answers" say nothing about this assistant. The app owner is counted, never
 * refused.
 */

/** Worst-case input of the talker (safe context, conversation, prompt) and the checker (the same plus the secrets). */
export const TALKER_RESERVE_TOKENS = 25_000;
export const CHECKER_RESERVE_TOKENS = 45_000;

/** The worst case of one message, both calls. */
export function messageReserveMicros(): number {
  return (
    reserveMicros(SONNET, TALKER_MAX_TOKENS, { inputTokens: TALKER_RESERVE_TOKENS }) +
    reserveMicros(SONNET, CHECKER_MAX_TOKENS, { inputTokens: CHECKER_RESERVE_TOKENS })
  );
}

/** A person's rows of one day: one per campaign they wrote in that day. */
const DAY_ROWS = 200;

/** The messages a person sent on a day: over all their campaigns, and in `campaignId`. */
async function sentOn(ctx: QueryCtx, userId: Id<"users">, day: string, campaignId: Id<"campaigns">): Promise<{ all: number; here: number }> {
  const rows = await ctx.db
    .query("backstoryUsage")
    .withIndex("by_user_day_campaign", (q) => q.eq("userId", userId).eq("day", day))
    .take(DAY_ROWS);
  const sum = (list: typeof rows) => list.reduce((total, r) => total + r.messages, 0);
  return { all: sum(rows), here: sum(rows.filter((r) => r.campaignId === campaignId)) };
}

function monthRow(ctx: QueryCtx, month: string): Promise<Doc<"lorekeeperUsage"> | null> {
  return ctx.db
    .query("lorekeeperUsage")
    .withIndex("by_kind_period", (q) => q.eq("kind", "deployment").eq("period", month))
    .first();
}

async function monthlyLimitMicros(ctx: QueryCtx): Promise<number> {
  return Math.round((await readAppConfig(ctx)).lorekeeper.monthlyUsd * 1_000_000);
}

/** What `user` may still send in `campaign` on `day`: the messages left, and whether the app's monthly budget is used up. */
export async function remainingToday(ctx: QueryCtx, user: Doc<"users">, campaign: Doc<"campaigns">, day: string): Promise<{ remaining: number; budgetReached: boolean }> {
  if (await isAppOwner(ctx, user)) return { remaining: UNCAPPED_LEFT, budgetReached: false };
  const [limit, sent, row, budget] = await Promise.all([dailyLimit(ctx), sentOn(ctx, user._id, day, campaign._id), monthRow(ctx, day.slice(0, 7)), monthlyLimitMicros(ctx)]);
  const own = campaignDailyLimit(campaign);
  const left = Math.min(limit - sent.all, own === null ? Number.POSITIVE_INFINITY : own - sent.here);
  return { remaining: Math.max(0, left), budgetReached: (row?.costMicros ?? 0) + messageReserveMicros() > budget };
}

/**
 * Adds to a person's day row in a campaign. Only a message creates the row: a cost settled after the campaign or the
 * account was purged brings none back.
 */
async function bumpOwn(ctx: MutationCtx, userId: Id<"users">, campaignId: Id<"campaigns">, day: string, add: { messages: number; micros: number }): Promise<void> {
  const row = await ctx.db
    .query("backstoryUsage")
    .withIndex("by_user_day_campaign", (q) => q.eq("userId", userId).eq("day", day).eq("campaignId", campaignId))
    .unique();
  const updatedAt = Date.now();
  if (row !== null) {
    await ctx.db.patch("backstoryUsage", row._id, { messages: row.messages + add.messages, costMicros: row.costMicros + add.micros, updatedAt });
  } else if (add.messages > 0) {
    await ctx.db.insert("backstoryUsage", { userId, campaignId, day, messages: add.messages, costMicros: add.micros, updatedAt });
  }
}

/** Adds to the app's monthly counter, never below 0. */
async function bumpMonth(ctx: MutationCtx, month: string, micros: number): Promise<number> {
  const row = await monthRow(ctx, month);
  const costMicros = Math.max(0, (row?.costMicros ?? 0) + micros);
  const updatedAt = Date.now();
  if (row !== null) await ctx.db.patch("lorekeeperUsage", row._id, { costMicros, updatedAt });
  else if (micros > 0) await ctx.db.insert("lorekeeperUsage", { kind: "deployment", period: month, questions: 0, costMicros, updatedAt });
  return costMicros;
}

// By name, as in `lib/lorekeeper/caps.ts`.
const spendAlertRef = makeFunctionReference<"action", { month: string }, null>("spendAlert:send");

/**
 * The owner's one email a month at 80% of the budget, by the rules of `spendAlert` in `lib/lorekeeper/caps.ts` (which
 * is private there) and with the same mark, so the two never send twice.
 */
async function alertOwner(ctx: MutationCtx, month: string, spentMicros: number): Promise<void> {
  const limit = await monthlyLimitMicros(ctx);
  if (limit <= 0 || spentMicros < limit * SPEND_ALERT_SHARE || month !== usageMonth(Date.now())) return;
  const row = await appConfigRow(ctx);
  if (row === null || row.ownerId === undefined || row.spendAlertMonth === month || row.lorekeeper?.emailAt80 === false) return;
  await ctx.db.patch("appConfig", row._id, { spendAlertMonth: month });
  await ctx.scheduler.runAfter(0, spendAlertRef, { month });
}

/** Counts one message and books its worst case, or throws BACKSTORY_DAILY_LIMIT / LOREKEEPER_CAP_DEPLOYMENT. */
export async function reserveMessage(ctx: MutationCtx, user: Doc<"users">, campaign: Doc<"campaigns">, now: number): Promise<BackstoryReserved> {
  const day = usageDay(now);
  const month = usageMonth(now);
  const { remaining, budgetReached } = await remainingToday(ctx, user, campaign, day);
  if (remaining <= 0) throw appError("BACKSTORY_DAILY_LIMIT");
  if (budgetReached) throw appError("LOREKEEPER_CAP_DEPLOYMENT");
  const micros = messageReserveMicros();
  await bumpOwn(ctx, user._id, campaign._id, day, { messages: 1, micros: 0 });
  await bumpMonth(ctx, month, micros);
  return { micros, day, month };
}

/**
 * Releases what a reply still has booked and books what it really cost (0: only release it, on Stop and for a run that
 * died). Each release takes the whole open amount and leaves 0, so no order of Stop, run and sweeps counts it twice.
 */
export async function settleMessage(ctx: MutationCtx, row: Doc<"backstoryMessages">, actualMicros: number): Promise<void> {
  if (row.reserved === undefined) return;
  await settleReserved(ctx, row, row.reserved, actualMicros);
  if (row.reserved.micros > 0) await ctx.db.patch("backstoryMessages", row._id, { reserved: { ...row.reserved, micros: 0 } });
}

/** The counters' part of a settlement: releases what `reserved` still books for a person and adds the real cost. */
export async function settleReserved(
  ctx: MutationCtx,
  { userId, campaignId }: { userId: Id<"users">; campaignId: Id<"campaigns"> },
  { micros, day, month }: BackstoryReserved,
  actualMicros: number,
): Promise<void> {
  const actual = Number.isFinite(actualMicros) ? Math.max(0, Math.round(actualMicros)) : 0;
  if (micros === 0 && actual === 0) return;
  const spent = await bumpMonth(ctx, month, actual - micros);
  if (actual > 0) {
    await bumpOwn(ctx, userId, campaignId, day, { messages: 0, micros: actual });
    await alertOwner(ctx, month, spent);
  }
}
