import { afterEach, describe, expect, it, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { E2E_PRUNE_BATCH } from "../../convex/e2e";
import { makeTest } from "./setup";

/**
 * dcm-j91a: `e2e.pruneCampaigns` (run by tests/e2e/global-setup.ts) soft-deletes the e2e backend's old live,
 * non-archived campaigns in batches, so `campaigns.create`'s cap check stops reading every campaign earlier runs left.
 * Refused outside the local e2e backend.
 */

const LOCAL = "http://127.0.0.1:3212";
const before = process.env.CONVEX_CLOUD_URL;
afterEach(() => {
  vi.useRealTimers();
  if (before === undefined) delete process.env.CONVEX_CLOUD_URL;
  else process.env.CONVEX_CLOUD_URL = before;
});

type T = ReturnType<typeof makeTest>;

async function seed(t: T, n: number, extra: { archivedAt?: number; deletedAt?: number } = {}): Promise<Id<"campaigns">[]> {
  return t.run(async (ctx) => {
    const ownerId = await ctx.db.insert("users", { email: "gm@example.com", emailVerificationTime: 1 });
    const ids: Id<"campaigns">[] = [];
    for (let i = 0; i < n; i++) {
      const name = `C ${i} ${Math.random()}`;
      ids.push(
        await ctx.db.insert("campaigns", {
          ownerId,
          frameId: "witherwild",
          name,
          nameKey: name.toLowerCase(),
          tier: 1,
          level: 1,
          createdAt: 1,
          lastOpenedAt: 1,
          joinCode: `CODE${i}`,
          ...extra,
        }),
      );
    }
    return ids;
  });
}

const deletedAts = (t: T, ids: Id<"campaigns">[]) =>
  t.run(async (ctx) => Promise.all(ids.map(async (id) => (await ctx.db.get("campaigns", id))?.deletedAt ?? null)));

describe("e2e.pruneCampaigns", () => {
  it("refuses outside the local e2e backend", async () => {
    process.env.CONVEX_CLOUD_URL = "https://happy-otter-123.convex.cloud";
    const t = makeTest();
    await expect(t.mutation(internal.e2e.pruneCampaigns, {})).rejects.toThrow(/only on the local e2e backend/);
  });

  it("keeps campaigns younger than an hour", async () => {
    process.env.CONVEX_CLOUD_URL = LOCAL;
    const t = makeTest();
    const ids = await seed(t, 3);
    expect(await t.mutation(internal.e2e.pruneCampaigns, {})).toBe(0);
    expect(await deletedAts(t, ids)).toEqual([null, null, null]);
  });

  it("soft-deletes every older live campaign in batches, all with one deletedAt; archived and deleted ones untouched", async () => {
    process.env.CONVEX_CLOUD_URL = LOCAL;
    vi.useFakeTimers();
    const t = makeTest();
    const live = await seed(t, E2E_PRUNE_BATCH + 20);
    const [archived] = await seed(t, 1, { archivedAt: 5 });
    const [deleted] = await seed(t, 1, { deletedAt: 7 });
    vi.advanceTimersByTime(2 * 60 * 60 * 1000);

    expect(await t.mutation(internal.e2e.pruneCampaigns, {})).toBe(E2E_PRUNE_BATCH);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const stamps = await deletedAts(t, live);
    expect(stamps.every((s) => s !== null && s > 1)).toBe(true);
    expect(new Set(stamps).size).toBe(1);
    expect(await deletedAts(t, [archived, deleted])).toEqual([null, 7]);
  });
});
