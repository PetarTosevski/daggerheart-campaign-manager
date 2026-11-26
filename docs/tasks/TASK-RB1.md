# TASK-RB1: Live-campaign counters

Status: Review. Bead dcm-8hs6. Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB1. User decision 2026-11-14: build
live-campaign counters (per GM and app-wide, counter table, backfill, kept in step wherever a campaign goes live or stops
being live); the cap checks read the counters.

## Problem

`assertCampaignCaps` (config AD5a) counted live campaigns by reading up to `caps.campaignsPerGm` + `caps.campaignsApp`
campaign documents on every create, restore and unarchive. An owner raising `campaignsApp` to thousands made each of
those mutations read thousands of documents.

## Design

A campaign is **live** while `deletedAt` and `archivedAt` are both unset (what the caps count).

- **Table** `campaignCounters` (`convex/tables/campaigns.ts`), a union on `scope`:
  - `gm`: `ownerId`, `live` (this GM's live campaigns), `appEpoch?` (the app row epoch it is counted into).
  - `app`: `live`, `epoch`, `complete`. `live` is the sum of the GM rows whose `appEpoch` equals `epoch`.
  - Index `by_scope_owner`.
- **One writer**: `convex/lib/campaignCounters.ts`. `syncLiveCounters(ctx, before, after)` runs after every write that
  inserts a campaign or changes its `deletedAt`, `archivedAt` or `ownerId`, and steps the old owner's row -1 and/or the
  new owner's +1 as liveness or owner changed. Callers:
  - `campaigns.create` (+1), `campaigns.remove` (-1 unless archived), `campaigns.restore` (+1 unless archived),
    `campaigns.purge` (no-op: only a deleted campaign can be purged; called so every `deletedAt` write goes through it);
  - `campaignSettings.archive` (-1), `campaignSettings.unarchive` (+1);
  - `accountPurge` phase `live`: delete (-1 unless archived) and hand-over to a co-GM (moves 1 from the old to the new
    creator's row when live); phase `rows` deletes the account's GM row (`dropGmCounter`, taking any remainder off the app
    row);
  - `e2e.pruneCampaigns` (-1 per pruned campaign; local e2e backend only).
  - Not touched: `cleanup.purgeCampaign` hard-deletes only campaigns that are already deleted, so never live.
- **Never negative**: a GM step that would go below 0 logs an error and recounts that GM from the index
  (`by_owner_deletedAt_archivedAt`, bounded by the per-GM cap). The app row can't be recounted cheaply: a step below 0
  logs an error and starts a new epoch (`live` 0, `complete` false), so every GM row drops out of it and the caps fall back
  to the index until the backfill is run again with `reset: true`.
- **Lazy GM rows**: a GM's first change creates its row from an exact index count taken after the write, so the GM row
  is right from then on whether or not the backfill has run. A GM row created or touched while an app row exists is
  counted into it at once.

## Before the backfill (safe fallback)

`liveCounts` returns null for a counter that is not backfilled, and `assertCampaignCaps` then counts the index exactly as
before (one indexed `take(cap)`):

- per GM: no GM row → count `by_owner_deletedAt_archivedAt`;
- app-wide: no app row, or an app row with `complete: false` → count `by_deletedAt_archivedAt`.

So deploying the code before running the backfill changes nothing about which creates are refused. After the backfill,
the caps read only the two counter rows (a GM with no row has no live campaigns; its fallback reads an empty range).

## Backfill: `convex/migrations/campaignCounters.ts`

A `migrations.runner` series, batched and idempotent (`reset: true` is safe):

1. `recountGms` (table `users`): sets each user's GM row to the exact index count and counts it into the app row (the
   first step creates the app row, `epoch` = now, not complete). Users with no live campaigns and no row get none. Each
   user is one transaction, so a create, delete, archive … running alongside is counted exactly once: either the GM row
   existed and was counted in when it changed, or the recount sees the result.
2. `markComplete` (table `campaignCounters`): sets `complete` on the app row; from then on the app cap reads it.

### Prod step (once per deployment, after the deploy that adds the table)

```sh
npx convex run migrations/run:run '{fn: "migrations/campaignCounters:recountGms", dryRun: true}' --prod
npx convex run migrations/campaignCounters:backfill --prod
npx convex run --component migrations lib:getStatus --prod   # both steps done
```

Rerun with `'{reset: true}'` after any "rerun migrations/campaignCounters" error in the logs (the app count started a new
epoch). If that happens while a backfill is running, run it once more with `reset: true` after it finishes.

## OCC

Every GM's row is read and written by that GM's create, delete, restore, archive and unarchive, and the app row by every
one of them across the app, so those mutations conflict with each other and Convex retries them. That is the point for
the caps (two concurrent creates past a cap can't both pass) and is acceptable at this app's rate of campaign creation;
nothing else (opening, playing) touches the counters. If creation ever becomes hot, the app row can be sharded.

## Tests

`tests/convex/campaign-counters.test.ts`: lazy GM rows and the index fallback before the backfill; the backfill (live,
archived, deleted, purge-requested, archived + deleted; idempotent; corrects drift; GM rows written before it are
counted once); after the backfill: create, archive (twice), unarchive, delete, restore (twice), delete of an archived
campaign, restore into the archived state then unarchive, purge requests (and INVALID on a live one), the account purge
(hand-over to a co-GM, delete, archived), the e2e prune; the caps read only the counter rows; GM recount below 0; app
new epoch below 0 with index fallback and repair by `reset`. `tests/convex/campaign-caps.test.ts` unchanged and green.

## Left open

- `tests/convex/schema-guard.test.ts` needs `campaignCounters` in its `BOUNDED` list (one row per user plus one); that
  file is outside RB1's `owns`.
- `adminOverview` still counts live campaigns from the index for its dashboard; it could read the app counter once
  `complete`.
