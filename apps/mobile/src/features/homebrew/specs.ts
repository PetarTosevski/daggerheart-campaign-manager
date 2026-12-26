import type { FunctionArgs } from "convex/server";

import { RANGES } from "../../../../../src/lib/adversaries/custom";
import { weaponDamageProblem } from "../../../../../src/lib/equipment-rules";
import { BESIDE_FEATURE_SOURCES, type BesideFeatureSource } from "../../../../../src/lib/homebrew/ids";
import type {
  HomebrewArmorRow,
  HomebrewCardRow,
  HomebrewFeatureSource,
  HomebrewItemKind,
  HomebrewItemRow,
  HomebrewWeaponRow,
} from "../../../../../src/lib/homebrew/types";
import { DOMAINS } from "../../../../../src/lib/srd/domains";
import { TRAIT_IDS } from "../../../../../src/lib/srd/types";
import type { api } from "../../convex";
import { traitLabel } from "../sheet/catalog";

import type { FieldWrite, Form } from "./draft";

/**
 * The printed fields of each type, as data: ./fields.tsx draws them for the new forms and the editors alike. The ranges
 * and texts of a refusal are the server's (rule: no limit is written here); a weapon's damage is read as it is typed
 * with the engine's own check.
 */
export type Choice = { value: string; label: string };

export type FieldSpec = { key: string; label: string; optional?: true } & (
  | { kind: "text"; multiline?: true; problem?: (value: string) => string | null }
  | { kind: "number" }
  | { kind: "choice"; choices: readonly Choice[] }
);

export type ItemInput = FunctionArgs<typeof api.homebrewItems.createNew>["item"];
export type ItemChange = FunctionArgs<typeof api.homebrewItems.update>["change"];
export type CardChange = FunctionArgs<typeof api.homebrewCards.update>["change"];

/** A whole number from typed text; NaN for an empty field (the server names the allowed range). */
const whole = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));

/** Whether every field that must be filled is. */
export function isComplete(specs: readonly FieldSpec[], form: Form): boolean {
  return specs.every((spec) => spec.optional === true || form[spec.key].trim() !== "");
}

// ---------------------------------------------------------------- domain cards

const CARD_TYPES: readonly Choice[] = [
  { value: "ability", label: "Ability" },
  { value: "spell", label: "Spell" },
  { value: "grimoire", label: "Grimoire" },
];

export const CARD_FIELDS: readonly FieldSpec[] = [
  { key: "name", label: "Name", kind: "text" },
  { key: "domain", label: "Domain", kind: "choice", choices: DOMAINS.map((domain) => ({ value: domain.id, label: domain.name })) },
  { key: "type", label: "Type", kind: "choice", choices: CARD_TYPES },
  { key: "level", label: "Level", kind: "number" },
  { key: "recallCost", label: "Recall Cost", kind: "number" },
  { key: "text", label: "Card text", kind: "text", multiline: true },
];

export const BLANK_CARD: Form = { name: "", domain: "arcana", type: "ability", level: "1", recallCost: "0", text: "" };

type PrintedCard = Pick<HomebrewCardRow, "name" | "domain" | "type" | "level" | "recallCost" | "text">;

export function cardForm(card: PrintedCard): Form {
  return { name: card.name, domain: card.domain, type: card.type, level: `${card.level}`, recallCost: `${card.recallCost}`, text: card.text };
}

export function printedCard(form: Form): PrintedCard {
  return {
    name: form.name,
    domain: form.domain as PrintedCard["domain"],
    type: form.type as PrintedCard["type"],
    level: whole(form.level),
    recallCost: whole(form.recallCost),
    text: form.text,
  };
}

export function cardWrites(form: Form, changed: readonly string[]): FieldWrite<CardChange>[] {
  const card = printedCard(form);
  return changed.map((key) => ({ keys: [key], change: { field: key, value: card[key as keyof PrintedCard] } as CardChange }));
}

// ---------------------------------------------------------------- features

export const SOURCE_LABEL: Record<HomebrewFeatureSource, string> = {
  hope: "Hope feature",
  class: "Class feature",
  subclass: "Subclass feature",
  ancestry: "Ancestry feature",
  community: "Community feature",
};

/** A feature's editable fields; its kind is chosen once, when it is made. */
export const FEATURE_FIELDS: readonly FieldSpec[] = [
  { key: "name", label: "Feature name", kind: "text" },
  { key: "text", label: "Feature text", kind: "text", multiline: true },
];

export const NEW_FEATURE_FIELDS: readonly FieldSpec[] = [
  { key: "source", label: "Kind", kind: "choice", choices: BESIDE_FEATURE_SOURCES.map((source) => ({ value: source, label: SOURCE_LABEL[source] })) },
  ...FEATURE_FIELDS,
];

export const BLANK_FEATURE: Form = { source: "class", name: "", text: "" };

export function newFeature(form: Form): { source: BesideFeatureSource; name: string; text: string } {
  return { source: form.source as BesideFeatureSource, name: form.name, text: form.text };
}

// ---------------------------------------------------------------- items

export const ITEM_KINDS: readonly { value: HomebrewItemKind; label: string }[] = [
  { value: "weapon", label: "Weapon" },
  { value: "armor", label: "Armor" },
  { value: "loot", label: "Loot or consumable" },
];

const NAME: FieldSpec = { key: "name", label: "Name", kind: "text" };
const TIER: FieldSpec = { key: "tier", label: "Tier", kind: "choice", choices: ["1", "2", "3", "4"].map((tier) => ({ value: tier, label: `Tier ${tier}` })) };
const FEATURE_LINE: readonly FieldSpec[] = [
  { key: "featureName", label: "Feature name", kind: "text", optional: true },
  { key: "featureText", label: "Feature text", kind: "text", multiline: true, optional: true },
];

