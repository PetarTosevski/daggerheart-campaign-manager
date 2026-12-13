import { v } from "convex/values";

import { HOMEBREW_LIMITS } from "../src/lib/homebrew/limits";
import { featureOn } from "./lib/features";
import { campaignQuery, gmQuery } from "./lib/functions";
import { homebrewCountsOf, homebrewRowsOf } from "./lib/homebrew";
import { homebrewArmorValidator, homebrewCardFields, homebrewFeatureFields, homebrewLootValidator, homebrewWeaponValidator } from "./lib/validators/homebrew";

/**
 * A campaign's homebrew as every member's client reads it (plan homebrew HB3): the HomebrewProvider
 * (src/components/homebrew/provider.tsx) builds the overlay from it, so sheets show the campaign's version of a card,
 * feature or item. Cards, features and items only: adversaries are the GM's and never reach a player (plan risk "Leaks").
 * Empty while the campaign has none or the `homebrew` switch is off for its GM (`homebrewRowsOf`). The client subscribes
 * only when `campaigns.get` says `hasHomebrew`.
 */

/** What a row carries to the client: no id, campaign or times (the overlay keys rows by their homebrew ids). */
const HIDDEN = ["campaignId", "createdAt", "updatedAt"] as const;

const cardRowValidator = v.object(homebrewCardFields).omit(...HIDDEN);
const featureRowValidator = v.object(homebrewFeatureFields).omit(...HIDDEN);
const itemRowValidator = v.union(homebrewWeaponValidator.omit(...HIDDEN), homebrewArmorValidator.omit(...HIDDEN), homebrewLootValidator.omit(...HIDDEN));

const LEFT_OUT = new Set(["_id", "_creationTime", ...HIDDEN]);

/** The row without its id, campaign and times (the loader hands over the table documents). */
function rowOf<T extends object>(doc: T): T {
  return Object.fromEntries(Object.entries(doc).filter(([k]) => !LEFT_OUT.has(k))) as T;
}

export const content = campaignQuery({
  need: "view",
  args: {},
  returns: v.object({ cards: v.array(cardRowValidator), features: v.array(featureRowValidator), items: v.array(itemRowValidator) }),
  handler: async (ctx) => {
    const rows = await homebrewRowsOf(ctx, ctx.campaign);
    return { cards: rows.cards.map(rowOf), features: rows.features.map(rowOf), items: rows.items.map(rowOf) };
  },
});

/** The kinds of entry the Homebrew page lists, in its order (plan homebrew HB6). */
const libraryTypeValidator = v.union(v.literal("card"), v.literal("feature"), v.literal("item"), v.literal("adversary"));

const libraryEntryValidator = v.object({
  type: libraryTypeValidator,
  /** The row's document id (in its type's table). */
  entryId: v.string(),
  key: v.string(),
  name: v.string(),
  /** What kind of card, feature or item ("Level 3 Arcana spell", "Ancestry feature", "Weapon"). */
  detail: v.string(),
  mode: v.union(v.literal("replace"), v.literal("beside")),
  basedOn: v.optional(v.string()),
  archived: v.boolean(),
  version: v.number(),
  updatedAt: v.number(),
});

const capitalize = (s: string) => (s === "" ? s : s[0]!.toUpperCase() + s.slice(1));

/**
 * The Homebrew page's library (plan homebrew HB6): every homebrew entry of the campaign by type (cards, features,
 * items, adversaries), archived included, for the GM and every co-GM. Only the tables whose count is above 0 are read,
 * each by index and at most the row cap. `enabled` is false (and nothing is read) while the `homebrew` switch is off
 * for the campaign's GM.
 */
export const library = gmQuery({
  args: {},
  returns: v.object({ enabled: v.boolean(), entries: v.array(libraryEntryValidator) }),
  handler: async (ctx) => {
    const campaign = ctx.campaign;
    if (!(await featureOn(ctx, await ctx.db.get("users", campaign.ownerId), "homebrew"))) return { enabled: false, entries: [] };
    const counts = homebrewCountsOf(campaign);
    const max = HOMEBREW_LIMITS.rowsPerTable;
    const c = campaign._id;
    const [cards, features, items, adversaries] = await Promise.all([
      counts.cards > 0 ? ctx.db.query("homebrewCards").withIndex("by_campaign_key", (q) => q.eq("campaignId", c)).take(max) : [],
      counts.features > 0 ? ctx.db.query("homebrewFeatures").withIndex("by_campaign_key", (q) => q.eq("campaignId", c)).take(max) : [],
      counts.items > 0 ? ctx.db.query("homebrewItems").withIndex("by_campaign_key", (q) => q.eq("campaignId", c)).take(max) : [],
      counts.adversaries > 0 ? ctx.db.query("customAdversaries").withIndex("by_campaign_key", (q) => q.eq("campaignId", c).gte("key", "")).take(max) : [],
    ]);
    const base = (row: { _id: string; key: string; name: string; mode: "replace" | "beside"; basedOn?: string; archivedAt?: number; version: number; updatedAt: number }) => ({
      entryId: row._id,
      key: row.key,
      name: row.name,
      mode: row.mode,
      ...(row.basedOn !== undefined ? { basedOn: row.basedOn } : {}),
      archived: row.archivedAt !== undefined,
      version: row.version,
      updatedAt: row.updatedAt,
    });
    return {
      enabled: true,
      entries: [
        ...cards.map((r) => ({ type: "card" as const, ...base(r), detail: `Level ${r.level} ${capitalize(r.domain)} ${r.type}` })),
        ...features.map((r) => ({ type: "feature" as const, ...base(r), detail: `${capitalize(r.source)} feature` })),
        ...items.map((r) => ({ type: "item" as const, ...base(r), detail: r.kind === "loot" ? capitalize(r.lootKind) : capitalize(r.kind) })),
        ...adversaries.flatMap((r) =>
          r.key === undefined || r.mode === undefined
            ? []
            : [{ type: "adversary" as const, ...base({ ...r, key: r.key, mode: r.mode, version: r.version ?? 1 }), detail: `Tier ${r.tier} ${capitalize(r.type)}` }],
        ),
      ],
    };
  },
});
