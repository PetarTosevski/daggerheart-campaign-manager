import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { errorCode, key } from "./helpers";
import { makeTest } from "./setup";

/**
 * RB1 (bead dcm-8hs6, docs/tasks/TASK-RB1.md): the live-campaign counters (one row per GM, one app-wide) follow every
 * transition that makes a campaign live (neither deleted nor archived) or not live; the caps read only them once the
 * backfill has run, and count the campaigns index before it. Refusals assert `ConvexError.data.code`.
 */

const NOW = Date.UTC(2026, 10, 26, 12);
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const fail = (p: Promise<unknown>) => p.then(() => "resolved", errorCode);

async function setup() {
  const t = makeTest();
  const ids = await t.run(async (ctx) => ({
    owner: await ctx.db.insert("users", { email: "owner@example.com", name: "Olive", emailVerificationTime: 1 }),
    gm: await ctx.db.insert("users", { email: "gm@example.com", name: "Mira", emailVerificationTime: 1 }),
    other: await ctx.db.insert("users", { email: "other@example.com", name: "Bram", emailVerificationTime: 1 }),
  }));
  await t.mutation(internal.adminSetup.setOwner, { email: "owner@example.com" });
  const as = (id: Id<"users">) => t.withIdentity({ subject: `${id}|s` });
  const owner = as(ids.owner);
  const setCap = (cap: "campaignsPerGm" | "campaignsApp", value: number) => owner.mutation(api.adminAccounts.setCap, { cap, value });
  return { t, ids, owner, gm: as(ids.gm), other: as(ids.other), as, setCap };
}

type Env = Awaited<ReturnType<typeof setup>>;
type T = Env["t"];
type Caller = Env["gm"];

const create = async (who: Caller, name: string) =>
  (await who.mutation(api.campaigns.create, { frameId: "witherwild", name, idempotencyKey: key() })).campaignId;

/** A campaign written straight to the table, as one created before the counters existed. */
function seedCampaign(t: T, ownerId: Id<"users">, name: string, extra: { deletedAt?: number; archivedAt?: number } = {}) {
  return t.run((ctx) =>
    ctx.db.insert("campaigns", {
      ownerId,
      frameId: "witherwild",
      name,
      nameKey: name.toLowerCase(),
      tier: 1,
      level: 1,
      createdAt: NOW,
      lastOpenedAt: NOW,
      ...extra,
    }),
  );
}

/** The counter rows: each GM row's `live` by owner, and the app row (or null). */
async function counters(t: T) {
  const rows = await t.run((ctx) => ctx.db.query("campaignCounters").collect());
  const gm: Record<string, number> = {};
  let app: { live: number; complete: boolean } | null = null;
  for (const row of rows) {
    if (row.scope === "gm") gm[row.ownerId] = row.live;
    else app = { live: row.live, complete: row.complete };
  }
  return { gm, app };
}

async function backfill(t: T, reset = false) {
  await t.mutation(internal.migrations.campaignCounters.backfill, { batchSize: 2, ...(reset ? { reset } : {}) });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

describe("live-campaign counters before the backfill", () => {
  it("a GM row appears on the GM's first change with the exact count; no app row; caps count the index", async () => {
    const { t, ids, gm, other, setCap } = await setup();
    // Campaigns from before the counters: one live, one archived, one deleted.
    await seedCampaign(t, ids.gm, "Old");
    await seedCampaign(t, ids.gm, "Shelved", { archivedAt: NOW });
    await seedCampaign(t, ids.gm, "Gone", { deletedAt: NOW });
    await seedCampaign(t, ids.other, "Theirs");

    await create(gm, "New");
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 2 }, app: null });

    // No GM row for `other` and no app row: both caps count the index (Theirs + Old + New = 3 live).
    await setCap("campaignsPerGm", 1);
    expect(await fail(create(other, "More"))).toBe("CAP_CAMPAIGNS_PER_GM");
    await setCap("campaignsPerGm", 10);
    await setCap("campaignsApp", 3);
    expect(await fail(create(other, "More"))).toBe("CAP_CAMPAIGNS_APP");
    await setCap("campaignsApp", 4);
    await create(other, "More");
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 2, [ids.other]: 2 }, app: null });
  });
});