export const ITEM_FIELDS: Record<HomebrewItemKind, readonly FieldSpec[]> = {
  weapon: [
    NAME,
    {
      key: "slot",
      label: "Slot",
      kind: "choice",
      choices: [
        { value: "primary", label: "Primary" },
        { value: "secondary", label: "Secondary" },
      ],
    },
    TIER,
    {
      key: "category",
      label: "Category",
      kind: "choice",
      choices: [
        { value: "physical", label: "Physical" },
        { value: "magic", label: "Magic" },
      ],
    },
    {
      key: "trait",
      label: "Trait",
      kind: "choice",
      choices: [...TRAIT_IDS.map((trait) => ({ value: trait, label: traitLabel(trait) })), { value: "choice", label: "Trait of your choice" }],
    },
    { key: "range", label: "Range", kind: "choice", choices: RANGES.map((range) => ({ value: range, label: range })) },
    {
      key: "burden",
      label: "Burden",
      kind: "choice",
      choices: [
        { value: "one-handed", label: "One-handed" },
        { value: "two-handed", label: "Two-handed" },
        { value: "barehanded", label: "Barehanded" },
      ],
    },
    { key: "damage", label: "Damage", kind: "text", problem: weaponDamageProblem },
    {
      key: "damageType",
      label: "Damage type",
      kind: "choice",
      choices: [
        { value: "physical", label: "Physical" },
        { value: "magic", label: "Magic" },
        { value: "either", label: "Physical or magic" },
      ],
    },
    ...FEATURE_LINE,
  ],
  armor: [
    NAME,
    TIER,
    { key: "baseScore", label: "Base Armor Score", kind: "number" },
    { key: "major", label: "Major threshold", kind: "number" },
    { key: "severe", label: "Severe threshold", kind: "number" },
    ...FEATURE_LINE,
  ],
  loot: [
    NAME,
    {
      key: "lootKind",
      label: "Kind",
      kind: "choice",
      choices: [
        { value: "item", label: "Loot item" },
        { value: "consumable", label: "Consumable" },
      ],
    },
    { key: "text", label: "Text", kind: "text", multiline: true },
  ],
};

const BLANK_WEAPON: ItemInput = {
  kind: "weapon",
  name: "",
  slot: "primary",
  category: "physical",
  tier: 1,
  trait: "agility",
  range: "Melee",
  damage: "d8 phy",
  damageType: "physical",
  burden: "one-handed",
  feature: null,
};
const BLANK_ARMOR: ItemInput = { kind: "armor", name: "", tier: 1, baseThresholds: { major: 5, severe: 11 }, baseScore: 3, feature: null };
const BLANK_LOOT: ItemInput = { kind: "loot", name: "", lootKind: "item", text: "" };

/** Where a new item starts (every field can be changed before it is made). */
export const BLANK_ITEM: Record<HomebrewItemKind, ItemInput> = { weapon: BLANK_WEAPON, armor: BLANK_ARMOR, loot: BLANK_LOOT };

const featureLine = (feature: { name: string; text: string } | null) => ({ featureName: feature?.name ?? "", featureText: feature?.text ?? "" });

export function itemForm(item: HomebrewItemRow | ItemInput): Form {
  if (item.kind === "loot") return { name: item.name, lootKind: item.lootKind, text: item.text };
  const shared = { name: item.name, tier: `${item.tier}`, ...featureLine(item.feature) };
  if (item.kind === "armor") {
    const { major, severe } = item.baseThresholds;
    return { ...shared, baseScore: `${item.baseScore}`, major: `${major}`, severe: `${severe}` };
  }
  const { slot, category, trait, range, burden, damage, damageType } = item;
  return { ...shared, slot, category, trait, range, burden, damage, damageType };
}

/** The item a filled form describes; a feature line left empty is none. */
export function printedItem(kind: HomebrewItemKind, form: Form): ItemInput {
  if (kind === "loot") return { kind, name: form.name, lootKind: form.lootKind as "item" | "consumable", text: form.text };
  const named = form.featureName.trim() !== "" || form.featureText.trim() !== "";
  const shared = {
    name: form.name,
    tier: Number(form.tier) as HomebrewWeaponRow["tier"],
    feature: named ? { name: form.featureName, text: form.featureText } : null,
  };
  if (kind === "armor") {
    const armor: Pick<HomebrewArmorRow, "baseThresholds" | "baseScore"> = {
      baseThresholds: { major: whole(form.major), severe: whole(form.severe) },
      baseScore: whole(form.baseScore),
    };
    return { kind, ...shared, ...armor };
  }
  return {
    kind,
    ...shared,
    slot: form.slot as HomebrewWeaponRow["slot"],
    category: form.category as HomebrewWeaponRow["category"],
    trait: form.trait as HomebrewWeaponRow["trait"],
    range: form.range as HomebrewWeaponRow["range"],
    burden: form.burden as HomebrewWeaponRow["burden"],
    damage: form.damage,
    damageType: form.damageType as HomebrewWeaponRow["damageType"],
  };
}

/** Form keys that are written together as one field of the item. */
const WRITTEN_AS: Readonly<Record<string, string>> = { major: "baseThresholds", severe: "baseThresholds", featureName: "feature", featureText: "feature" };

export function itemWrites(kind: HomebrewItemKind, form: Form, changed: readonly string[]): FieldWrite<ItemChange>[] {
  const item = printedItem(kind, form) as unknown as Record<string, unknown>;
  const fields = new Map<string, string[]>();
  for (const key of changed) {
    const field = WRITTEN_AS[key] ?? key;
    fields.set(field, [...(fields.get(field) ?? []), key]);
  }
  return [...fields].map(([field, keys]) => ({ keys, change: { field, value: item[field] } as ItemChange }));
}
