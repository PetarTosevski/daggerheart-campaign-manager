// Plan homebrew HB9: the feature drawer lists and runs the campaign's version of every feature a character holds, with
// granted features, and its prompts survive an edit (docs/tasks/TASK-HB9.md). Rows are seeded straight into
// `homebrewFeatures` (the editor is HB12's); an edit is a patch with the next `version`, a restore puts an older version's
// fields back as a new version (as HB6's Restore does for cards).
//
// Expected values: Frontline Tank (CB p.36): "Spend 3 Hope to clear 2 Armor Slots." The campaign's copy costs 1 Hope (the
// number the GM typed). The granted "Second Wind" is the GM's own: once per rest, clear 1 Stress.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { errorCode, key } from "./helpers";

const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));
const fixed = (value: number) => ({ kind: "fixed" as const, value });

/** The campaign's Frontline Tank: 1 Hope (the book's: 3) to clear 2 Armor Slots. */
const TANK_EFFECTS = JSON.stringify({
  uses: [
    {
      id: "main",
      name: "Frontline Tank",
      activation: { kind: "action" },
      costs: [{ kind: "hope", amount: fixed(1) }],
      targets: { side: "self", range: "unlimited", count: { kind: "one" } },
      steps: [{ kind: "clear", to: "self", track: "armor", amount: fixed(2) }],
    },
  ],
});

const SECOND_WIND = "class:homebrew:second-wind";
const secondWind = (name: string) =>
  JSON.stringify({
    uses: [
      {
        id: "main",
        name,
        activation: { kind: "action" },
        limit: { per: "rest" },
        targets: { side: "self", range: "unlimited", count: { kind: "one" } },
        steps: [{ kind: "clear", to: "self", track: "stress", amount: fixed(1) }],
      },
    ],
  });

const JAB = "class:homebrew:jab";
/** A granted feature with an enemy target in Melee range (1 Hope): out of range, it waits for the GM's sanction. */
const jab = (useId: string) =>
  JSON.stringify({
    uses: [
      {
        id: useId,
        name: "Jab",
        activation: { kind: "action" },
        costs: [{ kind: "hope", amount: fixed(1) }],
        targets: { side: "enemy", range: "melee", count: { kind: "one" } },
        steps: [{ kind: "condition", to: "targets", condition: { kind: "tag", tag: "Jabbed" }, duration: "temporary" }],
      },
    ],
  });

/** Turns the `homebrew` switch on for everyone (it defaults to Only me). */
async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

async function arena() {
  const w = await buildWorld();
  await switchOn(w);
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const player = w.as("player");
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const now = Date.now();
  const encounterId = await t.run(async (ctx) => {
    await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
    return ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
  });
  const enemy = (label: string, x: number, y: number) =>
    t.run(async (ctx) => {
      const instanceId = await ctx.db.insert("encounterAdversaries", {
        campaignId,
        encounterId,
        source: { kind: "srd", adversaryId: "bear" },
        label,
        order: 0,
        summoned: false,
        stats: { difficulty: 12, major: 100, severe: 200, hpMax: 5, stressMax: 3 },
        hp: 0,
        stress: 0,
        defeated: false,
        conditions: [],
        tags: [],
        spotlights: 0,
        spotlightTurn: 0,
        updatedAt: now,
      });
      const tokenId = await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "adversary", adversaryId: instanceId }, side: "enemy", x, y, face: Math.PI });
      return { instanceId, tokenId };
    });
  const sheet = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", w.characterA))!.sheet));
  const edit = (patch: (s: CharacterSheet) => Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
      await saveSheet(ctx, w.characterA, { ...s, ...patch(s) });
    });
  /** Seeds a feature row and counts it (as `insertHomebrew` would). */
  const seed = (row: Record<string, unknown>) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert("homebrewFeatures", { campaignId, schemaVersion: 1, version: 1, createdAt: now, updatedAt: now, ...row } as never);
      const c = (await ctx.db.get("campaigns", campaignId))!;
      const counts = c.homebrewCounts ?? { cards: 0, features: 0, items: 0, adversaries: 0 };
      await ctx.db.patch("campaigns", campaignId, { homebrewCounts: { ...counts, features: counts.features + 1 } });
      return id;
    });
  const patchRow = (id: Id<"homebrewFeatures">, patch: Record<string, unknown>) => t.run((ctx) => ctx.db.patch("homebrewFeatures", id, patch as never));
  const use = (featureId: string, extra: Record<string, unknown> = {}) =>
    player.mutation(api.combatFeatures.useFeature, { campaignId, characterId: w.characterA, featureId, targetTokenIds: [], choices: [], idempotencyKey: key(), ...extra } as never);
  const drawer = () => player.query(api.combatFeaturesReads.drawer, { campaignId, characterId: w.characterA });
  return { w, t, campaignId, mapId, gm, player, enemy, sheet, edit, seed, patchRow, use, drawer };
}

