import { defineTable } from "convex/server";

import { actionLogFields, actionLogSnapshotFields } from "../lib/validators/actionLog";

export const actionLogTables = {
  /**
   * The action log (D5): the roll feed every member reads and the undo
   * journal. A table of its own, not `history` (GM-only audit of Fear,
   * countdowns and time): the feed needs per-row visibility and sheet
   * snapshots. Written only through `logAction` (convex/lib/actionLog.ts),
   * undone through `undoEntry`. Campaign-scoped: purged with its campaign.
   *
   * - `by_campaign_at`: the GM's feed, newest first; the purge.
   * - `by_campaign_visibility_at`: the players' feed (`visibility: "public"` only).
   * - `by_character_at`: a character's feed; undo's "latest row" check.
   * - `by_campaign_group`: the rows of one action, undone together.
   * - `by_undoable_at`: the undoable rows by age, for the daily snapshot strip
   *   (`cleanup.stripActionLogSnapshots`, dcm-c26 / dcm-bxp.63).
   */
  actionLog: defineTable(actionLogFields)
    .index("by_campaign_at", ["campaignId", "at"])
    .index("by_campaign_visibility_at", ["campaignId", "visibility", "at"])
    .index("by_character_at", ["characterId", "at"])
    .index("by_campaign_group", ["campaignId", "groupId"])
    .index("by_undoable_at", ["undoable", "at"]),
  /**
   * The `before` sheet snapshots of actionLog rows (dcm-bxp.31 part 3, review L8): one per row that restores a sheet on
   * undo (`actionLog.hasBefore`), written by `logAction` / `writeBefore` and read only through `readBefore`
   * (convex/lib/actionLog.ts), so listing the log never loads them. Campaign-scoped: purged with its campaign; deleted
   * with the row's other undo data by the 30-day snapshot strip (`cleanup.stripActionLogSnapshots`).
   *
   * - `by_action`: a row's snapshot (undo, the strip, the migration).
   * - `by_campaign`: the purge.
   */
  actionLogSnapshots: defineTable(actionLogSnapshotFields).index("by_action", ["actionLogId"]).index("by_campaign", ["campaignId"]),
};
