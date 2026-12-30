import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import { endStuck } from "./backstoryRun";
import { IN_FLIGHT } from "./lib/backstory/validators";

/**
 * Retention of the backstory assistant's tables (rule 8), run by `crons.ts`. Conversations are kept until their player
 * deletes them; a flag the GM dismissed goes after 90 days, an open one stays until the campaign or the account goes. Each job is internal, handles at most `BATCH` rows per
 * run and reschedules itself while a full batch was handled.
 */

export const BATCH = 200;

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** Usage rows are kept for 13 months, as the Lorekeeper's. */
export const USAGE_TTL_MS = 395 * DAY;
/** A reply still in flight after this long is stuck: its action died without its watchdog firing. */
export const STALE_RUN_MS = 10 * MINUTE;

/** A flag the GM dismissed is kept this long. */
export const DISMISSED_FLAG_TTL_MS = 90 * DAY;

/** Deletes flags dismissed over `DISMISSED_FLAG_TTL_MS` ago, oldest first. Open flags (no `dismissedAt`) are kept. */
export const expireDismissedFlags = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const cutoff = Date.now() - DISMISSED_FLAG_TTL_MS;
    const rows = await ctx.db
      .query("backstoryFlags")
      .withIndex("by_dismissed", (q) => q.gt("dismissedAt", 0).lt("dismissedAt", cutoff))
      .take(BATCH);
    for (const row of rows) await ctx.db.delete("backstoryFlags", row._id);
    if (rows.length === BATCH) await ctx.scheduler.runAfter(0, internal.backstoryRetention.expireDismissedFlags, {});
    return null;
  },
});

/** Deletes usage rows not touched for `USAGE_TTL_MS`, oldest first. */
export const expireUsage = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const cutoff = Date.now() - USAGE_TTL_MS;
    const rows = await ctx.db
      .query("backstoryUsage")
      .withIndex("by_updated", (q) => q.lt("updatedAt", cutoff))
      .take(BATCH);
    for (const row of rows) await ctx.db.delete("backstoryUsage", row._id);
    if (rows.length === BATCH) await ctx.scheduler.runAfter(0, internal.backstoryRetention.expireUsage, {});
    return null;
  },
});

/** Ends replies stuck for over `STALE_RUN_MS` as BACKSTORY_TIMEOUT, so none blocks its player or holds budget. */
export const expireStaleRuns = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const cutoff = Date.now() - STALE_RUN_MS;
    let handled = 0;
    for (const status of IN_FLIGHT) {
      const rows = await ctx.db
        .query("backstoryMessages")
        .withIndex("by_status_updated", (q) => q.eq("status", status).lt("updatedAt", cutoff))
        .take(BATCH - handled);
      for (const row of rows) await endStuck(ctx, row);
      handled += rows.length;
      if (handled >= BATCH) break;
    }
    if (handled >= BATCH) await ctx.scheduler.runAfter(0, internal.backstoryRetention.expireStaleRuns, {});
    return null;
  },
});
