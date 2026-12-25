import { v, type Infer } from "convex/values";

import { ITEM_LIMITS, weaponDamageProblem } from "../src/lib/equipment-rules";
import { appError } from "../src/lib/errors/app-error";
import { homebrewMessages } from "../src/lib/errors/homebrew";
import { dryRun } from "../src/lib/homebrew/effect-schema/dry-run";
import { validateEffect } from "../src/lib/homebrew/effect-schema/validate";
import { homebrewId, homebrewKeyFor, isHomebrewId } from "../src/lib/homebrew/ids";
import { HOMEBREW_LIMITS } from "../src/lib/homebrew/limits";
import { HOMEBREW_SCHEMA_VERSION } from "../src/lib/homebrew/types";
import { getArmor, getWeapon } from "../src/lib/srd/equipment-index";
import { LOOT } from "../src/lib/srd/loot";
import type { CharacterSheet } from "../src/lib/validation/characters";
import type { Doc, Id } from "./_generated/dataModel";
import type { WithoutSystemFields } from "convex/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { partyOf, readSheet } from "./lib/characterSheet";
import { featureOn } from "./lib/features";
import { gmMutation, gmQuery, keyedGmMutation } from "./lib/functions";
import { assertEffectsRoom, assertOneLiveReplace, assertVersion, insertHomebrew, saveRevision } from "./lib/homebrew";
import { homebrewArmorValidator, homebrewLootValidator, homebrewModeValidator, homebrewWeaponValidator } from "./lib/validators/homebrew";

/**
 * A campaign's homebrew items (plan homebrew HB13): weapons, armor, and loot items and consumables. The GM and every
 * co-GM copy one from the book (weapons and armor from the equipment lists, loot and consumables from the LT1 list
 * `src/lib/srd/loot.ts`), replacing it in the campaign or beside it, or make one from scratch; change one printed field
 * or the effects at a time; switch the mode; archive and restore; bring back one of the last 10 versions; see who holds
 * it. GM wrappers only (player FORBIDDEN, outsider NOT_FOUND); every call refuses FEATURE_OFF while the `homebrew`
 * switch is off for the campaign's GM. Writes are keyed (create) or name the version they were based on
 * (HOMEBREW_CHANGED), and the previous version goes to `homebrewRevisions` (as `homebrewCards`, HB3 / HB6).
 *
 * Edits apply at once (user decision): the resolver answers the original's id with a live replacing row and `hb-<key>`
 * with any row, so equipped weapons and armor, and inventory lines that name the item (`ref`), read the new version.
 * An item already equipped stays equipped after an edit or an archive (`assertEquipment`'s `kept`).
 *
 * Printed fields follow the SRD types (tier 1-4, trait, range, burden, damage type: the validators), with the ranges of
 * `ITEM_LIMITS`; damage text is read with the engine's own parser (`weaponDamageProblem`). Effects are one feature
 * entry (`validateEffect("feature")`, dry-run on save); the engine holds it as the item's feature
 * `item:<item id>:feature` (HB4) and runs it from the drawer.
 */

const kindValidator = v.union(v.literal("weapon"), v.literal("armor"), v.literal("loot"));
type ItemKind = Infer<typeof kindValidator>;

const HIDDEN = ["campaignId"] as const;
const entryValidator = v.union(
  homebrewWeaponValidator.omit(...HIDDEN).extend({ _id: v.id("homebrewItems"), _creationTime: v.number() }),
  homebrewArmorValidator.omit(...HIDDEN).extend({ _id: v.id("homebrewItems"), _creationTime: v.number() }),
  homebrewLootValidator.omit(...HIDDEN).extend({ _id: v.id("homebrewItems"), _creationTime: v.number() }),
);
type Entry = Infer<typeof entryValidator>;