describe("migrations/campaignCounters:backfill", () => {
  it("counts every user's live campaigns into its GM row and the app row, then marks the app row complete; idempotent", async () => {
    const { t, ids } = await setup();
    await seedCampaign(t, ids.gm, "A");
    await seedCampaign(t, ids.gm, "B");
    await seedCampaign(t, ids.gm, "Shelved", { archivedAt: NOW });
    await seedCampaign(t, ids.gm, "Gone", { deletedAt: NOW });
    await seedCampaign(t, ids.gm, "Purging", { deletedAt: 1 });
    await seedCampaign(t, ids.other, "C");
    await seedCampaign(t, ids.other, "Both", { deletedAt: NOW, archivedAt: NOW });

    await backfill(t);
    // The owner has no live campaign: no row for them.
    const expected = { gm: { [ids.gm]: 2, [ids.other]: 1 }, app: { live: 3, complete: true } };
    expect(await counters(t)).toEqual(expected);

    await backfill(t, true);
    expect(await counters(t)).toEqual(expected);
  });

  it("corrects a GM row that drifted, and the app row with it", async () => {
    const { t, ids } = await setup();
    await seedCampaign(t, ids.gm, "A");
    await seedCampaign(t, ids.other, "B");
    await backfill(t);
    const row = await t.run((ctx) => ctx.db.query("campaignCounters").withIndex("by_scope_owner", (q) => q.eq("scope", "gm").eq("ownerId", ids.gm)).unique());
    await t.run((ctx) => ctx.db.patch("campaignCounters", row!._id, { live: 5 }));
    await t.run(async (ctx) => {
      const app = await ctx.db.query("campaignCounters").withIndex("by_scope_owner", (q) => q.eq("scope", "app")).unique();
      await ctx.db.patch("campaignCounters", app!._id, { live: 6 });
    });
    await backfill(t, true);
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1, [ids.other]: 1 }, app: { live: 2, complete: true } });
  });

  it("GM rows written before the backfill are counted in exactly once", async () => {
    const { t, ids, gm } = await setup();
    await seedCampaign(t, ids.gm, "Old");
    await create(gm, "New"); // GM row 2, no app row yet
    await backfill(t);
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 2 }, app: { live: 2, complete: true } });
  });
});

