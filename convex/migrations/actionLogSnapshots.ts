import { migrations } from "../lib/migrations";

/**
 * dcm-bxp.31 part 3 (review L8), rule 7 "migrate": an `actionLog` row's `before` sheet moves out of the row into its own
 * `actionLogSnapshots` row, so listing the log (`feed.list` and the other readers) never loads it. Each row that still
 * carries the legacy `before` field gets its snapshot row (unless it has one already), is marked `hasBefore` and loses
 * `before`. `readBefore` (convex/lib/actionLog.ts) reads both shapes, so undo works the same before, during and after
 * the run. Idempotent: a moved row has nothing left to move, so `reset: true` is safe. Run once per deployment (see
 * `run.ts`; add `--prod` for production):
 *   npx convex run migrations/run:run '{fn: "migrations/actionLogSnapshots:moveBefore", dryRun: true}'
 *   npx convex run migrations/run:run '{fn: "migrations/actionLogSnapshots:moveBefore"}'
 * Afterwards (narrow, a follow-up bead under dcm-bxp.31): drop `before` from `actionLogFields` and the legacy fallback
 * of `readBefore` / `hasBefore`.
 */
export const moveBefore = migrations.define({
  table: "actionLog",
  batchSize: 50,
  migrateOne: async (ctx, row) => {
    if (row.before === undefined) return;
    const existing = await ctx.db
      .query("actionLogSnapshots")
      .withIndex("by_action", (q) => q.eq("actionLogId", row._id))
      .unique();
    if (existing === null) await ctx.db.insert("actionLogSnapshots", { campaignId: row.campaignId, actionLogId: row._id, before: row.before, at: row.at });
    return { before: undefined, hasBefore: true as const };
  },
});