/** The printed fields of each kind as `createNew` takes them and a revision restores them. */
const SYSTEM = ["campaignId", "key", "mode", "basedOn", "schemaVersion", "effects", "version", "archivedAt", "createdAt", "updatedAt"] as const;
const newWeaponValidator = homebrewWeaponValidator.omit(...SYSTEM);
const newArmorValidator = homebrewArmorValidator.omit(...SYSTEM);
const newLootValidator = homebrewLootValidator.omit(...SYSTEM);
const newItemValidator = v.union(newWeaponValidator, newArmorValidator, newLootValidator);
type Printed = Infer<typeof newItemValidator>;

/** Whether the `homebrew` switch is on for the campaign's GM (its creator). */
async function homebrewOn(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<boolean> {
  return featureOn(ctx, await ctx.db.get("users", campaign.ownerId), "homebrew");
}

async function requireHomebrew(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<void> {
  if (!(await homebrewOn(ctx, campaign))) throw appError("FEATURE_OFF");
}

const invalid = (message: string): never => {
  throw appError("INVALID", message);
};

const whole = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

function assertName(name: string, what = "An item's name"): void {
  if (name.trim() === "" || name.length > ITEM_LIMITS.name) invalid(`${what} is 1 to ${ITEM_LIMITS.name} characters.`);
}

function assertText(text: string, what = "An item's text"): void {
  if (text.trim() === "" || text.length > ITEM_LIMITS.text) invalid(`${what} is 1 to ${ITEM_LIMITS.text} characters.`);
}

function assertFeature(feature: { name: string; text: string } | null): void {
  if (feature === null) return;
  assertName(feature.name, "A feature's name");
  assertText(feature.text, "A feature's text");
}

function assertDamage(damage: string): void {
  const problem = weaponDamageProblem(damage);
  if (problem !== null) invalid(problem);
}

function assertThresholds(t: { major: number; severe: number }): void {
  if (!whole(t.major, 1, ITEM_LIMITS.threshold) || !whole(t.severe, 1, ITEM_LIMITS.threshold) || t.major >= t.severe) {
    invalid(`Base thresholds are whole numbers from 1 to ${ITEM_LIMITS.threshold}, Major below Severe.`);
  }
}

function assertScore(score: number): void {
  if (!whole(score, 0, ITEM_LIMITS.score)) invalid(`A base Armor Score is a whole number from 0 to ${ITEM_LIMITS.score}.`);
}

/** Every printed field of an item (createNew, restoreVersion). Tier, trait, range, burden and types are the validators'. */
function assertPrinted(item: Printed): void {
  assertName(item.name);
  switch (item.kind) {
    case "weapon":
      assertDamage(item.damage);
      assertFeature(item.feature);
      return;
    case "armor":
      assertThresholds(item.baseThresholds);
      assertScore(item.baseScore);
      assertFeature(item.feature);
      return;
    case "loot":
      assertText(item.text);
      return;
  }
}

/** The printed fields of an item row (no system fields). */
function printedOf(row: Doc<"homebrewItems"> | Printed): Printed {
  switch (row.kind) {
    case "weapon": {
      const { name, slot, category, tier, trait, range, damage, damageType, burden, feature } = row;
      return { kind: "weapon", name, slot, category, tier, trait, range, damage, damageType, burden, feature };
    }
    case "armor": {
      const { name, tier, baseThresholds, baseScore, feature } = row;
      return { kind: "armor", name, tier, baseThresholds, baseScore, feature };
    }
    case "loot": {
      const { name, lootKind, text } = row;
      return { kind: "loot", name, lootKind, text };
    }
  }
}

/** The SRD item `basedOn` names, as printed fields, or undefined (a homebrew id is never an original). */
function bookItem(kind: ItemKind, basedOn: string): Printed | undefined {
  if (isHomebrewId(basedOn)) return undefined;
  if (kind === "weapon") {
    const w = getWeapon(basedOn);
    return w && { kind, name: w.name, slot: w.slot, category: w.category, tier: w.tier, trait: w.trait, range: w.range, damage: w.damage, damageType: w.damageType, burden: w.burden, feature: w.feature };
  }
  if (kind === "armor") {
    const a = getArmor(basedOn);
    return a && { kind, name: a.name, tier: a.tier, baseThresholds: { ...a.baseThresholds }, baseScore: a.baseScore, feature: a.feature };
  }
  const l = LOOT.find((x) => x.id === basedOn);
  return l && { kind, name: l.name, lootKind: l.kind, text: l.text };
}

/** Refuses effects text that does not validate as one feature entry, or whose uses throw in the dry run (INVALID). */
function checkEffects(text: string, schemaVersion: number): void {
  const check = validateEffect("feature", text, schemaVersion);
  if (!check.ok) {
    const issue = check.issues[0];
    invalid(issue ? `${issue.path === "" ? "Effect" : issue.path}: ${issue.message}` : "The effect isn't valid.");
    return;
  }
  const broken = dryRun("feature", check.value).find((u) => !u.ok && u.reason === "error");
  if (broken && !broken.ok) invalid(`${broken.useId}: ${broken.detail}`);
}

/** `row` without the named fields. */
function without(row: object, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));
}

