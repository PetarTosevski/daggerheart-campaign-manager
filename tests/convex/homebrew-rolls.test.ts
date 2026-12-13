// Plan homebrew HB10: Duality and damage rolls, the Combat Map HUD and the party summary read numbers from the campaign's
// version (docs/tasks/TASK-HB10.md). Rows are seeded straight into the homebrew tables (the editors are HB6 / HB12 /
// HB13's), and the campaign's counts raised as `insertHomebrew` would.
//
// Expected values: the world's Ash is a level-1 warrior (Agility 2) with a tier-1 armor; equipped with a Broadsword
// ("d8 phy", CB p.122). Combat Training (CB p.48): "When you deal physical damage, you gain
// a bonus to your damage roll equal to your level" (+1 here), so a magic weapon's damage roll goes without it.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { getArmor } from "../../src/lib/srd/index";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { key } from "./helpers";

const fixed = (value: number) => ({ kind: "fixed", value });
const passive = (mods: object[]) => JSON.stringify({ uses: [{ id: "main", name: "Main", activation: { kind: "passive" }, mods, steps: [] }] });

/** The granted feature's id (`homebrewFeatureId("ancestry", "keen-eyes")`). */
const KEEN_EYES = "ancestry:homebrew:keen-eyes";

/** Turns the `homebrew` switch on for everyone (it defaults to Only me). */
async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

const base = (campaignId: Id<"campaigns">, rowKey: string, mode: "replace" | "beside", basedOn?: string) => {
  const now = Date.now();
  return { campaignId, key: rowKey, mode, ...(basedOn ? { basedOn } : {}), schemaVersion: 1, version: 1, createdAt: now, updatedAt: now };
};

const COUNT = { homebrewFeatures: "features", homebrewItems: "items" } as const;

async function setup() {
  const w = await buildWorld();
  await switchOn(w);
  const { t, campaignId } = w;
  const player = w.as("player");
  const edit = (patch: (s: CharacterSheet) => Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
      await saveSheet(ctx, w.characterA, { ...s, ...patch(s) });
    });
  const sheet = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", w.characterA))!.sheet));
  /** Seeds a row in `table` and counts it (as `insertHomebrew` would). */
  const seed = (table: keyof typeof COUNT, row: Record<string, unknown>) =>
    t.run(async (ctx) => {
      await ctx.db.insert(table, { ...row, campaignId } as never);
      const c = (await ctx.db.get("campaigns", campaignId))!;
      const counts = c.homebrewCounts ?? { cards: 0, features: 0, items: 0, adversaries: 0 };
      await ctx.db.patch("campaigns", campaignId, { homebrewCounts: { ...counts, [COUNT[table]]: counts[COUNT[table]] + 1 } });
    });
  const hud = () => player.query(api.combatHud.sheet, { characterId: w.characterA });
  /** An Agility action roll with typed-in dice (Hope 6, Fear 3). */
  const agilityRoll = () =>
    player.mutation(api.rolls.manualRoll, {
      characterId: w.characterA,
      values: [6, 3],
      roll: { kind: "action", trait: "agility", modifier: 0, experienceIds: [], advantage: 0, disadvantage: 0, help: 0, attack: false, options: [] },
      idempotencyKey: key(),
    });
  /** A primary weapon damage roll with one typed-in die (5). */
  const weaponDamage = () =>
    player.mutation(api.rolls.manualRoll, {
      characterId: w.characterA,
      values: [5],
      roll: { kind: "damage", source: { kind: "weapon", slot: "primary" }, critical: false, modifier: 0, options: [] },
      idempotencyKey: key(),
    });
  return { w, t, campaignId, player, edit, sheet, seed, hud, agilityRoll, weaponDamage };
}

const weaponRow = (campaignId: Id<"campaigns">, rowKey: string, mode: "replace" | "beside", damageType: "physical" | "magic", basedOn?: string) => ({
  ...base(campaignId, rowKey, mode, basedOn),
  kind: "weapon",
  name: damageType === "magic" ? "Starsword" : "Ironsword",
  slot: "primary",
  category: damageType,
  tier: 1,
  trait: "agility",
  range: "Melee",
  damage: damageType === "magic" ? "d8 mag" : "d8 phy",
  damageType,
  burden: "one-handed",
  feature: null,
});

