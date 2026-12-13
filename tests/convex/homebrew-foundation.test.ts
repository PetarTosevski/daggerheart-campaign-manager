// Plan homebrew HB1: the homebrew tables, the write helper, the loader (`contentOf`) and the switch. A campaign with no
// homebrew, or whose GM has the switch off, costs no homebrew read; two calls in one function read once; players get
// an enabled campaign's homebrew whatever their own switch says; one campaign's rows never resolve in another; the
// purge deletes the new tables. docs/tasks/TASK-HB1.md.
import { describe, expect, it } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../convex/_generated/server";
import { EXPORTED_TABLES } from "../../convex/adminExport";
import { featureOn } from "../../convex/lib/features";
import { assertVersion, contentOf, homebrewRowsOf, insertHomebrew, saveRevision } from "../../convex/lib/homebrew";
import { HOMEBREW_LIMITS } from "../../src/lib/homebrew/limits";
import { resolveCard } from "../../src/lib/homebrew/resolve/card";
import { HOMEBREW_SCHEMA_VERSION } from "../../src/lib/homebrew/types";
import { DOMAIN_CARDS } from "../../src/lib/srd/domain-cards";
import { characterSchemas } from "../../src/lib/validation/character-schemas";
import { errorCode, key } from "./helpers";
import { makeTest } from "./setup";

const fail = (p: Promise<unknown>) => p.then(() => new Error("expected a failure"), (e: unknown) => e);
const srdCard = DOMAIN_CARDS[0]!;

async function setup({ gmIsOwner = true } = {}) {
  const t = makeTest();
  const ids = await t.run(async (ctx) => ({
    gm: await ctx.db.insert("users", { email: "gm@example.com", emailVerificationTime: 1 }),
    player: await ctx.db.insert("users", { email: "player@example.com", emailVerificationTime: 1 }),
    owner: await ctx.db.insert("users", { email: "owner@example.com", emailVerificationTime: 1 }),
  }));
  // The switch defaults to Only me: the app owner's campaigns have homebrew, everyone else's do not.
  await t.mutation(internal.adminSetup.setOwner, { email: gmIsOwner ? "gm@example.com" : "owner@example.com" });
  const gm = t.withIdentity({ subject: `${ids.gm}|s` });
  const player = t.withIdentity({ subject: `${ids.player}|s` });
  const create = async (name: string) => (await gm.mutation(api.campaigns.create, { frameId: "witherwild", name, idempotencyKey: key() })).campaignId;
  const a = await create("A");
  const b = await create("B");
  await t.run((ctx) => ctx.db.insert("campaignMembers", { campaignId: a, userId: ids.player, joinedAt: 1, lastOpenedAt: 1 }));
  return { t, ids, gm, player, a, b };
}