/** The campaign's item rows (bounded by the row cap). */
async function itemRows(ctx: QueryCtx, campaignId: Id<"campaigns">): Promise<Doc<"homebrewItems">[]> {
  return ctx.db
    .query("homebrewItems")
    .withIndex("by_campaign_key", (q) => q.eq("campaignId", campaignId))
    .take(HOMEBREW_LIMITS.rowsPerTable);
}

/** The Homebrew page's item list: every item of the campaign (archived included), with whether the switch is on. */
export const list = gmQuery({
  args: {},
  returns: v.object({ enabled: v.boolean(), items: v.array(entryValidator) }),
  handler: async (ctx) => {
    if (!(await homebrewOn(ctx, ctx.campaign))) return { enabled: false, items: [] };
    return { enabled: true, items: (await itemRows(ctx, ctx.campaign._id)).map((row) => without(row, HIDDEN) as Entry) };
  },
});

/** The campaign's item row, or NOT_FOUND (another campaign's row looks like a missing one). */
async function loadRow(ctx: QueryCtx & { campaign: Doc<"campaigns"> }, entryId: Id<"homebrewItems">): Promise<Doc<"homebrewItems">> {
  await requireHomebrew(ctx, ctx.campaign);
  const row = await ctx.db.get("homebrewItems", entryId);
  if (row === null || row.campaignId !== ctx.campaign._id) throw appError("NOT_FOUND");
  return row;
}

/** Saves the row's current version for Restore, then writes `patch` as the next version. */
async function writeNext(ctx: MutationCtx & { user: Doc<"users"> }, row: Doc<"homebrewItems">, patch: Record<string, unknown>): Promise<{ version: number }> {
  const snapshot = without(row, ["_id", "_creationTime", "campaignId", "createdAt", "updatedAt"]);
  await saveRevision(ctx, { campaignId: row.campaignId, table: "homebrewItems", entryId: row._id, version: row.version, snapshot: JSON.stringify(snapshot), createdBy: ctx.user._id });
  const version = row.version + 1;
  await ctx.db.patch("homebrewItems", row._id, { ...patch, version, updatedAt: Date.now() } as Partial<Doc<"homebrewItems">>);
  return { version };
}

/** Inserts a new item row of the campaign under a fresh key from its name. */
async function insertItem(
  ctx: MutationCtx & { campaign: Doc<"campaigns"> },
  printed: Printed,
  extra: { mode: "replace" | "beside"; basedOn?: string },
): Promise<{ entryId: Id<"homebrewItems">; key: string }> {
  const name = printed.name.trim();
  const key = homebrewKeyFor(name, (await itemRows(ctx, ctx.campaign._id)).map((r) => r.key));
  const now = Date.now();
  const row = {
    ...printed,
    name,
    campaignId: ctx.campaign._id,
    key,
    mode: extra.mode,
    ...(extra.basedOn === undefined ? {} : { basedOn: extra.basedOn }),
    schemaVersion: HOMEBREW_SCHEMA_VERSION,
    version: 1,
    createdAt: now,
    updatedAt: now,
  } as WithoutSystemFields<Doc<"homebrewItems">>;
  const entryId = await insertHomebrew(ctx, ctx.campaign._id, "homebrewItems", row);
  return { entryId, key };
}

