// Plan homebrew HB17 (Q4 a): the 13 features that run on built-in code. When the campaign's replacing copy has steps of
// its own, the built-in part is off: the D5 panel refuses the feature, the dice box adds no old option or prompt, the
// session start gives no Luckbringer Hope or moon die and a roll places no Tide token. A text-only copy keeps it; going
// back to the original (archive) switches it on again; what the built-in version left on a sheet stays until its end.
// Rows are seeded straight into `homebrewFeatures` (the editor's effects write is HB12's file). docs/tasks/TASK-HB17.md.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { featureEffect } from "../../src/lib/srd/feature-effects";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { errorCode, key } from "./helpers";

const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

/** New steps for any of the 13: gain a Hope (nothing the built-in code does). */
const OWN_STEPS = JSON.stringify({
  uses: [{ id: "main", name: "Homebrew", activation: { kind: "action" }, targets: { side: "self", range: "unlimited", count: { kind: "one" } }, steps: [{ kind: "gainHope", to: "self", amount: { kind: "fixed", value: 1 } }] }],
});

async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

async function setup() {
  const w = await buildWorld();
  await switchOn(w);
  const { t, campaignId } = w;
  // Moon (Lunar Phases) and the Witch are Hope & Fear content.
  await t.run(async (ctx) => {
    const c = (await ctx.db.get("campaigns", campaignId))!;
    await ctx.db.patch("campaigns", campaignId, { options: { ...c.options, hopeAndFear: true } });
  });
  const gm = w.as("gm");
  const now = Date.now();
  const sheet = (id: Id<"characters">) => t.run(async (ctx) => readSheet((await ctx.db.get("characters", id))!.sheet));
  const edit = (id: Id<"characters">, patch: Partial<CharacterSheet>) =>
    t.run(async (ctx) => saveSheet(ctx, id, { ...readSheet((await ctx.db.get("characters", id))!.sheet), ...patch }));
  /** A replacing copy of `basedOn`: the book's steps (`"book"`, a text-only edit) or its own. */
  const copy = (basedOn: string, steps: "book" | "own") =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert("homebrewFeatures", {
        campaignId,
        key: basedOn.replace(/[^a-z]+/g, "-"),
        mode: "replace",
        basedOn,
        source: basedOn.split(":")[0],
        name: "Homebrew",
        text: "Homebrew words.",
        effects: steps === "book" ? JSON.stringify(featureEffect(basedOn)) : OWN_STEPS,
        schemaVersion: 1,
        version: 1,
        createdAt: now,
        updatedAt: now,
      } as never);
      const c = (await ctx.db.get("campaigns", campaignId))!;
      const counts = c.homebrewCounts ?? { cards: 0, features: 0, items: 0, adversaries: 0 };
      await ctx.db.patch("campaigns", campaignId, { homebrewCounts: { ...counts, features: counts.features + 1 } });
      return id;
    });
  const patchRow = (id: Id<"homebrewFeatures">, patch: Record<string, unknown>) => t.run((ctx) => ctx.db.patch("homebrewFeatures", id, patch as never));
  return { w, t, gm, campaignId, sheet, edit, copy, patchRow };
}

