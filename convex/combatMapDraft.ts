import { v } from "convex/values";

import { internal } from "./_generated/api";
import { deleteDraftRows, findMapAndDraft, loadMapAndDraft, publishDraft } from "./lib/combatMapDraft";
import { gmMutation, gmQuery } from "./lib/functions";

/**
 * Draft, then publish (plan map-editor, tracer ME5; docs/tasks/TASK-ME5.md). The GM's first edit of a map creates its
 * draft (convex/lib/combatMapDraft.ts); every edit then writes to it while players, and the play view, keep reading the
 * published map.
 *
 * - `status` (GM): whether the map has a draft, for the editor's draft bar.
 * - `publish` (GM): copies the draft over its map in one mutation (tokens, fog and explored areas stay; tokens outside
 *   a smaller map move onto its edge) and deletes the draft.
 * - `discard` (GM): deletes the draft.
 * Both take the published map's id or the draft's. Without a draft they do nothing (a second click is harmless). A draft
 * whose map was deleted meanwhile is COMBAT_MAP_NOT_FOUND. The GM reads the draft with `combatMaps.get`,
 * `combatMapWalls.list` and `combatMapStyle.spriteSources` given `draft: true`.
 */

/**
 * GM: the map's draft, or null (no draft, or the map is gone): its id, when the GM's first edit created it and (MF3)
 * when Generate last wrote a layout into it (`generatedAt`, absent: never). The editor's undo history ends when the
 * draft ends or a layout is generated into it.
 */
export const status = gmQuery({
  args: { mapId: v.string() },
  returns: v.union(
    v.null(),
    v.object({ draftId: v.id("combatMaps"), mapId: v.id("combatMaps"), since: v.number(), generatedAt: v.optional(v.number()) }),
  ),
  handler: async (ctx, { mapId }) => {
    const found = await findMapAndDraft(ctx, ctx.campaign._id, mapId);
    if (found?.draft == null) return null;
    const { draft, map } = found;
    return { draftId: draft._id, mapId: map._id, since: draft._creationTime, ...(draft.generatedAt === undefined ? {} : { generatedAt: draft.generatedAt }) };
  },
});

/** GM: publishes the map's draft (see the module comment). Returns whether there was a draft to publish. */
export const publish = gmMutation({
  args: { mapId: v.string() },
  returns: v.object({ published: v.boolean() }),
  handler: async (ctx, { mapId }) => {
    const { map, draft } = await loadMapAndDraft(ctx, ctx.campaign._id, mapId);
    if (draft === null) return { published: false };
    if (await publishDraft(ctx, map, draft)) {
      await ctx.scheduler.runAfter(0, internal.combatMaps.deleteChildren, { mapId: draft._id });
    }
    return { published: true };
  },
});

/** GM: throws the map's draft away. Returns whether there was a draft to discard. */
export const discard = gmMutation({
  args: { mapId: v.string() },
  returns: v.object({ discarded: v.boolean() }),
  handler: async (ctx, { mapId }) => {
    const { draft } = await loadMapAndDraft(ctx, ctx.campaign._id, mapId);
    if (draft === null) return { discarded: false };
    if (await deleteDraftRows(ctx, draft)) {
      await ctx.scheduler.runAfter(0, internal.combatMaps.deleteChildren, { mapId: draft._id });
    }
    return { discarded: true };
  },
});
