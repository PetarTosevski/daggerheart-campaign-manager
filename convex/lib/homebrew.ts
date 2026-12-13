import type { WithoutSystemFields } from "convex/server";

import { appError } from "../../src/lib/errors/app-error";
import { homebrewMessages } from "../../src/lib/errors/homebrew";
import { isHomebrewKey } from "../../src/lib/homebrew/ids";
import { HOMEBREW_LIMITS, utf8Bytes } from "../../src/lib/homebrew/limits";
import { buildOverlay, NO_HOMEBREW, type HomebrewOverlay } from "../../src/lib/homebrew/overlay";
import { HOMEBREW_SCHEMA_VERSION, type HomebrewAdversaryRow, type HomebrewContent } from "../../src/lib/homebrew/types";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { featureOn } from "./features";
import type { HomebrewCounts, HomebrewTable } from "./validators/homebrew";

/**
 * Campaign homebrew, server side (plan homebrew HB1). Engine code gets a campaign's homebrew only through `contentOf`
 * (the overlay the resolver leaves in src/lib/homebrew/resolve read) and writes homebrew rows only through the helpers
 * below, which keep `campaigns.homebrewCounts`, the caps and "one live replacing row per original" true.
 *
 * ```ts
 * const overlay = await contentOf(ctx, ctx.campaign);
 * const card = resolveCard(overlay, cardId);          // the campaign's version, or the SRD card
 * const effect = resolveCardEffect(overlay, cardId);
 * ```
 *
 * The overlay is empty, at no homebrew read, when the campaign's counts are all 0 or the `homebrew` feature switch is
 * off for the campaign's GM (its creator). Players of an enabled campaign get its homebrew whatever their own switch
 * says: the switch is read for the GM, never for the caller.
 */

/** A campaign's homebrew counts, 0 for an unset field. */
export function homebrewCountsOf(campaign: Pick<Doc<"campaigns">, "homebrewCounts">): HomebrewCounts {
  return campaign.homebrewCounts ?? { cards: 0, features: 0, items: 0, adversaries: 0 };
}

/** Whether the campaign holds homebrew a player receives (cards, features or items; never adversaries). */
export function hasPlayerHomebrew(campaign: Pick<Doc<"campaigns">, "homebrewCounts">): boolean {
  const counts = homebrewCountsOf(campaign);
  return counts.cards + counts.features + counts.items > 0;
}

const COUNT_FIELD = {
  homebrewCards: "cards",
  homebrewFeatures: "features",
  homebrewItems: "items",
  customAdversaries: "adversaries",
} as const satisfies Record<HomebrewTable, keyof HomebrewCounts>;

// ---------------------------------------------------------------- reading

/** The campaign's homebrew adversaries: its `customAdversaries` rows with a key and a mode, as overlay rows. */
function adversaryRows(docs: readonly Doc<"customAdversaries">[]): HomebrewAdversaryRow[] {
  return docs.flatMap((d) => {
    if (d.key === undefined || d.mode === undefined) return [];
    const { key, mode, schemaVersion, version, ...rest } = d;
    return [{ ...rest, key, mode, schemaVersion: schemaVersion ?? HOMEBREW_SCHEMA_VERSION, version: version ?? 1 }];
  });
}

