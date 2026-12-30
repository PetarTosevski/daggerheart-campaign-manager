import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { ACCOUNT_DELETE_WAIT_MS } from "../../convex/adminAccountActions";
import { buildWorld, WORLD_EMAILS } from "./authz/world";

// BS1: a deleted account takes its backstory conversations, messages, usage and the flags about it along, in campaigns
// that stay too; another player's rows stay.

const NOW = Date.UTC(2026, 11, 15, 12);
const TABLES = ["backstoryConversations", "backstoryMessages", "backstoryFlags", "backstoryUsage"] as const;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

it("erases the account's backstory rows and no one else's", async () => {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const seed = (userId: Id<"users">) =>
    t.run(async (ctx) => {
      const conversationId = await ctx.db.insert("backstoryConversations", { campaignId, userId, title: "A", sharedWithGm: true, messageCount: 1, lastAt: 1, createdAt: 1 });
      await ctx.db.insert("backstoryMessages", { conversationId, campaignId, userId, role: "player", status: "done", text: "A", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("backstoryFlags", { campaignId, conversationId, userId, text: "F", createdAt: 1 });
      await ctx.db.insert("backstoryUsage", { campaignId, userId, day: "2026-12-15", messages: 1, costMicros: 1, updatedAt: 1 });
    });
  await seed(w.users.player);
  await seed(w.users.otherPlayer);

  await w.as("appOwner").mutation(api.adminAccountActions.scheduleDelete, { userId: w.users.player, reason: "Asked", confirmEmail: WORLD_EMAILS.player });
  vi.setSystemTime(NOW + ACCOUNT_DELETE_WAIT_MS + 1);
  await t.mutation(internal.accountPurge.purgeDueAccounts, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  expect(await t.run((ctx) => ctx.db.get("users", w.users.player))).toBeNull();
  for (const table of TABLES) {
    const rows = await t.run((ctx) => ctx.db.query(table).collect());
    expect([table, rows.map((r) => r.userId)]).toEqual([table, [w.users.otherPlayer]]);
  }
});
