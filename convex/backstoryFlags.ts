import { v, type Infer } from "convex/values";

import { appError } from "../src/lib/errors/app-error";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { featureOn, requireFeature } from "./lib/features";
import { gmMutation, gmQuery } from "./lib/functions";

/**
 * The backstory assistant's flags for the GM (plan backstory-assistant, BS2): points where a player's story touches the
 * GM's private notes. A flag may quote a secret, so everything here is for the GM and co-GMs (`gm*` wrappers; the app
 * owner's read-only view reads them as the GM does). A flag never opens a private conversation: it only names it, and
 * `sharedWithGm` says whether its player lets the GM read it now.
 */

/** Open flags `list` returns. */
export const LISTED = 50;
/** `count` stops here: show it as "100+". */
export const COUNT_MAX = 100;

const flagView = v.object({
  _id: v.id("backstoryFlags"),
  /** The player the flag is about, and their display name. */
  userId: v.id("users"),
  playerName: v.string(),
  conversationId: v.id("backstoryConversations"),
  /** The conversation still exists and its player shares it with the GM: only then does it open. */
  sharedWithGm: v.boolean(),
  text: v.string(),
  createdAt: v.number(),
});
export type BackstoryFlagView = Infer<typeof flagView>;

/** The campaign's open flags, newest first. */
function openFlags(ctx: QueryCtx, campaignId: Id<"campaigns">, limit: number): Promise<Doc<"backstoryFlags">[]> {
  return ctx.db
    .query("backstoryFlags")
    .withIndex("by_campaign_dismissed", (q) => q.eq("campaignId", campaignId).eq("dismissedAt", undefined))
    .order("desc")
    .take(limit);
}

/** The open flags, newest first, at most LISTED. Dismissing one brings up the next. */
export const list = gmQuery({
  args: {},
  returns: v.array(flagView),
  handler: async (ctx) => {
    await requireFeature(ctx, ctx.user, "backstory");
    const flags = await openFlags(ctx, ctx.campaign._id, LISTED);
    return Promise.all(
      flags.map(async ({ _id, userId, conversationId, text, createdAt }): Promise<BackstoryFlagView> => {
        const [player, conversation] = await Promise.all([ctx.db.get("users", userId), ctx.db.get("backstoryConversations", conversationId)]);
        const playerName = player?.name?.trim() || player?.email?.split("@")[0] || "Player";
        return { _id, userId, playerName, conversationId, sharedWithGm: conversation?.sharedWithGm ?? false, text, createdAt };
      }),
    );
  },
});

/** How many flags are open, up to COUNT_MAX, for a badge. 0 while the feature is off for the caller. */
export const count = gmQuery({
  args: {},
  returns: v.number(),
  handler: async (ctx) => ((await featureOn(ctx, ctx.user, "backstory")) ? (await openFlags(ctx, ctx.campaign._id, COUNT_MAX)).length : 0),
});

/** Takes a flag off the list for every GM of the campaign. One already dismissed stays as it is. */
export const dismiss = gmMutation({
  args: { flagId: v.id("backstoryFlags") },
  returns: v.null(),
  handler: async (ctx, { flagId }) => {
    await requireFeature(ctx, ctx.user, "backstory");
    const flag = await ctx.db.get("backstoryFlags", flagId);
    if (flag === null || flag.campaignId !== ctx.campaign._id) throw appError("NOT_FOUND");
    if (flag.dismissedAt === undefined) await ctx.db.patch("backstoryFlags", flag._id, { dismissedAt: Date.now() });
    return null;
  },
});