/**
 * Copies a book item into the campaign: a weapon or armor (its printed fields and feature line) or a loot item or
 * consumable from the LT1 list (name, text and kind), replacing the original there or beside it. The book has no
 * effect data for items, so a copy starts without effects. HOMEBREW_UNKNOWN for an id that is not a book item of that
 * kind; HOMEBREW_REPLACED when a live copy already replaces it; HOMEBREW_LIMIT at the row cap.
 */
export const create = keyedGmMutation({
  rateLimit: "homebrewEdit",
  args: { kind: kindValidator, basedOn: v.string(), mode: homebrewModeValidator },
  returns: v.object({ entryId: v.id("homebrewItems"), key: v.string() }),
  handler: async (ctx, args) =>
    ctx.once("homebrew_item_create", args, async () => {
      await requireHomebrew(ctx, ctx.campaign);
      const printed = bookItem(args.kind, args.basedOn);
      if (printed === undefined) throw appError("HOMEBREW_UNKNOWN", homebrewMessages.HOMEBREW_UNKNOWN);
      return insertItem(ctx, printed, { mode: args.mode, basedOn: args.basedOn });
    }),
});

/** An item from scratch: every printed field of its kind; it sits beside the book (no original) and has no effects. */
export const createNew = keyedGmMutation({
  rateLimit: "homebrewEdit",
  args: { item: newItemValidator },
  returns: v.object({ entryId: v.id("homebrewItems"), key: v.string() }),
  handler: async (ctx, args) =>
    ctx.once("homebrew_item_create_new", args, async () => {
      await requireHomebrew(ctx, ctx.campaign);
      assertPrinted(args.item);
      return insertItem(ctx, args.item, { mode: "beside" });
    }),
});

const w = homebrewWeaponValidator.fields;
const a = homebrewArmorValidator.fields;
const l = homebrewLootValidator.fields;

/** One field of one item (rule 12): a printed field of its kind, or its effects as JSON text. */
const changeValidator = v.union(
  v.object({ field: v.literal("name"), value: v.string() }),
  v.object({ field: v.literal("tier"), value: w.tier }),
  v.object({ field: v.literal("feature"), value: w.feature }),
  v.object({ field: v.literal("slot"), value: w.slot }),
  v.object({ field: v.literal("category"), value: w.category }),
  v.object({ field: v.literal("trait"), value: w.trait }),
  v.object({ field: v.literal("range"), value: w.range }),
  v.object({ field: v.literal("damage"), value: v.string() }),
  v.object({ field: v.literal("damageType"), value: w.damageType }),
  v.object({ field: v.literal("burden"), value: w.burden }),
  v.object({ field: v.literal("baseThresholds"), value: a.baseThresholds }),
  v.object({ field: v.literal("baseScore"), value: v.number() }),
  v.object({ field: v.literal("lootKind"), value: l.lootKind }),
  v.object({ field: v.literal("text"), value: v.string() }),
  v.object({ field: v.literal("effects"), value: v.string() }),
);
type Change = Infer<typeof changeValidator>;

/** The kinds each field belongs to ("name" and "effects": every kind). */
const FIELD_KINDS: Record<Exclude<Change["field"], "name" | "effects">, readonly ItemKind[]> = {
  tier: ["weapon", "armor"],
  feature: ["weapon", "armor"],
  slot: ["weapon"],
  category: ["weapon"],
  trait: ["weapon"],
  range: ["weapon"],
  damage: ["weapon"],
  damageType: ["weapon"],
  burden: ["weapon"],
  baseThresholds: ["armor"],
  baseScore: ["armor"],
  lootKind: ["loot"],
  text: ["loot"],
};

/**
 * Changes one field of an item, based on `version` (HOMEBREW_CHANGED when it moved); INVALID for a field its kind does
 * not have or a value out of range. Characters who equip or carry it see the change at once and keep it equipped.
 */