describe("homebrew rolls and HUD numbers (plan homebrew HB10)", { timeout: 60_000 }, () => {
  allowWorldEmails();

  it("an edited passive changes the roll's modifier and the HUD's Evasion and thresholds", async () => {
    const s = await setup();
    await s.edit(() => ({ homebrewFeatures: [KEEN_EYES] }));
    const before = await s.hud();
    const plain = await s.agilityRoll();
    expect(plain.roll.total).toBe(6 + 3 + 2);

    await s.seed("homebrewFeatures", {
      ...base(s.campaignId, "keen-eyes", "beside"),
      source: "ancestry",
      name: "Keen Eyes",
      text: "+2 Evasion, +3 to your damage thresholds and +1 Agility.",
      effects: passive([
        { kind: "stat", stat: "evasion", delta: fixed(2) },
        { kind: "stat", stat: "majorThreshold", delta: fixed(3) },
        { kind: "stat", stat: "severeThreshold", delta: fixed(3) },
        { kind: "trait", trait: "agility", delta: fixed(1) },
      ]),
    });
    const after = await s.hud();
    expect(after.evasion - before.evasion).toBe(2);
    expect(after.thresholds).toEqual({ major: before.thresholds.major + 3, severe: before.thresholds.severe + 3 });
    const boosted = await s.agilityRoll();
    expect(boosted.roll.total).toBe(6 + 3 + 3);
  });

  it("a homebrew weapon's damage type decides physical or magic", async () => {
    const s = await setup();
    await s.edit(() => ({ primaryWeaponId: "broadsword" }));
    // The book's Broadsword: physical, so Combat Training adds the level.
    expect((await s.weaponDamage()).roll.total).toBe(5 + 1);

    // The campaign's Broadsword is a magic weapon: no Combat Training.
    await s.seed("homebrewItems", weaponRow(s.campaignId, "broadsword", "replace", "magic", "broadsword"));
    expect((await s.weaponDamage()).roll.total).toBe(5);

    // A beside weapon rolls its own dice (it was refused before HB10), physical again.
    await s.seed("homebrewItems", weaponRow(s.campaignId, "ironsword", "beside", "physical"));
    await s.edit(() => ({ primaryWeaponId: "hb-ironsword" }));
    const beside = await s.weaponDamage();
    expect(beside.roll.total).toBe(5 + 1);
    expect(beside.roll.dice.map((d) => d.sides)).toEqual([8]);
  });

  it("a lowered Armor Score clamps the marked slots on the HUD and the party summary, never on the sheet", async () => {
    const s = await setup();
    const armorId = (await s.sheet()).armorId!;
    await s.edit(() => ({ armorMarked: 3 }));
    const card = async () => (await s.player.query(api.charactersReads.partySummary, { campaignId: s.campaignId })).find((m) => m._id === s.w.characterA)!;
    expect((await card()).sheet.armorMarked).toBe(3);
    const before = (await s.hud()).trackers.armor;
    expect(before.marked).toBe(3);
    // What the armor's own score does not give (a passive or the armor's feature): kept under the copy.
    const bonus = before.max - getArmor(armorId)!.baseScore;

    await s.seed("homebrewItems", { ...base(s.campaignId, "thin-armor", "replace", armorId), kind: "armor", name: "Thin Armor", tier: 1, baseThresholds: { major: 5, severe: 11 }, baseScore: 0, feature: null });
    const lowered = bonus;
    expect(lowered).toBeLessThan(3);
    expect((await card()).sheet.armorMarked).toBe(lowered);
    expect((await s.hud()).trackers.armor).toEqual({ marked: lowered, max: lowered });
    expect((await s.sheet()).armorMarked).toBe(3);
  });

  it("without homebrew the party summary reads and sends what it did", async () => {
    const s = await setup();
    await s.edit(() => ({ armorMarked: 2 }));
    const summary = await s.player.query(api.charactersReads.partySummary, { campaignId: s.campaignId });
    const full = await s.player.query(api.charactersReads.listByCampaign, { campaignId: s.campaignId });
    for (const m of summary) expect(m.sheet.armorMarked).toBe(full.find((c) => c._id === m._id)!.sheet.armorMarked);
  });
});
