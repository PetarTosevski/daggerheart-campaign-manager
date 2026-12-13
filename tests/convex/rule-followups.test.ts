/**
 * Tracer CF1 (plan config-close, bead dcm-jh6d.69; docs/tasks/TASK-CF1.md), each in Book and in Manual:
 *
 * - X1 `deathMovePrompt` (CB p.106): the GM's last-HP note when a logged action (a card's Hit Point, Stress overflow into
 *   a Hit Point) marks the PC's last Hit Point, in the action's group.
 * - R3 `hopeFearFromRolls` / S1 `spotlightToGm` (CB p.90, p.100): a follow-up with a roll of its own (Telekinesis' throw,
 *   CB p.329) notes its Fear and hands the spotlight over like a normal roll, on cards and features.
 * - D2 / D4 / D8 notes of a rider on a weapon attack, on a card and after the damage (a `riderPick`).
 * - The D4 note of a rider whose choosers pick their own option (convex/lib/allyPicks.ts).
 *
 * The server's dice are stubbed in order; every value stays within its die.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { StoredRuleModes } from "../../src/lib/rules/registry";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import type { CardEffect, CardUse } from "../../src/lib/domain/card-effects/types";
import type { FeatureEffect } from "../../src/lib/domain/feature-effects/types";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { key } from "./helpers";

const injected = vi.hoisted(() => ({ cards: new Map<string, unknown>(), features: new Map<string, unknown>() }));
vi.mock("../../src/lib/srd/card-effects/index", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/lib/srd/card-effects/index")>();
  return { ...real, cardEffect: (id: string) => (injected.cards.get(id) as CardEffect | undefined) ?? real.cardEffect(id) };
});
vi.mock("../../src/lib/srd/feature-effects/index", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/lib/srd/feature-effects/index")>();
  return { ...real, featureEffect: (id: string) => (injected.features.get(id) as FeatureEffect | undefined) ?? real.featureEffect(id) };
});

const n = (value: number) => ({ kind: "fixed" as const, value });
const ONE_ENEMY = { side: "enemy" as const, range: "far" as const, count: { kind: "one" as const } };
const ATTACK = { kind: "trait" as const, trait: "agility" as const, difficulty: { kind: "target" as const }, attack: true };
const action = (id: string, rest: Partial<CardUse>): CardUse => ({ id, name: id, activation: { kind: "action" }, steps: [], ...rest });
const THROW = action("throw", { roll: ATTACK, targets: ONE_ENEMY, steps: [{ kind: "followUp", roll: ATTACK, targets: ONE_ENEMY, steps: [] }] });

const CARD_ID = "deft-maneuvers";
const CARD: CardEffect = {
  cardId: CARD_ID,
  uses: [
    THROW,
    action("bleed", { steps: [{ kind: "markHp", to: "self", amount: n(1) }] }),
    action("strain", { steps: [{ kind: "markStress", to: "self", amount: n(1) }] }),
    action("strike", { roll: ATTACK, targets: ONE_ENEMY, steps: [{ kind: "damage", to: "targets", when: ["hit"], roll: { kind: "dice", dice: { count: n(1), sides: 4 } }, type: "physical" }] }),
  ],
};
const FEATURE_ID = "subclass:call-of-the-brave:battle-ritual";
const FEATURE: FeatureEffect = { featureId: FEATURE_ID, source: "subclass", owner: "call-of-the-brave", card: "foundation", uses: [THROW] };
/** Riders: 2 Stress on the target on a success; a Hit Point after the damage; each chooser marks a Stress or nothing. */
const RATTLE: CardEffect = {
  cardId: "rage-up",
  uses: [{ id: "main", name: "Rattle", activation: { kind: "rider", trigger: { kind: "whenYouAttack", result: "success" } }, steps: [{ kind: "markStress", to: "targets", when: ["hit"], amount: n(2) }] }],
};
const TWIST: CardEffect = {
  cardId: "not-good-enough",
  uses: [{ id: "main", name: "Twist", activation: { kind: "rider", trigger: { kind: "whenTargetMarksHp" } }, steps: [{ kind: "markStress", to: "triggerSubject", amount: n(2) }] }],
};
const ROUSE: CardEffect = {
  cardId: "rousing-strike",
  uses: [
    {
      id: "main",
      name: "Rouse",
      activation: { kind: "rider", trigger: { kind: "whenYouAttack", result: "success" } },
      steps: [
        {
          kind: "choose",
          id: "rouse",
          label: "Mark a Stress",
          by: { to: "selfAndAllies", pick: { side: "ally", range: "unlimited", count: { kind: "all" }, excludeSelf: true } },
          options: [
            { id: "stress", label: "Mark a Stress", steps: [{ kind: "markStress", to: "chooser", amount: n(1) }] },
            { id: "neither", label: "Neither", steps: [] },
          ],
        },
      ],
    },
  ],
};
for (const c of [CARD, RATTLE, TWIST, ROUSE]) injected.cards.set(c.cardId, c);
injected.features.set(FEATURE_ID, FEATURE);

