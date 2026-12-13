import { v } from "convex/values";

import { campaignQuery } from "./lib/functions";
import { homebrewRowsOf } from "./lib/homebrew";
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
