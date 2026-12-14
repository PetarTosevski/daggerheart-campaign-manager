// Plan homebrew HBW2: the engine callers HBW listed pass the campaign's overlay (docs/tasks/TASK-HBW2.md). A homebrew
// feature's condition (its source marker written by the feature path) ends on a roll with Fear through the dice box, a
// weapon attack and a move's Finesse roll; a homebrew block's rider on a PC adds to an adversary's attack on them.
//
// Expected values: Frontline Tank (CB p.36, Guardian's Hope feature) clears Armor Slots and gives no condition; the
// campaign's copy below makes its user Vulnerable until they roll with Fear (the step the GM typed). Server dice: a Duality
// roll draws the Hope Die, then the Fear Die (`rollDie`: a random word w gives w % sides + 1), so Hope 2 / Fear 9 is a
// roll with Fear. The Bear's standard attack (CB p.212) deals 1d10+3: below 100 without the rider's +100.
import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { fromSrd, validateCustom } from "../../src/lib/adversaries/custom";
import { ADVERSARIES } from "../../src/lib/srd/adversaries";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { key } from "./helpers";

allowWorldEmails();
afterEach(() => vi.restoreAllMocks());

const fixed = (value: number) => ({ kind: "fixed" as const, value });

/** The campaign's Frontline Tank: 1 Hope, and its user is Vulnerable until they roll with Fear. */
const EXPOSED_TANK = JSON.stringify({
  uses: [
    {
      id: "main",
      name: "Frontline Tank",
      activation: { kind: "action" },
      costs: [{ kind: "hope", amount: fixed(1) }],
      targets: { side: "self", range: "unlimited", count: { kind: "one" } },
      steps: [{ kind: "condition", to: "self", condition: { kind: "standard", condition: "vulnerable" }, duration: "rest", endsOn: ["rollWithFear"] }],
    },
  ],
});

/** The server's next dice; later dice stay random. */
function serverDice(...values: number[]) {
  vi.restoreAllMocks();
  const queue = [...values];
  const real = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView | null>(buf: T): T => {
    const next = queue.shift();
    if (next === undefined) return real(buf as never) as T;
    (buf as unknown as Uint32Array)[0] = next - 1;
    return buf;
  });
}

/** Turns the `homebrew` switch on for everyone (it defaults to Only me). */
async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

/** Ash (characterA) at (5, 10) on a live map with a running encounter; a second campaign for the copies that change nothing here. */
async function arena() {
  const w = await buildWorld();
  await switchOn(w);
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const player = w.as("player");
  const { campaignId: otherCampaign } = await gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Elsewhere", idempotencyKey: key() });
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    await ctx.db.patch("combatMaps", mapId, { live: true });
    const ash = await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
    const encounterId = await ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
    return { ash, encounterId };
  });
  const enemy = (x: number, y: number, light: "none" | "torch" = "none", stats = { difficulty: 1, major: 100, severe: 200, hpMax: 10, stressMax: 4 }) =>
    t.run(async (ctx) => {
      const instanceId = await ctx.db.insert("encounterAdversaries", {
        campaignId,
        encounterId: ids.encounterId,
        source: { kind: "srd", adversaryId: "bear" },
        label: "Bear",
        order: 0,
        summoned: false,
        stats,
        hp: 0,
        stress: 0,
        defeated: false,
        conditions: [],
        tags: [],
        spotlights: 0,
        spotlightTurn: 0,
        updatedAt: now,
      });
      const tokenId = await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light, revealedTo: [], ref: { kind: "adversary", adversaryId: instanceId }, side: "enemy", x, y, face: Math.PI });
      return { instanceId, tokenId };
    });
  const sheet = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", w.characterA))!.sheet));
  const edit = (patch: (s: CharacterSheet) => Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
      await saveSheet(ctx, w.characterA, { ...s, ...patch(s) });
    });
  /** Seeds the campaign's Frontline Tank in `campaign` and counts it (as `insertHomebrew` would). */
  const seedTank = (campaign: Id<"campaigns">) =>
    t.run(async (ctx) => {
      await ctx.db.insert("homebrewFeatures", { campaignId: campaign, key: "frontline-tank", mode: "replace", basedOn: "hope:guardian", source: "hope", name: "Frontline Tank", text: "Spend a Hope: you are Vulnerable until you roll with Fear.", effects: EXPOSED_TANK, schemaVersion: 1, version: 1, createdAt: now, updatedAt: now } as never);
      const c = (await ctx.db.get("campaigns", campaign))!;
      const counts = c.homebrewCounts ?? { cards: 0, features: 0, items: 0, adversaries: 0 };
      await ctx.db.patch("campaigns", campaign, { homebrewCounts: { ...counts, features: counts.features + 1 } });
    });
  /** Ash, a Guardian, uses the campaign's Frontline Tank: Vulnerable with the feature's source marker. */
  const exposed = async () => {
    await edit(() => ({ classId: "guardian", subclassId: "stalwart", subclassRank: "foundation", hope: 3, stress: 0, conditions: [], effects: [] }));
    await seedTank(otherCampaign);
    await seedTank(campaignId);
    const r = (await player.mutation(api.combatFeatures.useFeature, { campaignId, characterId: w.characterA, featureId: "hope:guardian", targetTokenIds: [], choices: [], idempotencyKey: key() } as never)) as { status: string };
    expect(r.status).toBe("resolved");
  };
  const vulnerable = async () => (await sheet()).conditions.includes("vulnerable");
  return { w, t, campaignId, otherCampaign, mapId, gm, player, ...ids, enemy, sheet, edit, seedTank, exposed, vulnerable };
}