describe("homebrew built-in features (HB17)", () => {
  allowWorldEmails();

  it("Rally: the D5 action refuses with its own steps, runs with a text-only copy, and again after archiving", async () => {
    const { w, gm, sheet, edit, copy, patchRow } = await setup();
    const a = w.characterA;
    await edit(a, { classId: "bard", heldDice: [], stress: 2 });
    const rally = () => fail(gm.mutation(api.classFeatures.use, { characterId: a, featureKey: "rally", params: {}, idempotencyKey: key() }));

    const row = await copy("class:bard:rally", "book");
    expect(await rally()).toBe("ok");
    expect((await sheet(a)).heldDice.map((d) => d.kind)).toEqual(["rally"]);

    await patchRow(row, { effects: OWN_STEPS, version: 2 });
    await edit(a, { featureUses: [] });
    expect(await rally()).toBe("CLASS_FEATURE_RULE");
    // The die the built-in version gave stays and is still spent.
    expect(await fail(gm.mutation(api.classFeatures.use, { characterId: a, featureKey: "rallyDieStress", params: {}, idempotencyKey: key() }))).toBe("ok");
    expect((await sheet(a)).heldDice).toEqual([]);

    // Going back to the original switches the built-in part on again.
    await patchRow(row, { archivedAt: Date.now(), version: 3 });
    expect(await rally()).toBe("ok");
  });

  it("session start: no Luckbringer Hope, no moon die and no Rally Die with their own steps; both with text-only copies", async () => {
    const { w, gm, campaignId, sheet, edit, copy, patchRow } = await setup();
    const [a, b] = [w.characterA, w.characterB];
    const reset = async () => {
      await edit(a, { classId: "bard", ancestry: { kind: "single", id: "halfling" }, hope: 0, heldDice: [] });
      await edit(b, { classId: "witch", subclassId: "moon", subclassRank: "mastery", hope: 0, sessionFeatures: undefined });
    };
    await reset();
    const luck = await copy("ancestry:halfling:luckbringer", "own");
    const lunar = await copy("subclass:moon:lunar-phases", "own");
    await gm.mutation(api.sessions.start, { campaignId, idempotencyKey: key() });
    expect((await sheet(a)).hope).toBe(0);
    expect((await sheet(b)).hope).toBe(0);
    expect((await sheet(b)).sessionFeatures?.moonDie).toBeUndefined();
    expect((await sheet(a)).heldDice).toEqual([]);

    await gm.mutation(api.sessions.end, { campaignId, idempotencyKey: key() });
    await reset();
    await patchRow(luck, { effects: JSON.stringify(featureEffect("ancestry:halfling:luckbringer")), version: 2 });
    await patchRow(lunar, { effects: JSON.stringify(featureEffect("subclass:moon:lunar-phases")), version: 2 });
    await gm.mutation(api.sessions.start, { campaignId, idempotencyKey: key() });
    expect((await sheet(a)).hope).toBe(1);
    expect((await sheet(b)).hope).toBe(1);
    expect((await sheet(b)).sessionFeatures?.moonDie).toBeGreaterThanOrEqual(1);
  });

  it("Lunar Phases: the sheet's bump refuses with its own steps; the placed die ends with the session", async () => {
    const { w, gm, campaignId, sheet, edit, copy } = await setup();
    const b = w.characterB;
    await edit(b, { classId: "witch", subclassId: "moon", subclassRank: "mastery", hope: 3, featureUses: [], sessionFeatures: { moonDie: 3 } });
    await copy("subclass:moon:lunar-phases", "own");
    expect(await fail(gm.mutation(api.sessionFeatures.bumpMoonDie, { characterId: b, idempotencyKey: key() }))).toBe("CLASS_FEATURE_RULE");
    expect((await sheet(b)).sessionFeatures?.moonDie).toBe(3);
    await gm.mutation(api.sessions.end, { campaignId, idempotencyKey: key() });
    expect((await sheet(b)).sessionFeatures?.moonDie).toBeUndefined();
  });

  it("Unstoppable: a damage roll adds no old die value; Strange Patterns: no old prompt", async () => {
    const { w, gm, sheet, edit, copy } = await setup();
    const a = w.characterA;
    const d6 = { source: { kind: "dice" as const, dice: [{ count: 1, sides: 6 }] }, critical: false, modifier: 0, options: [] };
    const damage = async () => (await gm.mutation(api.rolls.manualRoll, { characterId: a, roll: { ...d6, kind: "damage" }, values: [4], idempotencyKey: key() })).roll.total;

    await edit(a, { classId: "guardian", classState: { unstoppable: { value: 3, max: 4 } } });
    expect(await damage()).toBe(7);
    await copy("class:guardian:unstoppable", "own");
    expect(await damage()).toBe(4);
    expect((await sheet(a)).classState.unstoppable).toEqual({ value: 3, max: 4 });

    await edit(a, { classId: "wizard", classState: { strangeNumber: 8 } });
    const action = { kind: "action" as const, trait: "agility" as const, modifier: 0, experienceIds: [], advantage: 0, disadvantage: 0, help: 0, attack: false, options: [] };
    const prompts = async () => {
      const result = await gm.mutation(api.rolls.manualRoll, { characterId: a, roll: action, values: [8, 3], idempotencyKey: key() });
      return (result as unknown as { prompts: { key: string }[] }).prompts.map((p) => p.key);
    };
    expect(await prompts()).toContain("strangePatterns");
    await copy("class:wizard:strange-patterns", "own");
    expect(await prompts()).not.toContain("strangePatterns");
  });

  it("without homebrew the D5 features and session start behave as before", async () => {
    const { w, gm, campaignId, sheet, edit } = await setup();
    await edit(w.characterA, { classId: "bard", ancestry: { kind: "single", id: "halfling" }, hope: 0, heldDice: [] });
    expect(await fail(gm.mutation(api.classFeatures.use, { characterId: w.characterA, featureKey: "rally", params: {}, idempotencyKey: key() }))).toBe("ok");
    await edit(w.characterB, { hope: 0 });
    await gm.mutation(api.sessions.start, { campaignId, idempotencyKey: key() });
    expect((await sheet(w.characterB)).hope).toBe(1);
  });
});
