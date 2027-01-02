import { api } from "../../../convex/_generated/api";
import type { Area, Outcome, Role, World } from "./harness";

/**
 * Authz matrix: the backstory assistant (convex/backstory.ts), plan backstory-assistant BS1.
 *
 * Every function is a campaign wrapper with `need: "view"`. Every world gets one PRIVATE conversation of playerA with a
 * reply, so the per-conversation rows show the strict case: only playerA; the GM, co-GMs, other players and the app
 * owner's read-only view get BACKSTORY_NOT_FOUND. A conversation shared with the GM is covered in
 * tests/convex/backstory-chat.test.ts. `start` and `ask` run without a key: BACKSTORY_UNAVAILABLE is past the checks.
 */

const notFound = "BACKSTORY_NOT_FOUND" as Outcome;
const MEMBERS: Partial<Record<Role, Outcome>> = { otherPlayer: "ok", grantee: "ok" };
const PLAYER_ONLY: Partial<Record<Role, Outcome>> = { otherPlayer: notFound, grantee: notFound, gm: notFound };

async function privateConversation(w: World) {
  const userId = w.users.player;
  const { campaignId } = w;
  const ids = await w.t.run(async (ctx) => {
    const conversationId = await ctx.db.insert("backstoryConversations", { campaignId, userId, title: "A sailor", sharedWithGm: false, messageCount: 2, lastAt: 1, createdAt: 1 });
    const base = { conversationId, campaignId, userId, status: "done" as const, createdAt: 1, updatedAt: 1 };
    await ctx.db.insert("backstoryMessages", { ...base, role: "player", text: "A sailor." });
    const answerId = await ctx.db.insert("backstoryMessages", { ...base, role: "assistant", text: "Who taught them?" });
    return { conversationId, answerId };
  });
  w.use("backstoryConversations", ids.conversationId);
  w.use("backstoryMessages", ids.answerId);
}

const area: Area = {
  area: "backstory",
  setup: privateConversation,
  entries: [
    { fn: api.backstory.available, access: "view", expect: MEMBERS },
    { fn: api.backstory.access, access: "view", args: () => ({ day: "2026-12-15" }), expect: MEMBERS },
    { fn: api.backstory.appDailyLimit, access: "gm", expect: { grantee: "FORBIDDEN", otherPlayer: "FORBIDDEN" } },
    { fn: api.backstory.listConversations, access: "view", expect: MEMBERS },
    { fn: api.backstory.getConversation, access: "view", expect: PLAYER_ONLY },
    { fn: api.backstory.listMessages, access: "view", expect: PLAYER_ONLY },
    { fn: api.backstory.start, access: "view", args: () => ({ message: "A sailor." }), okCodes: ["BACKSTORY_UNAVAILABLE"], expect: MEMBERS },
    { fn: api.backstory.ask, access: "view", args: () => ({ message: "A sailor." }), okCodes: ["BACKSTORY_UNAVAILABLE"], expect: PLAYER_ONLY },
    { fn: api.backstory.stop, access: "view", expect: PLAYER_ONLY },
    { fn: api.backstory.setSharedWithGm, access: "view", expect: PLAYER_ONLY },
    { fn: api.backstory.rename, access: "view", args: () => ({ title: "A smuggler" }), expect: PLAYER_ONLY },
    { fn: api.backstory.removeConversation, access: "view", expect: PLAYER_ONLY },
  ],
};
export default area;
