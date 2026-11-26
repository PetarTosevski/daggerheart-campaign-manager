import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * Live-campaign counters (bead dcm-8hs6, docs/tasks/TASK-RB1.md): the one place that reads and adjusts the
 * `campaignCounters` rows. A campaign is live while `deletedAt` and `archivedAt` are both unset; every path that inserts
 * a campaign or changes its `deletedAt`, `archivedAt` or `ownerId` calls `syncLiveCounters` after its write.
 *
 * - `gm` row: one GM's live campaigns. Created on the GM's first change (or by the backfill) from an exact count of
 *   the `by_owner_deletedAt_archivedAt` index, then kept by +1 / -1. A step that would go below 0 recounts instead.
 * - `app` row: the sum of the GM rows whose `appEpoch` equals its `epoch`. Created by the backfill
 *   (`migrations/campaignCounters`), which counts every user's GM row in and then sets `complete`. A GM row touched
 *   while an app row exists is counted in at once. A step that would take it below 0 can't be recounted cheaply: it
 *   starts a new epoch (`live` 0, not complete), so the caps fall back to the index until the backfill runs again.
 *
 * Before the backfill (no GM row, or no complete app row), `liveCounts` returns null and the caps count the index as
 * they did before. OCC: every create, delete, restore, archive and unarchive writes the app row, so they conflict with
 * each other and retry; fine at this app's campaign-creation rate.
 */

type Liveness = Pick<Doc<"campaigns">, "ownerId" | "deletedAt" | "archivedAt">;
type GmRow = Extract<Doc<"campaignCounters">, { scope: "gm" }>;
type AppRow = Extract<Doc<"campaignCounters">, { scope: "app" }>;

/** Live = neither deleted nor archived: the campaigns the caps count. */
export function isLiveCampaign(c: Pick<Doc<"campaigns">, "deletedAt" | "archivedAt">): boolean {
  return c.deletedAt === undefined && c.archivedAt === undefined;
}

async function gmRow(ctx: QueryCtx, ownerId: Id<"users">): Promise<GmRow | null> {
  const row = await ctx.db
    .query("campaignCounters")
    .withIndex("by_scope_owner", (q) => q.eq("scope", "gm").eq("ownerId", ownerId))
    .unique();
  return row?.scope === "gm" ? row : null;
}

export async function appCounterRow(ctx: QueryCtx): Promise<AppRow | null> {
  const row = await ctx.db
    .query("campaignCounters")
    .withIndex("by_scope_owner", (q) => q.eq("scope", "app"))
    .unique();
  return row?.scope === "app" ? row : null;
}

/**
 * The exact number of the GM's live campaigns, from the index. Bounded by the per-GM cap (create, restore and unarchive
 * check it; only an account purge's hand-over can add past it), so it reads few rows.
 */
export async function countGmLive(ctx: QueryCtx, ownerId: Id<"users">): Promise<number> {
  let n = 0;
  const rows = ctx.db
    .query("campaigns")
    .withIndex("by_owner_deletedAt_archivedAt", (q) => q.eq("ownerId", ownerId).eq("deletedAt", undefined).eq("archivedAt", undefined));
  for await (const row of rows) {
    void row;
    n++;
  }
  return n;
}

/** The counts the caps read; null where the counter is not backfilled (count the index instead). */
export async function liveCounts(ctx: QueryCtx, ownerId: Id<"users">): Promise<{ gm: number | null; app: number | null }> {
  const [gm, app] = await Promise.all([gmRow(ctx, ownerId), appCounterRow(ctx)]);
  return { gm: gm?.live ?? null, app: app?.complete === true ? app.live : null };
}

