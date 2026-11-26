import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** The most level-up drafts one character can have: one per user who edits it (owner, GM, edit grants). */
export const LEVEL_UP_DRAFTS_MAX = 64;

/**
 * Deletes every user's level-up draft for `characterId` (dcm-gv3k): called when a level-up is applied and when the
 * character is deleted, so no player's or GM's stale picks outlive the level they were for.
 */
export async function clearLevelUpDrafts(ctx: MutationCtx, characterId: Id<"characters">): Promise<void> {
  const rows = await ctx.db
    .query("userDrafts")
    .withIndex("by_kind_character", (q) => q.eq("kind", "levelUp").eq("characterId", characterId))
    .take(LEVEL_UP_DRAFTS_MAX);
  for (const row of rows) await ctx.db.delete("userDrafts", row._id);
}