function cardRow(campaignId: Id<"campaigns">, over: Partial<Doc<"homebrewCards">> = {}) {
  return {
    campaignId,
    key: "my-card",
    mode: "replace" as const,
    basedOn: srdCard.id,
    schemaVersion: HOMEBREW_SCHEMA_VERSION,
    version: 1,
    name: "My Card",
    domain: srdCard.domain,
    level: srdCard.level,
    type: srdCard.type,
    recallCost: 2,
    text: "Homebrew text.",
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

/** `ctx` with a `db` that records the table of every `get` and `query`. */
function counting<C extends QueryCtx>(ctx: C): { ctx: C; reads: string[] } {
  const reads: string[] = [];
  const db = new Proxy(ctx.db, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if ((prop === "get" || prop === "query") && typeof value === "function") {
        return (...args: unknown[]) => {
          reads.push(String(args[0]));
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return value;
    },
  });
  return { ctx: { ...ctx, db } as C, reads };
}

const campaign = async (ctx: QueryCtx, id: Id<"campaigns">) => (await ctx.db.get("campaigns", id))!;

describe("contentOf", () => {
  it("reads nothing for a campaign with no homebrew", async () => {
    const { t, a } = await setup();
    await t.run(async (raw) => {
      const c = await campaign(raw, a);
      const { ctx, reads } = counting(raw);
      expect((await contentOf(ctx, c)).cards.size).toBe(0);
      expect(reads).toEqual([]);
    });
  });

  it("reads no homebrew table when the switch is off for the campaign's GM", async () => {
    const { t, a } = await setup({ gmIsOwner: false });
    await t.run((ctx) => insertHomebrew(ctx as MutationCtx, a, "homebrewCards", cardRow(a)));
    await t.run(async (raw) => {
      const { ctx, reads } = counting(raw);
      expect((await contentOf(ctx, await campaign(raw, a))).cards.size).toBe(0);
      expect(reads.filter((r) => r.startsWith("homebrew") || r === "customAdversaries")).toEqual([]);
    });
  });

  it("reads only the tables that hold rows, once per call however often it is asked", async () => {
    const { t, a } = await setup();
    await t.run((ctx) => insertHomebrew(ctx as MutationCtx, a, "homebrewCards", cardRow(a)));
    await t.run(async (raw) => {
      const c = await campaign(raw, a);
      const { ctx, reads } = counting(raw);
      const first = await contentOf(ctx, c);
      const second = await contentOf(ctx, c);
      await homebrewRowsOf(ctx, c);
      expect(second).toBe(first);
      expect(reads.filter((r) => r.startsWith("homebrew") || r === "customAdversaries")).toEqual(["homebrewCards"]);
      expect(resolveCard(first, srdCard.id)?.name).toBe("My Card");
    });
  });

  it("gives players an enabled campaign's homebrew whatever their own switch says", async () => {
    const { t, ids, a, player } = await setup();
    await t.run((ctx) => insertHomebrew(ctx as MutationCtx, a, "homebrewCards", cardRow(a)));
    await t.run(async (ctx) => {
      expect(await featureOn(ctx, await ctx.db.get("users", ids.player), "homebrew")).toBe(false);
      expect((await contentOf(ctx, await campaign(ctx, a))).cards.size).toBeGreaterThan(0);
    });
    expect((await player.query(api.campaigns.get, { campaignId: a }))?.hasHomebrew).toBe(true);
  });

  it("never resolves one campaign's row in another", async () => {
    const { t, a, b, gm } = await setup();
    await t.run((ctx) => insertHomebrew(ctx as MutationCtx, a, "homebrewCards", cardRow(a)));
    await t.run(async (ctx) => {
      const inA = await contentOf(ctx, await campaign(ctx, a));
      const inB = await contentOf(ctx, await campaign(ctx, b));
      expect(resolveCard(inA, srdCard.id)?.name).toBe("My Card");
      expect(resolveCard(inB, srdCard.id)).toBe(srdCard);
      expect(resolveCard(inB, "hb-my-card")).toBeUndefined();
    });
    expect((await gm.query(api.campaigns.get, { campaignId: b }))?.hasHomebrew).toBe(false);
  });

  it("loads homebrew adversaries, not today's custom blocks; adversaries do not make hasHomebrew", async () => {
    const { t, a, gm } = await setup();
    const block = {
      campaignId: a,
      name: "Big Bear",
      tier: 1,
      type: "Bruiser" as const,
      description: "",
      motives: "",
      difficulty: 14,
      thresholds: { major: 8, severe: 15 },
      hp: 7,
      stress: 2,
      attack: { modifier: 1, name: "Claws", range: "Melee", damage: "1d8+3 phy" },
      experiences: [],
      features: [],
      createdAt: 1,
      updatedAt: 1,
    };
    await t.run(async (ctx) => {
      // A custom block from before HB1 (no homebrew fields) still validates.
      await ctx.db.insert("customAdversaries", { ...block, name: "Old Custom" });
      await insertHomebrew(ctx as MutationCtx, a, "customAdversaries", { ...block, key: "big-bear", mode: "replace", basedOn: "bear", schemaVersion: 1, version: 1 });
    });
    await t.run(async (ctx) => {
      const rows = await homebrewRowsOf(ctx, await campaign(ctx, a));
      expect(rows.adversaries?.map((r) => r.name)).toEqual(["Big Bear"]);
      expect((await contentOf(ctx, await campaign(ctx, a))).adversaries.has("bear")).toBe(true);
    });
    expect((await gm.query(api.campaigns.get, { campaignId: a }))?.hasHomebrew).toBe(false);
  });
});

describe("insertHomebrew (the shared write helper)", () => {
  it("counts the row on the campaign", async () => {
    const { t, a } = await setup();
    await t.run((ctx) => insertHomebrew(ctx as MutationCtx, a, "homebrewCards", cardRow(a)));
    expect((await t.run((ctx) => campaign(ctx, a))).homebrewCounts).toEqual({ cards: 1, features: 0, items: 0, adversaries: 0 });
  });

  it("keeps one live replacing row per original; an archived one or a beside copy does not count", async () => {
    const { t, a, b } = await setup();
    const insert = (row: ReturnType<typeof cardRow>) => t.run((ctx) => insertHomebrew(ctx as MutationCtx, row.campaignId, "homebrewCards", row));
    const first = await insert(cardRow(a));
    expect(errorCode(await fail(insert(cardRow(a, { key: "second" }))))).toBe("HOMEBREW_REPLACED");
    await insert(cardRow(a, { key: "beside", mode: "beside" }));
    await insert(cardRow(b)); // another campaign
    await t.run((ctx) => ctx.db.patch("homebrewCards", first, { archivedAt: 5 }));
    await insert(cardRow(a, { key: "second" }));
    expect(errorCode(await fail(insert(cardRow(a, { key: "third" }))))).toBe("HOMEBREW_REPLACED");
  });

  it("refuses a taken or invalid key, a full table and effects over their cap", async () => {
    const { t, a } = await setup();
    const insert = (row: ReturnType<typeof cardRow>) => t.run((ctx) => insertHomebrew(ctx as MutationCtx, a, "homebrewCards", row));
    await insert(cardRow(a, { mode: "beside" }));
    expect(errorCode(await fail(insert(cardRow(a, { mode: "beside" }))))).toBe("HOMEBREW_KEY_TAKEN");
    expect(errorCode(await fail(insert(cardRow(a, { mode: "beside", key: "Bad Key" }))))).toBe("HOMEBREW_KEY_TAKEN");
    const big = JSON.stringify({ uses: [], pad: "x".repeat(HOMEBREW_LIMITS.effectsBytesPerRow) });
    expect(errorCode(await fail(insert(cardRow(a, { mode: "beside", key: "big", effects: big }))))).toBe("HOMEBREW_LIMIT");
    await t.run((ctx) => ctx.db.patch("campaigns", a, { homebrewCounts: { cards: HOMEBREW_LIMITS.rowsPerTable, features: 0, items: 0, adversaries: 0 } }));
    expect(errorCode(await fail(insert(cardRow(a, { mode: "beside", key: "one-more" }))))).toBe("HOMEBREW_LIMIT");
  });

  it("assertVersion refuses a stale version with HOMEBREW_CHANGED", () => {
    expect(() => assertVersion({ version: 2 }, 2)).not.toThrow();
    expect(errorCode((() => { try { assertVersion({ version: 3 }, 2); } catch (e) { return e; } })())).toBe("HOMEBREW_CHANGED");
  });

  it("saveRevision keeps the last revisionsPerEntry versions of an entry", async () => {
    const { t, ids, a } = await setup();
    const entryId = await t.run((ctx) => insertHomebrew(ctx as MutationCtx, a, "homebrewCards", cardRow(a)));
    for (let version = 1; version <= HOMEBREW_LIMITS.revisionsPerEntry + 3; version++) {
      await t.run((ctx) => saveRevision(ctx as MutationCtx, { campaignId: a, table: "homebrewCards", entryId, version, snapshot: "{}", createdBy: ids.gm }));
    }
    const kept = await t.run((ctx) => ctx.db.query("homebrewRevisions").withIndex("by_entry_version", (q) => q.eq("entryId", entryId)).collect());
    expect(kept.map((r) => r.version)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });
});

describe("purge and export", () => {
  it("the purge deletes every homebrew table's rows of the campaign, and only those", async () => {
    const { t, ids, a, b, gm } = await setup();
    await t.run(async (ctx) => {
      const m = ctx as MutationCtx;
      const entryId = await insertHomebrew(m, a, "homebrewCards", cardRow(a));
      await insertHomebrew(m, b, "homebrewCards", cardRow(b));
      await insertHomebrew(m, a, "homebrewFeatures", {
        campaignId: a, key: "rally", mode: "replace", basedOn: "class:bard:rally", source: "class", name: "Rally+", text: "t",
        schemaVersion: 1, version: 1, createdAt: 1, updatedAt: 1,
      });
      await insertHomebrew(m, a, "homebrewItems", {
        campaignId: a, key: "coin", mode: "beside", kind: "loot", name: "Coin", lootKind: "item", text: "t",
        schemaVersion: 1, version: 1, createdAt: 1, updatedAt: 1,
      });
      await saveRevision(m, { campaignId: a, table: "homebrewCards", entryId, version: 1, snapshot: "{}", createdBy: ids.gm });
    });
    await gm.mutation(api.campaigns.remove, { campaignId: a });
    await t.run((ctx) => ctx.db.patch("campaigns", a, { deletedAt: 1 }));
    await t.mutation(internal.cleanup.purgeCampaign, { campaignId: a });
    await t.finishAllScheduledFunctions(() => {});
    const left = await t.run(async (ctx) => ({
      cards: await ctx.db.query("homebrewCards").collect(),
      features: await ctx.db.query("homebrewFeatures").collect(),
      items: await ctx.db.query("homebrewItems").collect(),
      revisions: await ctx.db.query("homebrewRevisions").collect(),
    }));
    expect(left.cards.map((r) => r.campaignId)).toEqual([b]);
    expect([left.features, left.items, left.revisions]).toEqual([[], [], []]);
  });

  it("the export lists the new tables", () => {
    for (const table of ["homebrewCards", "homebrewFeatures", "homebrewItems", "homebrewRevisions"]) expect(EXPORTED_TABLES).toContain(table);
  });
});

describe("widened sheet", () => {
  it("an inventory line may carry ref and count, and a sheet homebrewFeatures; old lines still parse", () => {
    const { inventoryItemSchema, characterSheetSchema } = characterSchemas();
    expect(inventoryItemSchema.parse({ id: "a", name: "Rope" })).toEqual({ id: "a", name: "Rope" });
    expect(inventoryItemSchema.parse({ id: "a", name: "Lucky Coin", ref: "hb-lucky-coin", count: 2 })).toEqual({ id: "a", name: "Lucky Coin", ref: "hb-lucky-coin", count: 2 });
    expect(() => inventoryItemSchema.parse({ id: "a", name: "x", count: 0 })).toThrow();
    expect(characterSheetSchema.shape.homebrewFeatures.parse(["class:homebrew:rally-plus"])).toEqual(["class:homebrew:rally-plus"]);
    expect(characterSheetSchema.shape.homebrewFeatures.parse(undefined)).toBeUndefined();
  });
});