allowWorldEmails();
afterEach(() => vi.restoreAllMocks());
// The first use loads the whole card and feature runner; on a loaded host that takes longer than the default 15 s.
vi.setConfig({ testTimeout: 60_000 });

/** The server's dice show `values` in turn, then repeat. */
function dice(...values: number[]) {
  let i = 0;
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView | null>(buf: T): T => {
    if (buf instanceof Uint32Array) buf.fill(values[i++ % values.length]! - 1);
    return buf;
  });
}

const LAST_HP = "Ash marked their last HP: their death move is made at the table.";
const FULL = "Bandit: Stress full, mark 1 HP?";

/** A live map with Ash and Bryn, a running encounter with a Bandit (1 Stress slot) and a Brute, the campaign's modes. */
async function arena(modes: StoredRuleModes = {}, loadout: string[] = [CARD_ID]) {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const player = w.as("player");
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const now = Date.now();
  const edit = (id: Id<"characters">, patch: (s: CharacterSheet) => Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", id))!.sheet);
      await saveSheet(ctx, id, { ...s, ...patch(s) });
    });
  const ids = await t.run(async (ctx) => {
    await ctx.db.patch("campaigns", campaignId, { ruleModes: modes });
    const token = { campaignId, mapId, size: 1, light: "none" as const, revealedTo: [] };
    const ash = await ctx.db.insert("combatTokens", { ...token, ref: { kind: "pc", characterId: w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
    const bryn = await ctx.db.insert("combatTokens", { ...token, ref: { kind: "pc", characterId: w.characterB }, side: "pc", x: 5, y: 12, face: 0 });
    const encounterId = await ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
    const enemy = async (label: string, y: number, order: number) => {
      const instanceId = await ctx.db.insert("encounterAdversaries", {
        campaignId,
        encounterId,
        source: { kind: "srd", adversaryId: "bear" },
        label,
        order,
        summoned: false,
        stats: { difficulty: 1, major: 100, severe: 200, hpMax: 5, stressMax: 1 },
        hp: 0,
        stress: 0,
        defeated: false,
        conditions: [],
        tags: [],
        spotlights: 0,
        spotlightTurn: 0,
        updatedAt: now,
      });
      const tokenId = await ctx.db.insert("combatTokens", { ...token, ref: { kind: "adversary", adversaryId: instanceId }, side: "enemy", x: 6, y, face: Math.PI });
      return { instanceId, tokenId };
    };
    return { ash, bryn, bandit: await enemy("Bandit", 10, 0), brute: await enemy("Brute", 11, 1) };
  });
  await edit(w.characterA, () => ({ classId: "warrior", subclassId: "call-of-the-brave", subclassRank: "foundation", hp: 0, stress: 0, hope: 2, domainCards: { owned: loadout, loadout } }) as Partial<CharacterSheet>);
  const rows = () => t.run((ctx) => ctx.db.query("actionLog").withIndex("by_campaign_at", (q) => q.eq("campaignId", campaignId)).collect());
  const notes = async () => (await rows()).filter((r) => r.kind === "rule" && r.undoneAt === undefined);
  const groupOf = async (entryId: Id<"actionLog">) => (await t.run((ctx) => ctx.db.get("actionLog", entryId)))!.groupId;
  const sheet = (id: Id<"characters">) => t.run(async (ctx) => readSheet((await ctx.db.get("characters", id))!.sheet));
  const instance = (id: Id<"encounterAdversaries">) => t.run(async (ctx) => (await ctx.db.get("encounterAdversaries", id))!);
  const spotlight = () => t.run((ctx) => ctx.db.query("combatSpotlight").withIndex("by_campaign", (q) => q.eq("campaignId", campaignId)).first());
  const riders = (id: string) => [{ source: "card" as const, id, choices: [] }];
  const card = async (spell: string, targetTokenIds: Id<"combatTokens">[], extra: { followUp?: Id<"combatTokens">; rider?: string } = {}) => {
    const r = await player.mutation(api.combatCards.useCard, {
      campaignId,
      characterId: w.characterA,
      mapId,
      cardId: CARD_ID,
      spell,
      targetTokenIds,
      choices: extra.followUp ? [{ id: "followUp", value: [extra.followUp] }] : [],
      ...(extra.rider ? { riders: riders(extra.rider) } : {}),
      idempotencyKey: key(),
    });
    if (r.status !== "resolved") throw new Error(`expected a resolved card use, got ${r.status}`);
    return r;
  };
  const feature = async (targetTokenIds: Id<"combatTokens">[], followUp: Id<"combatTokens">) => {
    const r = await player.mutation(api.combatFeatures.useFeature, { campaignId, characterId: w.characterA, mapId, featureId: FEATURE_ID, useId: "throw", targetTokenIds, choices: [{ id: "followUp", value: [followUp] }], idempotencyKey: key() });
    if (r.status !== "resolved") throw new Error(`expected a resolved feature use, got ${r.status}`);
    return r;
  };
  const attack = async (rider: string) => {
    const r = await player.mutation(api.combatActions.attack, {
      campaignId,
      characterId: w.characterA,
      mapId,
      targetTokenIds: [ids.bandit.tokenId],
      slot: "primary",
      modifier: 0,
      experienceIds: [],
      advantage: 0,
      disadvantage: 0,
      help: 0,
      options: [],
      riders: riders(rider),
      idempotencyKey: key(),
    });
    if (r.status !== "resolved") throw new Error(`expected a resolved attack, got ${r.status}`);
    return r;
  };
  const undo = (entryId: Id<"actionLog">) => gm.mutation(api.actionLog.undo, { entryId, idempotencyKey: key() });
  return { w, t, campaignId, gm, player, ...ids, edit, notes, groupOf, sheet, instance, spotlight, card, feature, attack, undo };
}
const lines = (notes: { ruleId?: string; summary: string }[]) => notes.map((x) => [x.ruleId, x.summary]);

describe("X1 last-HP note on logged actions (CB p.106)", () => {
  it("Book: a card that marks the last Hit Point posts no note", async () => {
    const a = await arena();
    await a.edit(a.w.characterA, (s) => ({ hp: s.hpMax - 1 }));
    await a.card("bleed", []);
    expect(await a.notes()).toEqual([]);
  });

  it("Manual: one GM note in the use's group, on the last Hit Point only; undone with the use", async () => {
    const a = await arena({ deathMovePrompt: "manual" });
    await a.edit(a.w.characterA, (s) => ({ hp: s.hpMax - 2 }));
    await a.card("bleed", []);
    expect(await a.notes()).toEqual([]);
    const r = await a.card("bleed", []);
    const notes = await a.notes();
    expect(lines(notes)).toEqual([["deathMovePrompt", LAST_HP]]);
    expect(notes[0]).toMatchObject({ visibility: "gm", groupId: await a.groupOf(r.entryId) });
    await a.undo(r.entryId);
    expect(await a.notes()).toEqual([]);
  });

  it("Manual: Stress past a full track that marks the last Hit Point (CB p.92) is noted too", async () => {
    const a = await arena({ deathMovePrompt: "manual" });
    await a.edit(a.w.characterA, (s) => ({ hp: s.hpMax - 1, stress: s.stressMax }));
    await a.card("strain", []);
    expect(lines(await a.notes())).toEqual([["deathMovePrompt", LAST_HP]]);
  });
});

describe("R3 / S1 on a follow-up's own roll (CB p.90, p.100)", () => {
  // The use's roll: Hope 10, Fear 3. The follow-up: Hope 3, Fear 10 (both beat Difficulty 1).
  const FEAR_ON_FOLLOW_UP = [10, 3, 3, 10];

  for (const path of ["card", "feature"] as const) {
    const use = (a: Awaited<ReturnType<typeof arena>>) =>
      path === "card" ? a.card("throw", [a.bandit.tokenId], { followUp: a.brute.tokenId }) : a.feature([a.bandit.tokenId], a.brute.tokenId);

    it(`Book (${path}): the follow-up's Fear is gained and the spotlight goes to the GM; undo hands it back`, async () => {
      const a = await arena();
      dice(...FEAR_ON_FOLLOW_UP);
      const r = await use(a);
      expect(r.fearDelta).toBe(1);
      expect(await a.notes()).toEqual([]);
      expect(await a.spotlight()).toMatchObject({ holder: { kind: "gm" }, reason: "rollWithFear", rollBy: a.w.characterA });
      await a.undo(r.entryId);
      expect((await a.spotlight())?.holder.kind).not.toBe("gm");
    });

    it(`Manual (${path}): the GM is asked for the Fear and the spotlight, in the use's group`, async () => {
      const a = await arena({ hopeFearFromRolls: "manual", spotlightToGm: "manual" });
      dice(...FEAR_ON_FOLLOW_UP);
      const r = await use(a);
      expect(r.fearDelta).toBe(0);
      const notes = await a.notes();
      expect(lines(notes)).toEqual([
        ["spotlightToGm", "Ash rolled with Fear: take the spotlight?"],
        ["hopeFearFromRolls", "Ash rolled with Fear: gain 1 Fear?"],
      ]);
      const groupId = await a.groupOf(r.entryId);
      expect(notes.every((x) => x.groupId === groupId)).toBe(true);
      expect((await a.spotlight())?.holder.kind).not.toBe("gm");
    });
  }

  it("Manual: two rolls with Fear note each Fear, and ask for the spotlight once", async () => {
    const a = await arena({ hopeFearFromRolls: "manual", spotlightToGm: "manual" });
    dice(3, 10);
    await a.card("throw", [a.bandit.tokenId], { followUp: a.brute.tokenId });
    expect((await a.notes()).map((x) => x.ruleId)).toEqual(["spotlightToGm", "hopeFearFromRolls", "hopeFearFromRolls"]);
  });

  it("the Spotlight Tracker still takes one action token for the use", async () => {
    const a = await arena({ spotlightTracker: true });
    dice(10, 3);
    await a.card("throw", [a.bandit.tokenId], { followUp: a.brute.tokenId });
    expect((await a.notes()).filter((x) => x.ruleId === "spotlightTracker")).toHaveLength(1);
  });
});

describe("riders post their Manual notes (D4 CB p.92, D8 CB p.208)", () => {
  // Hope 10, Fear 3 (a success with Hope), then the damage.
  const HIT = [10, 3, 4];

  it("Book: a rider's 2 Stress on a 1-slot track marks 1 HP; no note", async () => {
    const a = await arena({}, ["rage-up"]);
    dice(...HIT);
    await a.attack("rage-up");
    expect(await a.instance(a.bandit.instanceId)).toMatchObject({ stress: 1, hp: 2 });
    expect(await a.notes()).toEqual([]);
  });

  it("Manual on a weapon attack: no HP from the Stress; the note joins the attack's group", async () => {
    const a = await arena({ stressOverflow: "manual" }, ["rage-up"]);
    dice(...HIT);
    const r = await a.attack("rage-up");
    expect(await a.instance(a.bandit.instanceId)).toMatchObject({ stress: 1, hp: 1 });
    const notes = await a.notes();
    expect(lines(notes)).toEqual([["stressOverflow", FULL]]);
    expect(notes[0]!.groupId).toBe(await a.groupOf(r.entryId));
  });

  it("Manual on a card: the same note, in the card's group; undo takes it back", async () => {
    const a = await arena({ stressOverflow: "manual" }, [CARD_ID, "rage-up"]);
    dice(...HIT);
    const r = await a.card("strike", [a.bandit.tokenId], { rider: "rage-up" });
    expect(await a.instance(a.bandit.instanceId)).toMatchObject({ stress: 1, hp: 1 });
    const notes = await a.notes();
    expect(lines(notes)).toEqual([["stressOverflow", FULL]]);
    expect(notes[0]!.groupId).toBe(await a.groupOf(r.entryId));
    await a.undo(r.entryId);
    expect(await a.notes()).toEqual([]);
  });

  it("D8: a rider that marks the last HP defeats in Book; in Manual it stays up with the note", async () => {
    for (const manual of [false, true]) {
      // The Bandit has 2 HP left: the attack marks 1, the rider's Stress overflow (Book) the last.
      const a = await arena(manual ? { adversaryDefeated: "manual" } : {}, ["rage-up"]);
      await a.t.run((ctx) => ctx.db.patch("encounterAdversaries", a.bandit.instanceId, { hp: 3 }));
      dice(...HIT);
      await a.attack("rage-up");
      expect(await a.instance(a.bandit.instanceId)).toMatchObject({ hp: 5, defeated: !manual });
      expect(lines(await a.notes())).toEqual(manual ? [["adversaryDefeated", "Bandit marked its last HP: defeated?"]] : []);
    }
  });

  it("a rider used after the damage (riderPick) posts its note in the attack's group", async () => {
    const a = await arena({ stressOverflow: "manual" }, ["not-good-enough"]);
    dice(...HIT);
    const r = await a.player.mutation(api.combatActions.attack, {
      campaignId: a.campaignId,
      characterId: a.w.characterA,
      mapId: (await a.t.run((ctx) => ctx.db.get("combatTokens", a.ash)))!.mapId,
      targetTokenIds: [a.bandit.tokenId],
      slot: "primary",
      modifier: 0,
      experienceIds: [],
      advantage: 0,
      disadvantage: 0,
      help: 0,
      options: [],
      idempotencyKey: key(),
    });
    if (r.status !== "resolved") throw new Error("expected resolved");
    expect(r.riderPicks).toHaveLength(1);
    expect(await a.notes()).toEqual([]);
    await a.player.mutation(api.combatActions.riderPick, { campaignId: a.campaignId, requestId: r.riderPicks![0]!.requestId, choice: { kind: "use", tokenId: a.bandit.tokenId }, idempotencyKey: key() });
    const notes = await a.notes();
    expect(lines(notes)).toEqual([["stressOverflow", FULL]]);
    expect(notes[0]!.groupId).toBe(await a.groupOf(r.entryId));
  });
});

describe("a rider with ally picks (convex/lib/allyPicks.ts)", () => {
  /** Ash's hit with Rouse; Bryn's Stress is full and she picks the Stress. */
  async function rouse(modes: StoredRuleModes) {
    const a = await arena(modes, ["rousing-strike"]);
    await a.edit(a.w.characterB, (s) => ({ hp: 0, stress: s.stressMax }));
    dice(10, 3, 4);
    const r = await a.attack("rousing-strike");
    const requestId = r.allyPicks![0]!.requestId;
    await a.player.mutation(api.allyPicks.send, { campaignId: a.campaignId, requestId, drop: [], idempotencyKey: key() });
    const answer = (chooserId: string, option: string) => a.gm.mutation(api.allyPicks.answer, { campaignId: a.campaignId, requestId, stepId: "rouse", chooserId, options: [option], idempotencyKey: key() });
    await answer(a.ash, "neither");
    expect(await answer(a.bryn, "stress")).toEqual({ status: "resolved" });
    return { a, r, bryn: await a.sheet(a.w.characterB) };
  }

  it("Book: the ally's overflowing Stress marks 1 HP; no note", async () => {
    const { a, bryn } = await rouse({});
    expect(bryn.hp).toBe(1);
    expect(await a.notes()).toEqual([]);
  });

  it("Manual: no HP; the GM's note names the ally, in the attack's group", async () => {
    const { a, r, bryn } = await rouse({ stressOverflow: "manual" });
    expect(bryn.hp).toBe(0);
    const notes = await a.notes();
    expect(lines(notes)).toEqual([["stressOverflow", `${bryn.name}: Stress full, mark 1 HP?`]]);
    expect(notes[0]!.groupId).toBe(await a.groupOf(r.entryId));
  });
});
