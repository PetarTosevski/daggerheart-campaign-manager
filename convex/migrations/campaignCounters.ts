import { internal } from "../_generated/api";
import { recountGm } from "../lib/campaignCounters";
import { migrations } from "../lib/migrations";

/**
 * Backfills the live-campaign counters (bead dcm-8hs6, docs/tasks/TASK-RB1.md, `lib/campaignCounters.ts`). Until it has
 * run, the campaign caps count the campaigns index as before (no GM row, or an app row that is not `complete`).
 *
 * Run once per deployment, right after the deploy that adds `campaignCounters` (dry run first, see `run.ts`):
 *   npx convex run migrations/run:run '{fn: "migrations/campaignCounters:recountGms", dryRun: true}'
 *   npx convex run migrations/campaignCounters:backfill
 *
 * Both steps are idempotent, so `reset: true` is safe (and needed after the app count had to start a new epoch, which
 * logs "rerun migrations/campaignCounters"):
 *   npx convex run migrations/campaignCounters:backfill '{reset: true}'
 *
 * 1. `recountGms` walks `users`: each user's GM row is set to the exact count of its live campaigns (index
 *    `by_owner_deletedAt_archivedAt`) and counted into the app row, which the first user's step creates (not complete).
 *    Each step is one transaction, so a create, delete, archive … running alongside is counted exactly once.
 * 2. `markComplete` sets `complete` on the app row: every user was counted in, so the caps now read it.
 */
export const recountGms = migrations.define({
  table: "users",
  migrateOne: async (ctx, user) => {
    await recountGm(ctx, user._id);
  },
});

export const markComplete = migrations.define({
  table: "campaignCounters",
  migrateOne: (_ctx, row) => (row.scope === "app" && !row.complete ? { complete: true } : undefined),
});

export const backfill = migrations.runner([internal.migrations.campaignCounters.recountGms, internal.migrations.campaignCounters.markComplete]);