describe("homebrew wiring, part 2 (plan homebrew HBW2)", { timeout: 60_000 }, () => {
  it("a homebrew feature's use writes its condition with the source marker the campaign's copy names", async () => {
    const a = await arena();
    await a.exposed();
    const s = await a.sheet();
    expect(s.hope).toBe(2);
    expect(s.conditions).toContain("vulnerable");
    // The marker (featureRunner's actorSheetAfter with the overlay); the book's Frontline Tank has no condition step.
    expect(s.effects.filter((e) => e.text === "vulnerable")).toHaveLength(1);
  });

  it("the dice box: a roll with Hope keeps the homebrew condition, a roll with Fear ends it (rolls.ts)", async () => {
    const a = await arena();
    await a.exposed();
    const roll = () => a.player.mutation(api.rolls.actionRoll, { characterId: a.w.characterA, kind: "action", trait: "agility", modifier: 0, experienceIds: [], advantage: 0, disadvantage: 0, help: 0, attack: false, options: [], idempotencyKey: key() });
    serverDice(9, 2);
    await roll();
    expect(await a.vulnerable()).toBe(true);
    serverDice(2, 9);
    await roll();
    expect(await a.vulnerable()).toBe(false);
    expect((await a.sheet()).effects.some((e) => e.text === "vulnerable")).toBe(false);
  });

  it("a weapon attack with Fear ends the homebrew condition (combatActions.ts)", async () => {
    const a = await arena();
    await a.exposed();
    const bear = await a.enemy(6, 10);
    const attack = () =>
      a.player.mutation(api.combatActions.attack, { campaignId: a.campaignId, characterId: a.w.characterA, mapId: a.mapId, targetTokenIds: [bear.tokenId], slot: "primary", modifier: 0, experienceIds: [], advantage: 0, disadvantage: 0, help: 0, options: [], idempotencyKey: key() });
    serverDice(9, 2);
    expect((await attack()).status).toBe("resolved");
    expect(await a.vulnerable()).toBe(true);
    serverDice(2, 9);
    expect((await attack()).status).toBe("resolved");
    expect(await a.vulnerable()).toBe(false);
  });

  it("a move's Finesse roll with Fear ends the homebrew condition (combatMovement.ts)", async () => {
    const a = await arena();
    await a.exposed();
    // Nautical Twilight, an enemy torch's dim reach: an ordinary Cloaked rogue makes the Finesse roll (lane C2).
    await a.t.run(async (ctx) => {
      const row = await ctx.db
        .query("campaignTime")
        .withIndex("by_campaign", (q) => q.eq("campaignId", a.campaignId))
        .unique();
      if (row === null) await ctx.db.insert("campaignTime", { campaignId: a.campaignId, week: 1, cycle: "DAY", cycleDay: 7 });
      else await ctx.db.patch("campaignTime", row._id, { cycle: "DAY", cycleDay: 7 });
    });
    await a.edit((s) => ({ classId: "rogue", conditions: [...s.conditions, "cloaked"], traits: { ...s.traits, finesse: 1 } }));
    await a.enemy(17, 10, "torch", { difficulty: 10, major: 5, severe: 10, hpMax: 6, stressMax: 2 });
    serverDice(2, 9); // 2 + 9 + 1 = 12 vs 10: success with Fear
    await a.player.mutation(api.combatTokens.move, { campaignId: a.campaignId, tokenId: a.ash, x: 8, y: 10 });
    const s = await a.sheet();
    expect((await a.t.run((ctx) => ctx.db.query("actionLog").collect())).some((r) => r.kind === "roll" && r.summary.includes("Finesse"))).toBe(true);
    expect(s.conditions).toContain("cloaked");
    expect(s.conditions).not.toContain("vulnerable");
  });

  it("a homebrew block's rider on a PC adds to an adversary's attack on them in this campaign only (adversaryActions.ts)", async () => {
    const a = await arena();
    const bear = ADVERSARIES.find((x) => x.id === "bear")!;
    const rider = { by: "anyone", onSuccess: true, damage: { kind: "add", amount: fixed(100) } };
    const effects = JSON.stringify([
      {
        adversaryId: "hb-marker",
        feature: "Mark Prey",
        uses: [
          {
            id: "main",
            activation: { kind: "action" },
            needsSpotlight: true,
            targets: { side: "pcs", who: "one" },
            steps: [{ kind: "condition", to: "targets", condition: { kind: "tag", tag: "Marked" }, duration: "scene", mods: [{ kind: "attackedRider", rider }] }],
          },
        ],
      },
    ]);
    const now = Date.now();
    const seedMarker = (campaign: Id<"campaigns">) =>
      a.t.run(async (ctx) => {
        await ctx.db.insert("customAdversaries", {
          ...validateCustom({ ...fromSrd(bear), name: "Marker", effects: undefined, resistance: undefined }),
          features: [{ name: "Mark Prey", kind: "action", text: "Mark a PC: attacks on them deal +100 damage." }],
          campaignId: campaign,
          key: "marker",
          mode: "beside",
          schemaVersion: 1,
          effects,
          version: 1,
          createdAt: now,
          updatedAt: now,
        });
        const c = (await ctx.db.get("campaigns", campaign))!;
        const counts = c.homebrewCounts ?? { cards: 0, features: 0, items: 0, adversaries: 0 };
        await ctx.db.patch("campaigns", campaign, { homebrewCounts: { ...counts, adversaries: counts.adversaries + 1 } });
      });
    // Every attack hits; no reaction card can join the window.
    const easy = { id: "test:easy", source: "Test", text: "Easy to hit", until: "manual" as const, mods: { evasion: -10 } };
    const mark = { id: "card:hb-marker/Mark Prey:1", source: "Marker", text: "Marked", until: "manual" as const };
    await a.edit(() => ({ armorMarked: 0, hp: 0, stress: 0, effects: [easy, mark], domainCards: { owned: [], loadout: [] } }));
    // One Bear (spotlit by its first attack, so the second asks for no Fear).
    const { instanceId } = await a.enemy(6, 10, "none", { difficulty: 14, major: 9, severe: 17, hpMax: 7, stressMax: 2 });
    const damageOfAttack = async () => {
      const r = (await a.gm.mutation(api.adversaryActions.attack, { campaignId: a.campaignId, instanceId, targets: [a.w.characterA], idempotencyKey: key() })) as { targets: { hit: boolean; requestId?: Id<"combatRequests"> }[] };
      expect(r.targets[0]!.hit).toBe(true);
      const row = await a.t.run(async (ctx) => (await ctx.db.get("combatRequests", r.targets[0]!.requestId!))!);
      if (row.payload.kind !== "incomingHit") throw new Error("expected an incoming hit");
      await a.t.run((ctx) => ctx.db.patch("combatRequests", row._id, { status: "resolved" }));
      return row.payload.damage;
    };
    await seedMarker(a.otherCampaign);
    expect(await damageOfAttack()).toBeLessThan(100);
    await seedMarker(a.campaignId);
    expect(await damageOfAttack()).toBeGreaterThanOrEqual(100);
  });
});
