/**
 * House rule `multiclassSpellcast` (dcm-jh6d.72, docs/tasks/TASK-RULES-MCS.md) on a server Spellcast Roll: a Guardian
 * (Stalwart: no Spellcast trait) multiclassed into the Wizard's School of Knowledge picked Strength. Bolt Beacon's
 * Spellcast Roll (combatCards.useCard → cardRunner `cardActor` → `effectiveSpellcast`) adds Knowledge on Book (the pick
 * resolves as the new subclass's), Strength on Any trait and half the Strength, rounded down, on Any trait, halved.
 */
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { key } from "./helpers";

async function arena() {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const player = w.as("player");
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const now = Date.now();
  const bandit = await t.run(async (ctx) => {
    await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
    const encounterId = await ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 1, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
    const instanceId = await ctx.db.insert("encounterAdversaries", {
      campaignId,
      encounterId,
      source: { kind: "srd", adversaryId: "bear" },
      label: "Bandit",
      order: 0,
      summoned: false,
      stats: { difficulty: 1, major: 100, severe: 200, hpMax: 50, stressMax: 3 },
      hp: 0,
      stress: 0,
      defeated: false,
      conditions: [],
      tags: [],
      spotlights: 0,
      spotlightTurn: 0,
      updatedAt: now,
    });
    return ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "adversary", adversaryId: instanceId }, side: "enemy", x: 6, y: 10, face: Math.PI });
  });
  const edit = (patch: (s: CharacterSheet) => Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
      await saveSheet(ctx, w.characterA, { ...s, ...patch(s) });
    });
  const setMode = (value: "book" | "anyTrait" | "anyTraitHalved") => gm.mutation(api.ruleSettings.set, { campaignId, change: { key: "multiclassSpellcast", value } });
  /** Bolt Beacon's Spellcast Roll modifier (Hope topped up first; the GM hands the spotlight back between uses). */
  const spellcastModifier = async (): Promise<number> => {
    await edit(() => ({ hope: 4 }));
    await gm.mutation(api.combatSpotlight.handToParty, { campaignId, idempotencyKey: key() });
    const r = await player.mutation(api.combatCards.useCard, { campaignId, characterId: w.characterA, mapId, cardId: "bolt-beacon", targetTokenIds: [bandit as Id<"combatTokens">], choices: [], idempotencyKey: key() });
    if (r.status !== "resolved") throw new Error(`expected a resolved use, got ${r.status}`);
    return r.roll!.modifier;
  };
  return { edit, setMode, spellcastModifier };
}

describe("house rule multiclassSpellcast on a server Spellcast Roll", () => {
  allowWorldEmails();

  it("Book uses the new subclass's trait; Any trait the pick; Any trait, halved half the pick, rounded down", async () => {
    const a = await arena();
    await a.edit((s) => ({
      level: 5,
      classId: "guardian",
      subclassId: "stalwart",
      multiclass: { classId: "wizard", domainId: "codex", subclassId: "school-of-knowledge", spellcastTrait: "strength" },
      traits: { ...s.traits, strength: 3, knowledge: -1 },
      effects: [],
      domainCards: { owned: ["bolt-beacon"], loadout: ["bolt-beacon"] },
    }));
    expect(await a.spellcastModifier()).toBe(-1);
    await a.setMode("anyTrait");
    expect(await a.spellcastModifier()).toBe(3);
    await a.setMode("anyTraitHalved");
    expect(await a.spellcastModifier()).toBe(1);
    // −1 halved is −1 (Math.floor), not 0.
    await a.edit((s) => ({ traits: { ...s.traits, strength: -1 } }));
    expect(await a.spellcastModifier()).toBe(-1);
    // The new subclass's own trait is never halved.
    await a.edit((s) => ({ multiclass: { ...s.multiclass!, spellcastTrait: "knowledge" }, traits: { ...s.traits, knowledge: 3 } }));
    expect(await a.spellcastModifier()).toBe(3);
  });
});