export const update = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewItems"), version: v.number(), change: changeValidator },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version, change }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (change.field !== "name" && change.field !== "effects" && !FIELD_KINDS[change.field].includes(row.kind)) invalid(`A ${row.kind === "loot" ? "loot item" : row.kind} has no ${change.field}.`);
    switch (change.field) {
      case "name":
        assertName(change.value);
        return writeNext(ctx, row, { name: change.value.trim() });
      case "text":
        assertText(change.value);
        break;
      case "feature":
        assertFeature(change.value);
        break;
      case "damage":
        assertDamage(change.value);
        break;
      case "baseThresholds":
        assertThresholds(change.value);
        break;
      case "baseScore":
        assertScore(change.value);
        break;
      case "effects":
        checkEffects(change.value, row.schemaVersion);
        await assertEffectsRoom(ctx, "homebrewItems", ctx.campaign._id, change.value, row._id);
        break;
      default:
        break;
    }
    return writeNext(ctx, row, { [change.field]: change.value });
  },
});

/** Replaces the original in the campaign, or sits beside it. A live switch to `replace` refuses HOMEBREW_REPLACED when another copy replaces it. */
export const setMode = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewItems"), version: v.number(), mode: homebrewModeValidator },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version, mode }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (mode === "replace") {
      if (row.basedOn === undefined) invalid("An item made from scratch has no original to replace.");
      else if (row.archivedAt === undefined) await assertOneLiveReplace(ctx, "homebrewItems", ctx.campaign._id, row.basedOn, row._id);
    }
    return writeNext(ctx, row, { mode });
  },
});

/** Archives an item ("delete"): out of every picker; characters who hold it keep it; an archived replacing copy gives the original back. */
export const archive = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewItems"), version: v.number() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (row.archivedAt !== undefined) return { version: row.version };
    return writeNext(ctx, row, { archivedAt: Date.now() });
  },
});

/** Brings an archived item back. A replacing copy refuses HOMEBREW_REPLACED while another live copy replaces its original. */
export const restore = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewItems"), version: v.number() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (row.archivedAt === undefined) return { version: row.version };
    if (row.mode === "replace" && row.basedOn !== undefined) await assertOneLiveReplace(ctx, "homebrewItems", ctx.campaign._id, row.basedOn, row._id);
    return writeNext(ctx, row, { archivedAt: undefined });
  },
});

/** A revision's printed fields and effects, or null when it does not read as an item of `kind`. */
function readSnapshot(text: string, kind: ItemKind): { printed: Printed; effects?: string; schemaVersion?: number } | null {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (raw.kind !== kind || typeof raw.name !== "string") return null;
    if (raw.effects !== undefined && typeof raw.effects !== "string") return null;
    const printed = printedOf(raw as unknown as Printed);
    const shapes: Record<ItemKind, () => boolean> = {
      weapon: () => printed.kind === "weapon" && typeof printed.damage === "string" && typeof printed.slot === "string" && printed.feature !== undefined,
      armor: () => printed.kind === "armor" && typeof printed.baseScore === "number" && typeof printed.baseThresholds?.major === "number" && printed.feature !== undefined,
      loot: () => printed.kind === "loot" && typeof printed.text === "string" && typeof printed.lootKind === "string",
    };
    if (!shapes[kind]()) return null;
    return {
      printed,
      ...(typeof raw.effects === "string" ? { effects: raw.effects } : {}),
      ...(typeof raw.schemaVersion === "number" ? { schemaVersion: raw.schemaVersion } : {}),
    };
  } catch {
    return null;
  }
}

/** A one-line summary of an item's printed fields ("Tier 1 primary weapon, d8+1 phy", "Armor 7/15, score 4", "Consumable"). */
function detailOf(p: Printed): string {
  switch (p.kind) {
    case "weapon":
      return `Tier ${p.tier} ${p.slot} weapon, ${p.damage}`;
    case "armor":
      return `Tier ${p.tier} armor, ${p.baseThresholds.major}/${p.baseThresholds.severe}, score ${p.baseScore}`;
    case "loot":
      return p.lootKind === "consumable" ? "Consumable" : "Loot item";
  }
}

