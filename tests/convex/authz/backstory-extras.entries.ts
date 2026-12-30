import { api } from "../../../convex/_generated/api";
import type { Area, Outcome, Role, World } from "./harness";

/**
 * Authz matrix: the backstory assistant's extras (plan backstory-assistant BS2). The summary is the conversation's
 * player's alone (as in backstory.entries.ts, BACKSTORY_NOT_FOUND for everyone else); the flags are the GM's and the
 * co-GMs', never the player's they are about; the daily limit is the app owner's. `request` runs without a key:
 * BACKSTORY_UNAVAILABLE is past the checks.
 */

const notFound = "BACKSTORY_NOT_FOUND" as Outcome;
const PLAYER_ONLY: Partial<Record<Role, Outcome>> = { otherPlayer: notFound, grantee: notFound, gm: notFound, coGm: notFound };
const GMS_ONLY: Partial<Record<Role, Outcome>> = { otherPlayer: "FORBIDDEN", grantee: "FORBIDDEN" };

async function flaggedConversation(w: World) {
  const userId = w.users.player;
  const { campaignId } = w;
  const ids = await w.t.run(async (ctx) => {
    const conversationId = await ctx.db.insert("backstoryConversations", { campaignId, userId, title: "A sailor", sharedWithGm: false, messageCount: 1, lastAt: 1, createdAt: 1 });
    await ctx.db.insert("backstoryMessages", { conversationId, campaignId, userId, role: "player", status: "done", text: "A sailor.", createdAt: 1, updatedAt: 1 });
    const flagId = await ctx.db.insert("backstoryFlags", { campaignId, conversationId, userId, text: "Knows the harbour.", createdAt: 1 });
    return { conversationId, flagId };
  });
  w.use("backstoryConversations", ids.conversationId);
  w.use("backstoryFlags", ids.flagId);
}

const area: Area = {
  area: "backstory-extras",
  setup: flaggedConversation,
  entries: [
    { fn: api.backstorySummary.request, access: "view", okCodes: ["BACKSTORY_UNAVAILABLE"], expect: PLAYER_ONLY },
    { fn: api.backstorySummary.status, access: "view", expect: PLAYER_ONLY },
    { fn: api.backstoryFlags.list, access: "gm", expect: GMS_ONLY },
    { fn: api.backstoryFlags.count, access: "gm", expect: GMS_ONLY },
    { fn: api.backstoryFlags.dismiss, access: "gm", expect: GMS_ONLY },
    { fn: api.adminBackstory.settings, access: "appOwner" },
    { fn: api.adminBackstory.setDailyLimit, access: "appOwner", args: () => ({ dailyMessages: 25 }) },
  ],
};
export default area;
