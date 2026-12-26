// Plan homebrew HB13: weapons, armor, loot and consumables. The GM copies a book item (loot and consumables from the
// LT1 list) or makes one from scratch, edits one field at a time (damage read with the engine's parser, ranges from
// the SRD types), switches the mode, archives, restores and brings back a version; characters equip homebrew gear
// under the normal rules and keep it equipped through an edit or an archive; an item's feature with effect data runs
// as a feature use; a second campaign keeps the book. Role checks: tests/convex/authz/homebrew-items.entries.ts.
// docs/tasks/TASK-HB13.md.
//
// Expected values: Gambeson Armor (CB p.126): thresholds 5 / 11, Armor Score 3, "Flexible: +1 to Evasion". Broadsword
// (CB p.120): Tier 1 primary, Agility, Melee, d8 phy, one-handed. Minor Health Potion (CB p.132): consumable.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { contentOf } from "../../convex/lib/homebrew";
import { itemFeatureId } from "../../src/lib/domain/feature-effects/ids";
import { buildOverlay } from "../../src/lib/homebrew/overlay";
import { resolveArmor } from "../../src/lib/homebrew/resolve/armor";
import { resolveLoot } from "../../src/lib/homebrew/resolve/loot";
import { LOOT } from "../../src/lib/srd/loot";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { errorCode, key } from "./helpers";

const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));
const fixed = (value: number) => ({ kind: "fixed" as const, value });

/** Turns the `homebrew` switch on for everyone (it defaults to Only me, and the world's GM is not the app owner). */
async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

/** One feature entry for an item: what `homebrewItems.update` validates (`validateEffect("feature")`). */
const itemEffect = (itemId: string, uses: object[]) => JSON.stringify({ featureId: itemFeatureId(itemId), source: "class", owner: itemId, uses });

async function world() {
  const w = await buildWorld();
  await switchOn(w);
  const gm = w.as("gm");
  const player = w.as("player");
  const { campaignId, t } = w;
  const copy = (kind: "weapon" | "armor" | "loot", basedOn: string, mode: "replace" | "beside" = "replace") =>
    gm.mutation(api.homebrewItems.create, { campaignId, kind, basedOn, mode, idempotencyKey: key() });
  const row = (entryId: Id<"homebrewItems">) => t.run(async (ctx) => (await ctx.db.get("homebrewItems", entryId))!);
  const sheet = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", w.characterA))!.sheet));
  const edit = (patch: Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
      await saveSheet(ctx, w.characterA, { ...s, ...patch });
    });
  const updateSheet = (patch: Record<string, unknown>) => player.mutation(api.characters.updateSheet, { characterId: w.characterA, patch } as never);
  const update = (entryId: Id<"homebrewItems">, version: number, change: Record<string, unknown>) =>
    gm.mutation(api.homebrewItems.update, { campaignId, entryId, version, change } as never);
  return { w, t, gm, player, campaignId, copy, row, sheet, edit, updateSheet, update };
}