/** Moves the app row by `delta`; below 0 it starts a new epoch instead (see the module comment). */
async function moveApp(ctx: MutationCtx, app: AppRow, delta: number): Promise<void> {
  if (delta === 0) return;
  const next = app.live + delta;
  if (next >= 0) {
    await ctx.db.patch("campaignCounters", app._id, { live: next });
    return;
  }
  console.error(`campaignCounters: app count ${app.live} + ${delta} < 0; new epoch, rerun migrations/campaignCounters with reset`);
  await ctx.db.patch("campaignCounters", app._id, { live: 0, epoch: Math.max(app.epoch + 1, Date.now()), complete: false });
}

/**
 * Sets the GM row to `live` (creating it when `row` is null) and counts it into the app row, if there is one: the app
 * row moves by the difference to what this GM already added to it at its epoch.
 */
async function writeGm(ctx: MutationCtx, ownerId: Id<"users">, row: GmRow | null, live: number): Promise<void> {
  const app = await appCounterRow(ctx);
  const counted = app !== null && row !== null && row.appEpoch === app.epoch ? row.live : 0;
  const appEpoch = app?.epoch ?? row?.appEpoch;
  if (row === null) {
    await ctx.db.insert("campaignCounters", { scope: "gm", ownerId, live, ...(appEpoch === undefined ? {} : { appEpoch }) });
  } else if (row.live !== live || row.appEpoch !== appEpoch) {
    await ctx.db.patch("campaignCounters", row._id, { live, appEpoch });
  }
  if (app !== null) await moveApp(ctx, app, live - counted);
}

/** One GM gained (+1) or lost (-1) a live campaign; call after the write. */
async function stepGm(ctx: MutationCtx, ownerId: Id<"users">, delta: 1 | -1): Promise<void> {
  const row = await gmRow(ctx, ownerId);
  // No row yet: the index count already includes this write.
  if (row === null) return writeGm(ctx, ownerId, null, await countGmLive(ctx, ownerId));
  let next = row.live + delta;
  if (next < 0) {
    console.error(`campaignCounters: GM ${ownerId} count ${row.live} + ${delta} < 0; recounted`);
    next = await countGmLive(ctx, ownerId);
  }
  await writeGm(ctx, ownerId, row, next);
}

/**
 * Keeps both counters in step after a campaign write: `before` is the campaign before it (null for an insert), `after`
 * its liveness fields after it. Handles becoming live, stopping being live, and a live campaign changing owner.
 */
export async function syncLiveCounters(ctx: MutationCtx, before: Liveness | null, after: Liveness): Promise<void> {
  const was = before !== null && isLiveCampaign(before);
  const is = isLiveCampaign(after);
  const sameOwner = before !== null && before.ownerId === after.ownerId;
  if (was && !(is && sameOwner)) await stepGm(ctx, before.ownerId, -1);
  if (is && !(was && sameOwner)) await stepGm(ctx, after.ownerId, 1);
}

/**
 * The backfill's step for one user: sets the GM row to the index count and counts it into the app row (created, not
 * complete, when missing). Idempotent; a user with no live campaigns and no row gets no row.
 */
export async function recountGm(ctx: MutationCtx, ownerId: Id<"users">): Promise<void> {
  if ((await appCounterRow(ctx)) === null) {
    // A fresh epoch (the time), so a GM row left from an app row deleted by hand never counts as included.
    await ctx.db.insert("campaignCounters", { scope: "app", live: 0, epoch: Date.now(), complete: false });
  }
  const row = await gmRow(ctx, ownerId);
  const live = await countGmLive(ctx, ownerId);
  if (row === null && live === 0) return;
  await writeGm(ctx, ownerId, row, live);
}

/** Removes a GM row (account purge, once the account has no live campaigns), taking its count out of the app row. */
export async function dropGmCounter(ctx: MutationCtx, ownerId: Id<"users">): Promise<boolean> {
  const row = await gmRow(ctx, ownerId);
  if (row === null) return false;
  const app = await appCounterRow(ctx);
  if (app !== null && row.appEpoch === app.epoch) await moveApp(ctx, app, -row.live);
  await ctx.db.delete("campaignCounters", row._id);
  return true;
}