/** Reads the campaign's homebrew rows: only the tables whose count is above 0, each by index, at most the row cap. */
async function readContent(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<HomebrewContent> {
  const counts = homebrewCountsOf(campaign);
  const max = HOMEBREW_LIMITS.rowsPerTable;
  const c = campaign._id;
  const [cards, features, items, adversaries] = await Promise.all([
    counts.cards > 0 ? ctx.db.query("homebrewCards").withIndex("by_campaign_key", (q) => q.eq("campaignId", c)).take(max) : [],
    counts.features > 0 ? ctx.db.query("homebrewFeatures").withIndex("by_campaign_key", (q) => q.eq("campaignId", c)).take(max) : [],
    counts.items > 0 ? ctx.db.query("homebrewItems").withIndex("by_campaign_key", (q) => q.eq("campaignId", c)).take(max) : [],
    // Keys are strings; today's custom blocks have none (undefined sorts first), so `gte("")` skips them.
    counts.adversaries > 0
      ? ctx.db.query("customAdversaries").withIndex("by_campaign_key", (q) => q.eq("campaignId", c).gte("key", "")).take(max)
      : [],
  ]);
  return { cards, features, items, adversaries: adversaryRows(adversaries) };
}

/** Whether the `homebrew` switch is on for the campaign's GM (its creator). */
async function enabledFor(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<boolean> {
  const gm = await ctx.db.get("users", campaign.ownerId);
  return featureOn(ctx, gm, "homebrew");
}

const EMPTY_CONTENT: HomebrewContent = Object.freeze({ cards: [], features: [], items: [], adversaries: [] });

/**
 * Per-call memo: keyed on the call's `ctx.db` object (never on module state, which Convex shares between calls), then
 * on the campaign. A mutation that writes homebrew and then reads it again in the same call sees the first read.
 */
const memo = new WeakMap<object, Map<Id<"campaigns">, Promise<{ content: HomebrewContent; overlay: HomebrewOverlay }>>>();

function load(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<{ content: HomebrewContent; overlay: HomebrewOverlay }> {
  let byCampaign = memo.get(ctx.db);
  if (byCampaign === undefined) {
    byCampaign = new Map();
    memo.set(ctx.db, byCampaign);
  }
  let loaded = byCampaign.get(campaign._id);
  if (loaded === undefined) {
    loaded = (async () => {
      const counts = homebrewCountsOf(campaign);
      if (counts.cards + counts.features + counts.items + counts.adversaries === 0 || !(await enabledFor(ctx, campaign))) {
        return { content: EMPTY_CONTENT, overlay: NO_HOMEBREW };
      }
      const content = await readContent(ctx, campaign);
      return { content, overlay: buildOverlay(content) };
    })();
    byCampaign.set(campaign._id, loaded);
  }
  return loaded;
}

/** The campaign's homebrew overlay for the resolver (src/lib/homebrew/resolve). Read once per call. */
export async function contentOf(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<HomebrewOverlay> {
  return (await load(ctx, campaign)).overlay;
}

/** The campaign's homebrew rows (adversaries included: strip them before a player gets them). Read once per call. */
export async function homebrewRowsOf(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<HomebrewContent> {
  return (await load(ctx, campaign)).content;
}

// ---------------------------------------------------------------- writing

type HomebrewDoc = Doc<"homebrewCards"> | Doc<"homebrewFeatures"> | Doc<"homebrewItems"> | Doc<"customAdversaries">;

/** The campaign's rows of `table` copied from `basedOn` (a handful: one live replacing row plus beside copies). */
async function rowsBasedOn(ctx: QueryCtx, table: HomebrewTable, campaignId: Id<"campaigns">, basedOn: string): Promise<HomebrewDoc[]> {
  const max = HOMEBREW_LIMITS.rowsPerTable;
  switch (table) {
    case "homebrewCards":
      return ctx.db.query("homebrewCards").withIndex("by_campaign_basedOn", (q) => q.eq("campaignId", campaignId).eq("basedOn", basedOn)).take(max);
    case "homebrewFeatures":
      return ctx.db.query("homebrewFeatures").withIndex("by_campaign_basedOn", (q) => q.eq("campaignId", campaignId).eq("basedOn", basedOn)).take(max);
    case "homebrewItems":
      return ctx.db.query("homebrewItems").withIndex("by_campaign_basedOn", (q) => q.eq("campaignId", campaignId).eq("basedOn", basedOn)).take(max);
    case "customAdversaries":
      return ctx.db.query("customAdversaries").withIndex("by_campaign_basedOn", (q) => q.eq("campaignId", campaignId).eq("basedOn", basedOn)).take(max);
  }
}

/** Every homebrew row of `table` in the campaign (at most the row cap). */
async function rowsOf(ctx: QueryCtx, table: HomebrewTable, campaignId: Id<"campaigns">): Promise<HomebrewDoc[]> {
  const max = HOMEBREW_LIMITS.rowsPerTable;
  switch (table) {
    case "homebrewCards":
      return ctx.db.query("homebrewCards").withIndex("by_campaign_key", (q) => q.eq("campaignId", campaignId)).take(max);
    case "homebrewFeatures":
      return ctx.db.query("homebrewFeatures").withIndex("by_campaign_key", (q) => q.eq("campaignId", campaignId)).take(max);
    case "homebrewItems":
      return ctx.db.query("homebrewItems").withIndex("by_campaign_key", (q) => q.eq("campaignId", campaignId)).take(max);
    case "customAdversaries":
      return ctx.db.query("customAdversaries").withIndex("by_campaign_key", (q) => q.eq("campaignId", campaignId).gte("key", "")).take(max);
  }
}

/** Whether `key` is already used in `table` of the campaign. */
async function keyTaken(ctx: QueryCtx, table: HomebrewTable, campaignId: Id<"campaigns">, key: string): Promise<boolean> {
  switch (table) {
    case "homebrewCards":
      return (await ctx.db.query("homebrewCards").withIndex("by_campaign_key", (q) => q.eq("campaignId", campaignId).eq("key", key)).first()) !== null;
    case "homebrewFeatures":
      return (await ctx.db.query("homebrewFeatures").withIndex("by_campaign_key", (q) => q.eq("campaignId", campaignId).eq("key", key)).first()) !== null;
    case "homebrewItems":
      return (await ctx.db.query("homebrewItems").withIndex("by_campaign_key", (q) => q.eq("campaignId", campaignId).eq("key", key)).first()) !== null;
    case "customAdversaries":
      return (await ctx.db.query("customAdversaries").withIndex("by_campaign_key", (q) => q.eq("campaignId", campaignId).eq("key", key)).first()) !== null;
  }
}

/**
 * Refuses (HOMEBREW_REPLACED) when another live (not archived) row of `table` already replaces `basedOn` in the
 * campaign. Every write that makes a row a live replacing one calls it: create, a switch to `replace`, a restore from
 * the archive. `exceptId` is the row being written.
 */
export async function assertOneLiveReplace(
  ctx: QueryCtx,
  table: HomebrewTable,
  campaignId: Id<"campaigns">,
  basedOn: string,
  exceptId?: HomebrewDoc["_id"],
): Promise<void> {
  const rows = await rowsBasedOn(ctx, table, campaignId, basedOn);
  if (rows.some((r) => r._id !== exceptId && r.mode === "replace" && r.archivedAt === undefined)) {
    throw appError("HOMEBREW_REPLACED", homebrewMessages.HOMEBREW_REPLACED);
  }
}

/** Refuses (HOMEBREW_CHANGED) a write based on a version that is not the row's current one. */
export function assertVersion(row: { version?: number }, basedOnVersion: number): void {
  if ((row.version ?? 1) !== basedOnVersion) throw appError("HOMEBREW_CHANGED", homebrewMessages.HOMEBREW_CHANGED);
}

/**
 * Refuses (HOMEBREW_LIMIT) effects text over the per-row cap, or that would bring `table`'s effects in the campaign
 * over the per-table cap. `exceptId` is the row being rewritten (its old text does not count).
 */
export async function assertEffectsRoom(
  ctx: QueryCtx,
  table: HomebrewTable,
  campaignId: Id<"campaigns">,
  effects: string | undefined,
  exceptId?: HomebrewDoc["_id"],
): Promise<void> {
  if (effects === undefined) return;
  const bytes = utf8Bytes(effects);
  if (bytes > HOMEBREW_LIMITS.effectsBytesPerRow) throw appError("HOMEBREW_LIMIT", homebrewMessages.HOMEBREW_LIMIT);
  const others = (await rowsOf(ctx, table, campaignId)).filter((r) => r._id !== exceptId);
  const total = others.reduce((sum, r) => sum + (r.effects === undefined ? 0 : utf8Bytes(r.effects)), bytes);
  if (total > HOMEBREW_LIMITS.effectsBytesPerTable) throw appError("HOMEBREW_LIMIT", homebrewMessages.HOMEBREW_LIMIT);
}

/** A new row of a homebrew table, as the caller builds it (campaign, key, mode, printed fields, version 1, times). */
type NewRow<T extends HomebrewTable> = WithoutSystemFields<Doc<T>>;

/**
 * Inserts one homebrew row of `campaign` and counts it on `campaigns.homebrewCounts`. Refuses an invalid or taken key
 * (HOMEBREW_KEY_TAKEN), a table at its row cap or effects over their caps (HOMEBREW_LIMIT), and a second live replacing
 * row of one original (HOMEBREW_REPLACED). The row must belong to `campaign` and carry a `mode`.
 */
export async function insertHomebrew<T extends HomebrewTable>(ctx: MutationCtx, campaignId: Id<"campaigns">, table: T, row: NewRow<T>): Promise<Id<T>> {
  const fields = row as unknown as NewRow<HomebrewTable>;
  if (fields.campaignId !== campaignId || fields.mode === undefined || fields.key === undefined) {
    throw new Error("insertHomebrew: the row must belong to the campaign and carry a key and a mode.");
  }
  if (!isHomebrewKey(fields.key) || (await keyTaken(ctx, table, campaignId, fields.key))) {
    throw appError("HOMEBREW_KEY_TAKEN", homebrewMessages.HOMEBREW_KEY_TAKEN);
  }
  const campaign = await ctx.db.get("campaigns", campaignId);
  if (campaign === null) throw new Error("insertHomebrew: no such campaign.");
  const counts = homebrewCountsOf(campaign);
  const field = COUNT_FIELD[table];
  if (counts[field] >= HOMEBREW_LIMITS.rowsPerTable) throw appError("HOMEBREW_LIMIT", homebrewMessages.HOMEBREW_LIMIT);
  await assertEffectsRoom(ctx, table, campaignId, fields.effects);
  if (fields.mode === "replace" && fields.archivedAt === undefined) {
    if (fields.basedOn === undefined) throw new Error("insertHomebrew: a replacing row needs basedOn.");
    await assertOneLiveReplace(ctx, table, campaignId, fields.basedOn);
  }
  const id = await ctx.db.insert(table, row);
  await ctx.db.patch("campaigns", campaignId, { homebrewCounts: { ...counts, [field]: counts[field] + 1 } });
  return id;
}

/**
 * Keeps one older version of an entry for Restore (`homebrewRevisions`) and drops the oldest beyond
 * HOMEBREW_LIMITS.revisionsPerEntry. `snapshot` is the row's printed fields and effects as JSON text.
 */
export async function saveRevision(
  ctx: MutationCtx,
  revision: { campaignId: Id<"campaigns">; table: HomebrewTable; entryId: HomebrewDoc["_id"]; version: number; snapshot: string; createdBy: Id<"users"> },
): Promise<void> {
  await ctx.db.insert("homebrewRevisions", { ...revision, schemaVersion: HOMEBREW_SCHEMA_VERSION, createdAt: Date.now() });
  const keep = HOMEBREW_LIMITS.revisionsPerEntry;
  const newestFirst = await ctx.db
    .query("homebrewRevisions")
    .withIndex("by_entry_version", (q) => q.eq("entryId", revision.entryId))
    .order("desc")
    .take(keep + 5);
  for (const old of newestFirst.slice(keep)) await ctx.db.delete("homebrewRevisions", old._id);
}