const revisionValidator = v.object({ version: v.number(), createdAt: v.number(), name: v.string(), detail: v.string(), hasEffects: v.boolean() });

/** The item's older versions kept for Restore (at most the last 10), newest first; one that does not read is left out. */
export const revisions = gmQuery({
  args: { entryId: v.id("homebrewItems") },
  returns: v.array(revisionValidator),
  handler: async (ctx, { entryId }) => {
    const row = await loadRow(ctx, entryId);
    const rows = await ctx.db
      .query("homebrewRevisions")
      .withIndex("by_entry_version", (q) => q.eq("entryId", row._id))
      .order("desc")
      .take(HOMEBREW_LIMITS.revisionsPerEntry);
    return rows.flatMap((r) => {
      const snap = readSnapshot(r.snapshot, row.kind);
      if (snap === null) return [];
      return [{ version: r.version, createdAt: r.createdAt, name: snap.printed.name, detail: detailOf(snap.printed), hasEffects: snap.effects !== undefined }];
    });
  },
});

/**
 * Brings back an older version's printed fields and effects as the item's next version (the current one goes to the
 * revisions too). The mode and the archive state stay. HOMEBREW_UNKNOWN when the revision is not kept.
 */
export const restoreVersion = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewItems"), version: v.number(), revision: v.number() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version, revision }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    const saved = await ctx.db
      .query("homebrewRevisions")
      .withIndex("by_entry_version", (q) => q.eq("entryId", row._id).eq("version", revision))
      .first();
    const snap = saved === null ? null : readSnapshot(saved.snapshot, row.kind);
    if (snap === null) throw appError("HOMEBREW_UNKNOWN", homebrewMessages.HOMEBREW_UNKNOWN);
    assertPrinted(snap.printed);
    const schemaVersion = snap.schemaVersion ?? row.schemaVersion;
    if (snap.effects !== undefined) {
      checkEffects(snap.effects, schemaVersion);
      await assertEffectsRoom(ctx, "homebrewItems", ctx.campaign._id, snap.effects, row._id);
    }
    return writeNext(ctx, row, { ...snap.printed, effects: snap.effects, schemaVersion });
  },
});

/** The ids a sheet may hold the item under: its own `hb-<key>`, and its original's while it replaces it live. */
function heldIds(row: Doc<"homebrewItems">): Set<string> {
  const ids = new Set([homebrewId(row.key)]);
  if (row.mode === "replace" && row.archivedAt === undefined && row.basedOn !== undefined) ids.add(row.basedOn);
  return ids;
}

/** Whether the sheet equips the item (weapon slots, armor) or carries it (an inventory line naming it, `ref`). */
function holds(sheet: CharacterSheet, ids: ReadonlySet<string>): boolean {
  const equipped = [sheet.primaryWeaponId, sheet.secondaryWeaponId, sheet.armorId];
  return equipped.some((id) => id !== undefined && id !== null && ids.has(id)) || sheet.inventory.some((line) => line.ref !== undefined && ids.has(line.ref));
}

/**
 * The characters of the campaign who equip the item or carry it in their inventory (by `ref`): under its own id, and
 * under its original's id while it replaces it live. Read from the party's sheets (bounded); a sheet that does not read
 * is skipped.
 */
export const holders = gmQuery({
  args: { entryId: v.id("homebrewItems") },
  returns: v.array(v.object({ characterId: v.id("characters"), name: v.string() })),
  handler: async (ctx, { entryId }) => {
    const row = await loadRow(ctx, entryId);
    const ids = heldIds(row);
    const out: { characterId: Id<"characters">; name: string }[] = [];
    for (const c of await partyOf(ctx, ctx.campaign._id)) {
      let sheet: CharacterSheet;
      try {
        sheet = readSheet(c.sheet);
      } catch {
        continue;
      }
      if (holds(sheet, ids)) out.push({ characterId: c._id, name: sheet.name });
    }
    return out;
  },
});
