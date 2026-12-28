import { defineTable } from "convex/server";
import { v } from "convex/values";

import { characterExtraValidator } from "../lib/validators/characterExtras";
import { awayValidator, storedCharacterStatusValidator, storedSheetValidator } from "../lib/validators/characters";

export const characterTables = {
  /**
   * Player characters. `sheet` is a versioned blob `{ schemaVersion, ...sheet }`
   * (`characterSheetSchema` in src/lib/validation/characters.ts), typed by `storedSheetValidator` (narrowed from
   * `v.any()` on 2026-12-28, dcm-bxp.28, after `migrations/characters:auditSheets` logged no failing row on any
   * deployment). Read it only through `readSheet` in convex/lib/characterSheet.ts: the zod schema is stricter than
   * the validator (ids, limits), and a sheet that fails it reads as corrupt. The owner (a player, or the GM for an
   * unassigned character) and the GM can edit; everyone in the campaign can read every sheet (user decision
   * 2026-10-17).
   */
  characters: defineTable({
    campaignId: v.id("campaigns"),
    ownerId: v.id("users"),
    createdBy: v.id("users"),
    /** `away` (D5, Castle High less-lethal, HF 127) comes with `away`; only death moves set it. */
    status: storedCharacterStatusValidator,
    away: v.optional(awayValidator),
    /**
     * LL1 decision 5: set when the GM returns an away character to play with
     * every Hit Point still marked, so it is not asked for a death move again;
     * `saveSheet` clears it once a Hit Point is cleared, and marking the last
     * one again brings the prompt back. Absent on every older row.
     */
    deathMoveSpent: v.optional(v.literal(true)),
    /**
     * HD4 (combat-hud answer 15b, widened; older rows have none): a player's chosen death move waiting for the GM's
     * confirm. Nothing is rolled or applied until `deathMoves.confirm`; `deathMoves.decline` sends it back. `entryId` is
     * the feed row that announced it: once that row is undone (the player takes it back), the request no longer counts.
     */
    deathRequest: v.optional(
      v.object({
        move: v.union(v.literal("blazeOfGlory"), v.literal("avoidDeath"), v.literal("riskItAll")),
        action: v.optional(v.string()),
        awayReason: v.optional(v.union(v.literal("infirmary"), v.literal("sentHome"))),
        requestedBy: v.id("users"),
        entryId: v.id("actionLog"),
        at: v.number(),
      }),
    ),
    /**
     * F7-H4 / F8-I1 (dcm-bxp.99.27): set while the character's player hides their hand from the other players on the
     * Combat Map (unset = shared while the GM's switch is on). `combatCards.setHandHidden` writes it;
     * `migrations/handSharing:moveHidden` moved it here from the `frameTrackers` `handPrivacy` blob.
     */
    handHidden: v.optional(v.literal(true)),
    sheet: storedSheetValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_campaign", ["campaignId"])
    // J7 (dcm-bxp.141): a user's characters in one campaign (Notes' current journal), however many they own elsewhere;
    // its ownerId prefix serves the per-user reads (replaces by_owner, which schema-guard forbids as a prefix).
    .index("by_owner_campaign", ["ownerId", "campaignId"]),

  /**
   * A character's extras (beastform, companion, Motherboard wallet, Beast
   * Feast ingredients, Castle High skyshard): at most one row per character
   * and extra, `data` typed by `extra`. Read and written only through
   * convex/characterExtras.ts, whose access is the character's
   * (`permissionFor`). Before H14 they lived in `frameTrackers` under
   * `character:<id>:<extra>` keys; `migrations/characterExtras:moveFromTrackers`
   * moves them here. `characters.remove` deletes a character's rows through
   * `by_character_extra`; `by_campaign` serves the campaign purge (CD18).
   */
  characterExtras: defineTable(characterExtraValidator)
    .index("by_character_extra", ["characterId", "extra"])
    .index("by_campaign", ["campaignId"]),
};