describe("homebrew feature uses (HB9)", () => {
  allowWorldEmails();

  it("an edited Hope feature costs the new amount, and its name and text show in the drawer under the original id", async () => {
    const a = await arena();
    await a.edit(() => ({ classId: "guardian", subclassId: "stalwart", subclassRank: "foundation", hope: 3, armorMarked: 2 }));
    await a.seed({ key: "frontline-tank", mode: "replace", basedOn: "hope:guardian", source: "hope", name: "Frontline Tank", text: "Spend a Hope to clear 2 Armor Slots.", effects: TANK_EFFECTS });
    const listed = (await a.drawer()).features.find((f) => f.featureId === "hope:guardian")!;
    expect(listed).toMatchObject({ name: "Frontline Tank", text: "Spend a Hope to clear 2 Armor Slots.", automated: true, homebrew: true });
    expect(listed.uses).toEqual([expect.objectContaining({ useId: "main", costs: ["1 Hope"], ready: true })]);
    const r = (await a.use("hope:guardian")) as { status: string };
    expect(r.status).toBe("resolved");
    const after = await a.sheet();
    expect(after.hope).toBe(2);
    expect(after.armorMarked).toBe(0);
  });

  it("a granted feature has a Use button and keeps its own limit through edit, mode switch, archive and restore", async () => {
    const a = await arena();
    await a.edit(() => ({ stress: 2, homebrewFeatures: [SECOND_WIND] }));
    const row = await a.seed({ key: "second-wind", mode: "beside", source: "class", name: "Second Wind", text: "Once per rest, clear a Stress.", effects: secondWind("Second Wind") });
    const listed = (await a.drawer()).features.find((f) => f.featureId === SECOND_WIND)!;
    expect(listed).toMatchObject({ source: "class", name: "Second Wind", how: "action", automated: true, state: "ready", homebrew: true });
    expect(listed.uses).toEqual([expect.objectContaining({ useId: "main", activation: "action", ready: true, limit: expect.any(String) })]);

    expect(((await a.use(SECOND_WIND, { useId: "main" })) as { status: string }).status).toBe("resolved");
    expect((await a.sheet()).stress).toBe(1);
    expect((await a.sheet()).featureUses).toContainEqual({ key: `feat:${SECOND_WIND}`, until: "rest" });
    expect(await fail(a.use(SECOND_WIND, { useId: "main" }))).toBe("FEATURE_EXHAUSTED");

    const exhausted = async () => {
      const f = (await a.drawer()).features.find((x) => x.featureId === SECOND_WIND);
      expect(f?.state).toBe("exhausted");
      expect(await fail(a.use(SECOND_WIND, { useId: "main" }))).toBe("FEATURE_EXHAUSTED");
    };
    // Edit (version 2: a new name and text), the mode switched to replace, archived, then version 1 restored as version 3.
    await a.patchRow(row, { version: 2, name: "Deep Breath", text: "Once per rest, breathe.", effects: secondWind("Deep Breath") });
    await exhausted();
    expect((await a.drawer()).features.find((x) => x.featureId === SECOND_WIND)?.name).toBe("Deep Breath");
    await a.patchRow(row, { version: 3, mode: "replace", basedOn: "class:guardian:unstoppable" });
    await exhausted();
    await a.patchRow(row, { version: 4, mode: "beside", basedOn: undefined, archivedAt: Date.now() });
    await exhausted();
    await a.patchRow(row, { version: 5, archivedAt: undefined, name: "Second Wind", text: "Once per rest, clear a Stress.", effects: secondWind("Second Wind") });
    await exhausted();
    expect((await a.drawer()).features.find((x) => x.featureId === SECOND_WIND)?.name).toBe("Second Wind");
  });

  it("a replaced feature's limit stays on its original id when the copy is edited or set beside", async () => {
    const a = await arena();
    await a.edit(() => ({ classId: "guardian", subclassId: "stalwart", subclassRank: "foundation", hope: 6, armorMarked: 2 }));
    const limited = JSON.stringify({ uses: [{ ...JSON.parse(TANK_EFFECTS).uses[0], limit: { per: "session" } }] });
    const row = await a.seed({ key: "frontline-tank", mode: "replace", basedOn: "hope:guardian", source: "hope", name: "Frontline Tank", text: "Once per session.", effects: limited });
    expect(((await a.use("hope:guardian")) as { status: string }).status).toBe("resolved");
    expect((await a.sheet()).featureUses.map((u) => u.key)).toContain("feat:hope:guardian");
    await a.patchRow(row, { version: 2, text: "Once per session, edited." });
    expect(await fail(a.use("hope:guardian"))).toBe("FEATURE_EXHAUSTED");
    expect((await a.drawer()).features.find((x) => x.featureId === "hope:guardian")).toMatchObject({ text: "Once per session, edited.", state: "exhausted" });
  });

  it("a waiting sanction whose use an edit removed refuses with HOMEBREW_CHANGED, pays nothing and can be declined", async () => {
    const a = await arena();
    await a.edit(() => ({ hope: 3, homebrewFeatures: [JAB] }));
    const row = await a.seed({ key: "jab", mode: "beside", source: "class", name: "Jab", text: "Spend a Hope: Jabbed.", effects: jab("main") });
    const far = await a.enemy("Archer", 9, 10);
    const r = (await a.use(JAB, { useId: "main", mapId: a.mapId, targetTokenIds: [far.tokenId] })) as { status: string; requestId: Id<"combatRequests"> };
    expect(r.status).toBe("pending");
    expect(await a.player.query(api.combatFeaturesReads.pending, { campaignId: a.campaignId })).toEqual([expect.objectContaining({ featureId: JAB, featureName: "Jab" })]);

    // The GM renames the use (its id changes): the waiting approval's use is gone.
    await a.patchRow(row, { version: 2, effects: jab("poke") });
    const sanction = (approve: boolean) => a.gm.mutation(api.combatFeatures.sanction, { campaignId: a.campaignId, requestId: r.requestId, approve, idempotencyKey: key() });
    expect(await fail(sanction(true))).toBe("HOMEBREW_CHANGED");
    expect((await a.sheet()).hope).toBe(3);
    expect(await sanction(false)).toEqual({ status: "declined" });
    expect(await a.player.query(api.combatFeaturesReads.pending, { campaignId: a.campaignId })).toEqual([]);
    // A direct use of the gone use refuses the same way; the new one runs.
    expect(await fail(a.use(JAB, { useId: "main", mapId: a.mapId, targetTokenIds: [far.tokenId] }))).toBe("HOMEBREW_CHANGED");
    expect((await a.drawer()).features.find((x) => x.featureId === JAB)?.uses.map((u) => u.useId)).toEqual(["poke"]);
  });

  it("without homebrew in the campaign the drawer has no Homebrew mark", async () => {
    const a = await arena();
    expect((await a.drawer()).features.every((f) => f.homebrew === undefined)).toBe(true);
  });
});
