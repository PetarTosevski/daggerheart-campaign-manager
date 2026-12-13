import { defineTable } from "convex/server";

import { homebrewCardFields, homebrewFeatureFields, homebrewItemValidator, homebrewRevisionFields } from "../lib/validators/homebrew";

/**
 * A campaign's homebrew (plan homebrew HB1, bead dcm-jh6d.73): copied or new domain cards, features and items. The
 * adversaries live in `customAdversaries` (convex/tables/encounters.ts, widened). At most HOMEBREW_LIMITS.rowsPerTable
 * rows per table and campaign, counted on `campaigns.homebrewCounts`; written only through convex/lib/homebrew.ts.
 * `by_campaign_key` lists a campaign's rows (overlay, purge) and keeps keys unique; `by_campaign_basedOn` finds the
 * rows copied from one original (one live replacing row per original).
 */
export const homebrewTables = {
  homebrewCards: defineTable(homebrewCardFields)
    .index("by_campaign_key", ["campaignId", "key"])
    .index("by_campaign_basedOn", ["campaignId", "basedOn"]),

  homebrewFeatures: defineTable(homebrewFeatureFields)
    .index("by_campaign_key", ["campaignId", "key"])
    .index("by_campaign_basedOn", ["campaignId", "basedOn"]),

  homebrewItems: defineTable(homebrewItemValidator)
    .index("by_campaign_key", ["campaignId", "key"])
    .index("by_campaign_basedOn", ["campaignId", "basedOn"]),

  /**
   * The last HOMEBREW_LIMITS.revisionsPerEntry versions of each entry, for Restore (outside the action log). `by_entry_version`
   * reads and trims one entry's history; `by_campaign` serves the purge.
   */
  homebrewRevisions: defineTable(homebrewRevisionFields)
    .index("by_entry_version", ["entryId", "version"])
    .index("by_campaign", ["campaignId"]),
};