describe("homebrewItems: copy, edit, equip", () => {
  allowWorldEmails();

  it("a replacing armor copy changes the worn armor's numbers at once; a second campaign keeps the book", async () => {
    const a = await world();
    await a.edit({ armorId: "gambeson-armor" });
    const { entryId, key: itemKey } = await a.copy("armor", "gambeson-armor");
    expect(itemKey).toBe("gambeson-armor");
    expect(await a.row(entryId)).toMatchObject({ kind: "armor", mode: "replace", basedOn: "gambeson-armor", version: 1, baseScore: 3, baseThresholds: { major: 5, severe: 11 } });

    await a.update(entryId, 1, { field: "baseScore", value: 5 });
    await a.update(entryId, 2, { field: "baseThresholds", value: { major: 7, severe: 15 } });
    const overlay = buildOverlay(await a.player.query(api.homebrew.content, { campaignId: a.campaignId }));
    expect(resolveArmor(overlay, "gambeson-armor")).toMatchObject({ baseScore: 5, baseThresholds: { major: 7, severe: 15 }, homebrew: { version: 3 } });

    // Marking Armor Slots reads the campaign's Armor Score (5, not the book's 3).
    for (let i = 0; i < 6; i++) await a.player.mutation(api.characters.adjustResource, { characterId: a.w.characterA, resource: "armor", delta: 1 });
    expect((await a.sheet()).armorMarked).toBe(5);

    // Holders: Ash wears it under the original's id.
    expect(await a.gm.query(api.homebrewItems.holders, { campaignId: a.campaignId, entryId })).toEqual([{ characterId: a.w.characterA, name: "Ash" }]);

    const other = (await a.gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Other", idempotencyKey: key() })).campaignId;
    await a.t.run(async (ctx) => {
      const theirs = await contentOf(ctx, (await ctx.db.get("campaigns", other))!);
      expect(resolveArmor(theirs, "gambeson-armor")?.baseScore).toBe(3);
    });
  });

  it("characters equip homebrew gear under the normal rules, and keep it through an edit and an archive", async () => {
    const a = await world();
    const { entryId: swordId, key: swordKey } = await a.copy("weapon", "broadsword", "beside");
    const sword = `hb-${swordKey}`;
    await a.updateSheet({ primaryWeaponId: sword });
    expect((await a.sheet()).primaryWeaponId).toBe(sword);

    // A Tier 3 copy is refused for a new pick at level 1 (the normal tier rule).
    const { entryId: axeId, key: axeKey } = await a.copy("weapon", "battleaxe", "beside");
    await a.update(axeId, 1, { field: "tier", value: 3 });
    expect(await fail(a.updateSheet({ primaryWeaponId: `hb-${axeKey}` }))).toBe("INVALID");

    // The equipped sword is raised to Tier 4 and archived: it stays equipped, and other edits still save.
    await a.update(swordId, 1, { field: "tier", value: 4 });
    await a.gm.mutation(api.homebrewItems.archive, { campaignId: a.campaignId, entryId: swordId, version: 2 });
    await a.updateSheet({ armorId: "leather-armor" });
    expect(await a.sheet()).toMatchObject({ primaryWeaponId: sword, armorId: "leather-armor" });

    // An archived item is out of every picker: picking it again after a change is refused.
    await a.updateSheet({ primaryWeaponId: "broadsword" });
    expect(await fail(a.updateSheet({ primaryWeaponId: sword }))).toBe("INVALID");

    // A replacing copy's own hb- id is not a pick (the original's id stands for it).
    const { key: daggerKey } = await a.copy("weapon", "dagger", "replace");
    expect(await fail(a.updateSheet({ primaryWeaponId: `hb-${daggerKey}` }))).toBe("INVALID");
    await a.updateSheet({ primaryWeaponId: "dagger" });
    expect((await a.sheet()).primaryWeaponId).toBe("dagger");
  });

  it("printed fields keep to the SRD types and ranges; damage is read with the engine's parser", async () => {
    const a = await world();
    const { entryId } = await a.copy("weapon", "broadsword");
    expect(await fail(a.update(entryId, 1, { field: "damage", value: "lots" }))).toBe("INVALID");
    expect(await fail(a.update(entryId, 1, { field: "damage", value: "d7 phy" }))).toBe("INVALID");
    expect(await fail(a.update(entryId, 1, { field: "damage", value: "6d8 phy" }))).toBe("INVALID");
    expect(await fail(a.update(entryId, 1, { field: "baseScore", value: 2 }))).toBe("INVALID");
    expect(await fail(a.update(entryId, 1, { field: "name", value: "" }))).toBe("INVALID");
    await a.update(entryId, 1, { field: "damage", value: "d10+2 phy" });
    expect(await fail(a.update(entryId, 1, { field: "damage", value: "d8 phy" }))).toBe("HOMEBREW_CHANGED");

    const { entryId: armorId } = await a.copy("armor", "leather-armor");
    expect(await fail(a.update(armorId, 1, { field: "baseThresholds", value: { major: 9, severe: 9 } }))).toBe("INVALID");
    expect(await fail(a.update(armorId, 1, { field: "baseScore", value: 13 }))).toBe("INVALID");

    // From scratch: every field checked.
    const bad = { kind: "weapon", name: "Odd", slot: "primary", category: "physical", tier: 1, trait: "agility", range: "Melee", damage: "2d", damageType: "physical", burden: "one-handed", feature: null };
    expect(await fail(a.gm.mutation(api.homebrewItems.createNew, { campaignId: a.campaignId, item: bad, idempotencyKey: key() } as never))).toBe("INVALID");
    const made = await a.gm.mutation(api.homebrewItems.createNew, { campaignId: a.campaignId, item: { ...bad, damage: "d6+1 phy" }, idempotencyKey: key() } as never);
    expect(await a.row(made.entryId)).toMatchObject({ mode: "beside", name: "Odd", damage: "d6+1 phy" });
    expect(await a.row(made.entryId)).not.toHaveProperty("basedOn");
  });

  it("copying an LT1 loot item or consumable prefills its name, text and kind; a replacing copy stands in for it", async () => {
    const a = await world();
    const potion = LOOT.find((l) => l.id === "minor-health-potion")!;
    expect(potion.kind).toBe("consumable");
    const { entryId } = await a.copy("loot", potion.id);
    expect(await a.row(entryId)).toMatchObject({ kind: "loot", lootKind: "consumable", name: potion.name, text: potion.text, basedOn: potion.id });
    await a.update(entryId, 1, { field: "text", value: "Clear 1d6 Hit Points." });
    const overlay = buildOverlay(await a.player.query(api.homebrew.content, { campaignId: a.campaignId }));
    expect(resolveLoot(overlay, potion.id)).toMatchObject({ name: potion.name, text: "Clear 1d6 Hit Points.", lootKind: "consumable" });

    expect(await fail(a.copy("loot", potion.id))).toBe("HOMEBREW_REPLACED");
    expect(await fail(a.copy("loot", "no-such-loot"))).toBe("HOMEBREW_UNKNOWN");
    expect(await fail(a.copy("weapon", potion.id))).toBe("HOMEBREW_UNKNOWN");
    // A loot row has no weapon fields.
    expect(await fail(a.update(entryId, 2, { field: "damage", value: "d6 phy" }))).toBe("INVALID");

    // The holder carries it by `ref` in the inventory.
    await a.edit({ inventory: [{ id: "p1", name: potion.name, ref: potion.id, count: 2 }] });
    expect((await a.gm.query(api.homebrewItems.holders, { campaignId: a.campaignId, entryId })).map((h) => h.name)).toEqual(["Ash"]);
  });

  it("modes, archive, restore and earlier versions", async () => {
    const a = await world();
    const { entryId } = await a.copy("weapon", "broadsword");
    const base = { campaignId: a.campaignId, entryId };
    await a.update(entryId, 1, { field: "feature", value: { name: "Sharp", text: "+1 to damage rolls" } });
    await a.update(entryId, 2, { field: "name", value: "Bright Sword" });
    expect(await a.row(entryId)).toMatchObject({ feature: { name: "Sharp", text: "+1 to damage rolls" } });

    const versions = await a.gm.query(api.homebrewItems.revisions, base);
    expect(versions.map((r) => [r.version, r.name])).toEqual([
      [2, "Broadsword"],
      [1, "Broadsword"],
    ]);
    await a.gm.mutation(api.homebrewItems.restoreVersion, { ...base, version: 3, revision: 1 });
    expect(await a.row(entryId)).toMatchObject({ version: 4, name: "Broadsword", feature: { name: "Reliable", text: "+1 to attack rolls" } });

    await a.gm.mutation(api.homebrewItems.setMode, { ...base, version: 4, mode: "beside" });
    const { entryId: second } = await a.copy("weapon", "broadsword", "replace");
    expect(await fail(a.gm.mutation(api.homebrewItems.setMode, { ...base, version: 5, mode: "replace" }))).toBe("HOMEBREW_REPLACED");
    await a.gm.mutation(api.homebrewItems.archive, { campaignId: a.campaignId, entryId: second, version: 1 });
    await a.gm.mutation(api.homebrewItems.setMode, { ...base, version: 5, mode: "replace" });
    expect(await fail(a.gm.mutation(api.homebrewItems.restore, { campaignId: a.campaignId, entryId: second, version: 2 }))).toBe("HOMEBREW_REPLACED");

    const made = await a.gm.mutation(api.homebrewItems.createNew, {
      campaignId: a.campaignId,
      item: { kind: "loot", name: "Lucky Coin", lootKind: "item", text: "Once per session, reroll a die." },
      idempotencyKey: key(),
    });
    expect(await fail(a.gm.mutation(api.homebrewItems.setMode, { campaignId: a.campaignId, entryId: made.entryId, version: 1, mode: "replace" }))).toBe("INVALID");
  });

  it("an item's feature with effect data runs as a feature use; invalid effects are refused", async () => {
    const a = await world();
    const { entryId, key: armorKey } = await a.copy("armor", "gambeson-armor", "beside");
    const armor = `hb-${armorKey}`;
    expect(await fail(a.update(entryId, 1, { field: "effects", value: '{"uses": 3}' }))).toBe("INVALID");
    const effects = itemEffect(armor, [
      {
        id: "main",
        name: "Padded Rest",
        activation: { kind: "action" },
        limit: { per: "rest" },
        targets: { side: "self", range: "unlimited", count: { kind: "one" } },
        steps: [{ kind: "clear", to: "self", track: "stress", amount: fixed(1) }],
      },
    ]);
    await a.update(entryId, 1, { field: "effects", value: effects });
    await a.updateSheet({ armorId: armor });
    await a.edit({ stress: 2 });

    const { mapId } = await a.gm.mutation(api.combatMaps.create, { campaignId: a.campaignId, size: "medium", idempotencyKey: key() });
    const now = Date.now();
    await a.t.run(async (ctx) => {
      await ctx.db.insert("combatTokens", { campaignId: a.campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: a.w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
      await ctx.db.insert("encounters", { campaignId: a.campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
    });
    const r = (await a.player.mutation(api.combatFeatures.useFeature, {
      campaignId: a.campaignId,
      characterId: a.w.characterA,
      featureId: itemFeatureId(armor),
      targetTokenIds: [],
      choices: [],
      idempotencyKey: key(),
    } as never)) as { status: string };
    expect(r.status).toBe("resolved");
    expect((await a.sheet()).stress).toBe(1);
  });

  it("a carried consumable with effect data is listed in the drawer and runs from it", async () => {
    const a = await world();
    const { entryId } = await a.copy("loot", "minor-health-potion");
    const fx = itemEffect("minor-health-potion", [
      { id: "main", name: "Drink", activation: { kind: "action" }, targets: { side: "self", range: "unlimited", count: { kind: "one" } }, steps: [{ kind: "clear", to: "self", track: "stress", amount: fixed(1) }] },
    ]);
    await a.update(entryId, 1, { field: "effects", value: fx });
    await a.edit({ stress: 2, inventory: [{ id: "p1", name: "Minor Health Potion", ref: "minor-health-potion" }] });
    const drawer = await a.player.query(api.combatFeaturesReads.drawer, { campaignId: a.campaignId, characterId: a.w.characterA });
    const f = drawer.features.find((x) => x.featureId === itemFeatureId("minor-health-potion"))!;
    expect(f).toMatchObject({ source: "item", name: "Minor Health Potion" });
    const { mapId } = await a.gm.mutation(api.combatMaps.create, { campaignId: a.campaignId, size: "medium", idempotencyKey: key() });
    const now = Date.now();
    await a.t.run(async (ctx) => {
      await ctx.db.insert("combatTokens", { campaignId: a.campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: a.w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
      await ctx.db.insert("encounters", { campaignId: a.campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
    });
    const r = (await a.player.mutation(api.combatFeatures.useFeature, { campaignId: a.campaignId, characterId: a.w.characterA, featureId: itemFeatureId("minor-health-potion"), targetTokenIds: [], choices: [], idempotencyKey: key() } as never)) as { status: string };
    expect(r.status).toBe("resolved");
    expect((await a.sheet()).stress).toBe(1);
  });

  it("a printed Armor Score bonus is not counted again when the item's effects have a passive use", async () => {
    const a = await world();
    const { entryId, key: armorKey } = await a.copy("armor", "gambeson-armor", "beside");
    const armor = `hb-${armorKey}`;
    await a.update(entryId, 1, { field: "feature", value: { name: "Plated", text: "+1 to Armor Score" } });
    await a.updateSheet({ armorId: armor });
    const mark = async () => {
      await a.edit({ armorMarked: 0 });
      for (let i = 0; i < 6; i++) await a.player.mutation(api.characters.adjustResource, { characterId: a.w.characterA, resource: "armor", delta: 1 });
      return (await a.sheet()).armorMarked;
    };
    // Printed line only: 3 + 1.
    expect(await mark()).toBe(4);
    // The same +1 in a passive effect as well: still 4, never 5.
    const passive = itemEffect(armor, [{ id: "main", name: "Plated", activation: { kind: "passive" }, mods: [{ kind: "stat", stat: "armorScore", delta: fixed(1) }], steps: [] }]);
    await a.update(entryId, 2, { field: "effects", value: passive });
    expect(await mark()).toBe(4);
  });

  it("refuses every call with FEATURE_OFF while the switch is off", async () => {
    const w = await buildWorld();
    expect(await fail(w.as("gm").mutation(api.homebrewItems.create, { campaignId: w.campaignId, kind: "weapon", basedOn: "broadsword", mode: "replace", idempotencyKey: key() }))).toBe("FEATURE_OFF");
    expect(await w.as("gm").query(api.homebrewItems.list, { campaignId: w.campaignId })).toEqual({ enabled: false, items: [] });
  });
});
