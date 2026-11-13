/**
 * dcm-gfi0 (finishes dcm-qxb6; plan lanes-2 wave 10, E6.4, docs/tasks/TASK-LN4-E6.md): the Marked for Death rider on a
 * real weapon attack stamps its assassin and the attacked instance on the D5 effect (`withEffectTarget`), so defeating
 * one marked adversary ends only the mark that names it.
 *
 * Book: Marked for Death (Assassin, HF p.8) "You can have only one adversary Marked for Death at a time. This condition
 * lasts until you take a rest, the current adversary Marked for Death is defeated, or the GM spends a number of Fear
 * equal to your tier to clear it."
 */
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { MARKED_FOR_DEATH_EFFECT } from "../../convex/lib/cardRows";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { handingBack, key } from "./helpers";

const MARKED = "class:assassin:marked-for-death";

/** Ash (A) and Bryn (B), both assassins with a broadsword, on a live map with a running encounter. */
async function arena() {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const players = { [w.characterA]: handingBack(w.as("player"), gm, campaignId), [w.characterB]: handingBack(w.as("otherPlayer"), gm, campaignId) };
  await gm.mutation(api.campaigns.setOption, { campaignId, option: "hopeAndFear", enabled: true });
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const now = Date.now();
  const encounterId = await t.run(async (ctx) => {
    await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
    await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: w.characterB }, side: "pc", x: 7, y: 11, face: Math.PI });
    return await ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
  });
  let order = 0;
  const enemy = (label: string, x: number, y: number) =>
    t.run(async (ctx) => {
      const instanceId = await ctx.db.insert("encounterAdversaries", {
        campaignId,
        encounterId,
        source: { kind: "srd", adversaryId: "bear" },
        label,
        order: order++,
        summoned: false,
        stats: { difficulty: 1, major: 100, severe: 200, hpMax: 10, stressMax: 6 },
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
  const sheet = (id: Id<"characters">) => t.run(async (ctx) => readSheet((await ctx.db.get("characters", id))!.sheet));
  const edit = (id: Id<"characters">, patch: Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", id))!.sheet);
      await saveSheet(ctx, id, { ...s, ...patch });
    });
  const instance = (id: Id<"encounterAdversaries">) => t.run(async (ctx) => (await ctx.db.get("encounterAdversaries", id))!);
  const attack = (characterId: Id<"characters">, target: Id<"combatTokens">, mark: boolean) =>
    players[characterId]!.mutation(api.combatActions.attack, {
      campaignId,
      characterId,
      mapId,
      targetTokenIds: [target],
      slot: "primary",
      modifier: 0,
      experienceIds: [],
      advantage: 0,
      disadvantage: 0,
      help: 0,
      options: [],
      ...(mark ? { riders: [{ source: "feature" as const, id: MARKED, useId: "main", choices: [] }] } : {}),
      idempotencyKey: key(),
    });
  return { w, t, enemy, sheet, edit, instance, attack };
}

describe("dcm-gfi0: the Marked for Death rider names its assassin and target", () => {
  allowWorldEmails();

  it("two assassins mark two adversaries; defeating one ends only the mark that names it", async () => {
    const a = await arena();
    const assassin: Partial<CharacterSheet> = { classId: "assassin", subclassId: "executioners-guild", subclassRank: "foundation", primaryWeaponId: "broadsword", stress: 0, effects: [] };
    await a.edit(a.w.characterA, assassin);
    await a.edit(a.w.characterB, assassin);
    const one = await a.enemy("One", 6, 10);
    const two = await a.enemy("Two", 6, 12);

    const r1 = await a.attack(a.w.characterA, one.tokenId, true);
    expect(r1.status).toBe("resolved");
    const r2 = await a.attack(a.w.characterB, two.tokenId, true);
    expect(r2.status).toBe("resolved");
    const markOf = async (id: Id<"characters">) => (await a.sheet(id)).effects.find((e) => e.id === MARKED_FOR_DEATH_EFFECT);
    expect(await markOf(a.w.characterA)).toMatchObject({ casterId: a.w.characterA, targetInstanceId: one.instanceId });
    expect(await markOf(a.w.characterB)).toMatchObject({ casterId: a.w.characterB, targetInstanceId: two.instanceId });
    // Both adversaries carry the tag: a mark without its instance would end on either one's defeat.
    expect((await a.instance(one.instanceId)).tags).toContain("Marked for Death");
    expect((await a.instance(two.instanceId)).tags).toContain("Marked for Death");

    // Bryn defeats One (one HP left): Ash's mark ends, Bryn's own mark on Two stays.
    await a.t.run(async (ctx) => ctx.db.patch("encounterAdversaries", one.instanceId, { hp: 9 }));
    const r3 = await a.attack(a.w.characterB, one.tokenId, false);
    if (r3.status !== "resolved") throw new Error(r3.status);
    expect((await a.instance(one.instanceId)).defeated).toBe(true);
    expect(await markOf(a.w.characterA)).toBeUndefined();
    expect(await markOf(a.w.characterB)).toMatchObject({ targetInstanceId: two.instanceId });
  });
});