describe("live-campaign counters after the backfill", () => {
  async function ready() {
    const env = await setup();
    await backfill(env.t);
    return env;
  }

  it("create, archive, unarchive, delete and restore move both counters", async () => {
    const { t, ids, gm, other } = await ready();
    expect(await counters(t)).toEqual({ gm: {}, app: { live: 0, complete: true } });

    const a = await create(gm, "A");
    const b = await create(gm, "B");
    await create(other, "C");
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 2, [ids.other]: 1 }, app: { live: 3, complete: true } });

    await gm.mutation(api.campaignSettings.archive, { campaignId: a });
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1, [ids.other]: 1 }, app: { live: 2, complete: true } });
    // Archiving again writes nothing.
    await gm.mutation(api.campaignSettings.archive, { campaignId: a });
    expect((await counters(t)).app).toEqual({ live: 2, complete: true });

    await gm.mutation(api.campaignSettings.unarchive, { campaignId: a });
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 2, [ids.other]: 1 }, app: { live: 3, complete: true } });

    await gm.mutation(api.campaigns.remove, { campaignId: b });
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1, [ids.other]: 1 }, app: { live: 2, complete: true } });

    await gm.mutation(api.campaigns.restore, { campaignId: b });
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 2, [ids.other]: 1 }, app: { live: 3, complete: true } });
    // Restoring a live campaign writes nothing.
    await gm.mutation(api.campaigns.restore, { campaignId: b });
    expect((await counters(t)).app).toEqual({ live: 3, complete: true });
  });

  it("deleting an archived campaign and restoring it (archived) leave both counters; unarchive then counts it", async () => {
    const { t, ids, gm } = await ready();
    const a = await create(gm, "A");
    await create(gm, "B");
    await gm.mutation(api.campaignSettings.archive, { campaignId: a });
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1 }, app: { live: 1, complete: true } });

    await gm.mutation(api.campaigns.remove, { campaignId: a });
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1 }, app: { live: 1, complete: true } });

    await gm.mutation(api.campaigns.restore, { campaignId: a });
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1 }, app: { live: 1, complete: true } });
    expect((await t.run((ctx) => ctx.db.get("campaigns", a)))?.archivedAt).toBeDefined();

    await gm.mutation(api.campaignSettings.unarchive, { campaignId: a });
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 2 }, app: { live: 2, complete: true } });
  });

  it("a purge request (of a deleted, not live campaign) leaves both counters", async () => {
    const { t, ids, gm } = await ready();
    const a = await create(gm, "A");
    const b = await create(gm, "B");
    await create(gm, "C");
    await gm.mutation(api.campaigns.remove, { campaignId: a });
    await gm.mutation(api.campaignSettings.archive, { campaignId: b });
    await gm.mutation(api.campaigns.remove, { campaignId: b });
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1 }, app: { live: 1, complete: true } });

    await gm.mutation(api.campaigns.purge, { campaignId: a });
    await gm.mutation(api.campaigns.purge, { campaignId: b });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1 }, app: { live: 1, complete: true } });
    // A live campaign can't be purged: INVALID, counters unchanged.
    const c = (await gm.query(api.campaigns.list, {}))[0]._id;
    expect(await fail(gm.mutation(api.campaigns.purge, { campaignId: c }))).toBe("INVALID");
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1 }, app: { live: 1, complete: true } });
  });

  it("the account purge deletes or hands over live campaigns and drops the account's GM row", async () => {
    const { t, ids, owner, gm, as } = await ready();
    const coGmId = await t.run((ctx) => ctx.db.insert("users", { email: "cogm@example.com", emailVerificationTime: 1 }));
    const coGm = as(coGmId);
    const shared = await create(gm, "Shared");
    await create(gm, "Solo");
    const shelved = await create(gm, "Shelved");
    await gm.mutation(api.campaignSettings.archive, { campaignId: shelved });
    await coGm.mutation(api.members.joinByCode, { code: await gm.mutation(api.members.rotateJoinCode, { campaignId: shared }) });
    await gm.mutation(api.members.setCoGm, { campaignId: shared, userId: coGmId, coGm: true });
    await create(coGm, "Own");
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 2, [coGmId]: 1 }, app: { live: 3, complete: true } });

    await owner.mutation(api.adminAccountActions.scheduleDelete, { userId: ids.gm, reason: "Asked", confirmEmail: "gm@example.com" });
    vi.setSystemTime(NOW + 30 * DAY + 1);
    await t.mutation(internal.accountPurge.purgeDueAccounts, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
    // Shared went to the co-GM (+1 there), Solo was deleted (-1), Shelved (archived) never counted.
    expect(await counters(t)).toEqual({ gm: { [coGmId]: 2 }, app: { live: 2, complete: true } });
  });

  it("the e2e prune (local e2e backend only) takes the campaigns it soft-deletes off both counters", async () => {
    const before = process.env.CONVEX_CLOUD_URL;
    process.env.CONVEX_CLOUD_URL = "http://127.0.0.1:3212";
    try {
      const { t, ids, gm, other } = await ready();
      await create(gm, "A");
      await create(other, "B");
      const shelved = await create(gm, "Shelved");
      await gm.mutation(api.campaignSettings.archive, { campaignId: shelved });
      vi.setSystemTime(NOW + 2 * 60 * 60 * 1000);
      expect(await t.mutation(internal.e2e.pruneCampaigns, {})).toBe(2);
      expect(await counters(t)).toEqual({ gm: { [ids.gm]: 0, [ids.other]: 0 }, app: { live: 0, complete: true } });
    } finally {
      if (before === undefined) delete process.env.CONVEX_CLOUD_URL;
      else process.env.CONVEX_CLOUD_URL = before;
    }
  });

  it("the caps read only the counter rows", async () => {
    const { t, ids, gm, setCap } = await ready();
    await create(gm, "A");
    await setCap("campaignsPerGm", 3);
    await setCap("campaignsApp", 3);
    const gmRow = await t.run((ctx) => ctx.db.query("campaignCounters").withIndex("by_scope_owner", (q) => q.eq("scope", "gm").eq("ownerId", ids.gm)).unique());
    // The counter says 3 (the index has 1): refused per GM.
    await t.run((ctx) => ctx.db.patch("campaignCounters", gmRow!._id, { live: 3 }));
    expect(await fail(create(gm, "B"))).toBe("CAP_CAMPAIGNS_PER_GM");
    // The counter says 0 while the index has 1, and the app row says 3: refused app-wide, not per GM.
    await t.run(async (ctx) => {
      await ctx.db.patch("campaignCounters", gmRow!._id, { live: 0 });
      const app = await ctx.db.query("campaignCounters").withIndex("by_scope_owner", (q) => q.eq("scope", "app")).unique();
      await ctx.db.patch("campaignCounters", app!._id, { live: 3 });
    });
    expect(await fail(create(gm, "B"))).toBe("CAP_CAMPAIGNS_APP");
  });

  it("a GM count that would go below 0 is recounted from the index", async () => {
    const { t, ids, gm } = await ready();
    const a = await create(gm, "A");
    await create(gm, "B");
    const gmRow = await t.run((ctx) => ctx.db.query("campaignCounters").withIndex("by_scope_owner", (q) => q.eq("scope", "gm").eq("ownerId", ids.gm)).unique());
    await t.run((ctx) => ctx.db.patch("campaignCounters", gmRow!._id, { live: 0 }));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await gm.mutation(api.campaigns.remove, { campaignId: a });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    // Recounted: 1 live. The app row moved by the GM row's change (0 -> 1), from 2 to 3: it drifted with the GM row.
    expect((await counters(t)).gm).toEqual({ [ids.gm]: 1 });
  });

  it("an app count that would go below 0 starts a new epoch: caps fall back to the index until the backfill runs again", async () => {
    const { t, ids, gm, setCap } = await ready();
    const a = await create(gm, "A");
    await create(gm, "B");
    await t.run(async (ctx) => {
      const app = await ctx.db.query("campaignCounters").withIndex("by_scope_owner", (q) => q.eq("scope", "app")).unique();
      await ctx.db.patch("campaignCounters", app!._id, { live: 0 });
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await gm.mutation(api.campaigns.remove, { campaignId: a });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1 }, app: { live: 0, complete: false } });
    // Not complete: the app cap counts the index (1 live).
    await setCap("campaignsApp", 1);
    expect(await fail(create(gm, "C"))).toBe("CAP_CAMPAIGNS_APP");
    await setCap("campaignsApp", 2);
    await backfill(t, true);
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 1 }, app: { live: 1, complete: true } });
    await create(gm, "C");
    expect(await counters(t)).toEqual({ gm: { [ids.gm]: 2 }, app: { live: 2, complete: true } });
  });
});
