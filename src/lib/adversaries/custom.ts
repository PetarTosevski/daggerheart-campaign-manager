// Custom adversaries (D8 A5): a campaign's own stat blocks, made by "Duplicate & edit" of an SRD entry or from a
// blank block prefilled with the Core Book's improvised statistics. Pure module, bundled into Convex
// (convex/customAdversaries.ts validates with it) and used by the editor for live checks.
//
// Core Book p.208, "Improvised Statistics by Tier": "Attack Modifier +1 +2 +3 +4 / Damage Dice 1d6+2 to 1d12+4,
//   2d6+3 to 2d12+4, 3d8+3 to 3d12+5, 4d8+10 to 4d12+15 / Difficulty 11 14 17 20 / Damage Thresholds Major
//   7/Severe 12, Major 10/Severe 20, Major 20/Severe 32, Major 25/Severe 45". "You can quickly adjust a stat block
//   to a different tier by replacing its existing statistics with those listed on the Improvised Statistics by
//   Tier table … you can even improvise a completely new adversary using these statistics."
//
// ```ts
// fromSrd(bear);                 // { name: "Bear", tier: 1, type: "Bruiser", hp: 7, …, basedOn: "bear" }
// blank(2, "Standard");          // { name: "New adversary", difficulty: 14, thresholds: { major: 10, severe: 20 }, … }
// validateCustom(draft);         // the trimmed draft, or a RuleError (ENCOUNTER_RULE)
// ```
//
// Plan homebrew HB5: `fromSrd` copies the entry's effect data (JSON text, HB2's adversary vocabulary) and its
// resistance, so a copied block keeps its working features. HB16 (user decision 2026-12-26): the attack modifier is a
// number or a dice bonus ("+2d4"), a feature's countdown a number or its printed label ("Countdown (Loop 1d6)"), so a copy
// keeps what the book prints. `readAttackModifier` and `readCountdown` are the strict parsers every write goes through:
// the server rolls both, so dice are bounded. The web editor and the phone's keep a feature and its effect together with
// `linkEffects` / `effectsTextOf`.

import { RuleError } from "../errors/app-error";
import { adversaryTable } from "../srd/adversaries";
import { adversaryEffects } from "../srd/adversary-effects/index";
import { ADVERSARY_RESISTANCE } from "../srd/adversary-resistance";
import type { AdversaryDef, AdversaryFeatureKind, AdversaryType } from "../srd/types";

export type CustomTier = 1 | 2 | 3 | 4;

export type CustomFeature = {
  name: string;
  kind: AdversaryFeatureKind;
  text: string;
  fearCost?: number;
  /** N of a plain "Countdown (N)", or the printed label of any other ("Countdown (Loop 1d6)", "Long-Term Countdown (8)"). */
  countdown?: number | string;
};

/** Resistance and immunity per damage type (CB p.99; `customAdversaries.resistance`). */
export type CustomResistance = {
  physical: "none" | "resistant" | "immune";
  magic: "none" | "resistant" | "immune";
  conditional?: string;
};

/** The editable fields of a custom adversary (the `customAdversaries` row without its campaign, times and origin). */
export type CustomAdversaryInput = {
  name: string;
  tier: number;
  type: AdversaryType;
  hordePerHp?: number;
  description: string;
  motives: string;
  difficulty: number;
  thresholds: { major: number | null; severe: number | null };
  hp: number;
  stress: number;
  /** `modifier`: a number, or a dice bonus as printed ("+2d4"). */
  attack: { modifier: number | string; name: string; range: string; damage: string };
  experiences: { name: string; value: number }[];
  features: CustomFeature[];
  /** Plan homebrew HB5: resistance and immunity (absent = none). */
  resistance?: CustomResistance;
  /**
   * Plan homebrew HB5: the features' effect data, JSON text of an `AdversaryFeatureEffect[]` (HB2's adversary
   * vocabulary); absent = none. Checked on the server (`validateEffect`); it runs only on a homebrew row.
   */
  effects?: string;
};

/** Fields an update may change one at a time (CL3); `features` and `experiences` are sent as whole lists. */
export const CUSTOM_FIELDS = [
  "name",
  "tier",
  "type",
  "hordePerHp",
  "description",
  "motives",
  "difficulty",
  "thresholds",
  "hp",
  "stress",
  "attack",
  "experiences",
  "features",
] as const satisfies readonly (keyof CustomAdversaryInput)[];
export type CustomField = (typeof CUSTOM_FIELDS)[number];

/** Attack ranges (CB p.11). */
export const RANGES = ["Melee", "Very Close", "Close", "Far", "Very Far"] as const;

export const IMPROVISED: Record<CustomTier, { modifier: number; damage: string; damageRange: string; difficulty: number; major: number; severe: number }> = {
  1: { modifier: 1, damage: "1d6+2 phy", damageRange: "1d6+2 to 1d12+4", difficulty: 11, major: 7, severe: 12 },
  2: { modifier: 2, damage: "2d6+3 phy", damageRange: "2d6+3 to 2d12+4", difficulty: 14, major: 10, severe: 20 },
  3: { modifier: 3, damage: "3d8+3 phy", damageRange: "3d8+3 to 3d12+5", difficulty: 17, major: 20, severe: 32 },
  4: { modifier: 4, damage: "4d8+10 phy", damageRange: "4d8+10 to 4d12+15", difficulty: 20, major: 25, severe: 45 },
};

// Limits (A0's caps in convex/lib/encounters.ts, plus the ranges the form allows).
export const LIMITS = {
  name: 80,
  /** Description and Motives & Tactics. */
  text: 2000,
  /**
   * Feature text. A0's MAX_FEATURE_TEXT is 1500, but one SRD feature (Gobstalker's Tentacle Rays) is 1534 characters,
   * so a duplicate of it could never be saved; feature text takes the 2000 of the other texts.
   */
  featureText: 2000,
  featureName: 80,
  features: 20,
  experiences: 6,
  experienceName: 60,
  attackName: 80,
  damage: 40,
  hp: [1, 30],
  stress: [0, 20],
  difficulty: [1, 40],
  threshold: [1, 200],
  modifier: [-10, 20],
  experienceValue: [-10, 20],
  hordePerHp: [1, 30],
  fearCost: [1, 12],
  countdown: [1, 100],
  /** Dice of an attack bonus or a countdown's start: the server rolls them, so few and real ones. */
  dice: [1, 10],
  countdownLabel: 60,
  /** The flat part of a countdown's dice ("1d6+1"). */
  countdownPlus: [0, 100],
} as const;

/** The dice a stat block can name (the effect vocabulary's `DieSides`). */
const DICE_SIDES: readonly number[] = [4, 6, 8, 10, 12, 20];

const within = (n: number, [min, max]: readonly [number, number]) => Number.isInteger(n) && n >= min && n <= max;
const diceFit = (count: number, sides: number) => within(count, LIMITS.dice) && DICE_SIDES.includes(sides);

/**
 * An attack modifier in its stored form, or null when it is not one: a whole number within LIMITS.modifier (typed text
 * such as "+3" becomes the number), or a dice bonus of 1-10 real dice, written "+NdS". Nothing else reaches a roll.
 */
export function readAttackModifier(value: number | string): number | string | null {
  if (typeof value === "number") return within(value, LIMITS.modifier) ? value : null;
  const text = value.trim().replace(/[−–]/g, "-");
  if (/^[+-]?\d{1,3}$/.test(text)) return within(Number(text), LIMITS.modifier) ? Number(text) : null;
  const dice = /^\+?(\d{0,3})d(\d{1,3})$/i.exec(text);
  if (!dice) return null;
  const count = dice[1] ? Number(dice[1]) : 1;
  return diceFit(count, Number(dice[2])) ? `+${count}d${Number(dice[2])}` : null;
}

const COUNTDOWN_LABEL = /^(?:[a-z][a-z-]*\s){0,2}countdown(?:\s?\((?:(loop|increasing|decreasing|long-term)\s)?(?:(\d{1,3})|(\d{1,3})d(\d{1,3})(?:\s?\+\s?(\d{1,3}))?)\))?$/i;
const PLAIN_COUNTDOWN = /^countdown\s?\((\d+)\)$/i;

/**
 * A feature's countdown in its stored form, or null when it is not one: a whole number (N of "Countdown (N)"), or a label
 * as the books print them: up to two words, "Countdown", and optionally Loop / Increasing / Decreasing / Long-Term with a
 * start (a number, or 1-10 real dice with a flat bonus). A start is rolled on the server, hence the limits.
 */
export function readCountdown(value: number | string): number | string | null {
  if (typeof value === "number") return within(value, LIMITS.countdown) ? value : null;
  const label = value.trim().replace(/\s+/g, " ");
  const plain = /^\d{1,3}$/.test(label) ? label : PLAIN_COUNTDOWN.exec(label)?.[1];
  if (plain !== undefined) return within(Number(plain), LIMITS.countdown) ? Number(plain) : null;
  const m = label.length <= LIMITS.countdownLabel ? COUNTDOWN_LABEL.exec(label) : null;
  if (!m) return null;
  if (m[2] !== undefined && !within(Number(m[2]), LIMITS.countdown)) return null;
  if (m[3] !== undefined && !diceFit(Number(m[3]), Number(m[4]))) return null;
  if (m[5] !== undefined && !within(Number(m[5]), LIMITS.countdownPlus)) return null;
  return label;
}

function fail(message: string): never {
  throw new RuleError("ENCOUNTER_RULE", message);
}

function text(value: string, max: number, what: string, required = false): string {
  const trimmed = value.trim();
  if (required && trimmed === "") fail(`Give the ${what} a name.`);
  if (trimmed.length > max) fail(`The ${what} can be at most ${max} characters.`);
  return trimmed;
}

function whole(value: number, [min, max]: readonly [number, number], what: string): number {
  if (!Number.isInteger(value) || value < min || value > max) fail(`${what} must be a whole number from ${min} to ${max}.`);
  return value;
}

const DICE_WORDS = `${LIMITS.dice[0]} to ${LIMITS.dice[1]} dice, d4, d6, d8, d10, d12 or d20`;

function attackModifier(value: number | string): number | string {
  const read = readAttackModifier(value);
  if (read === null) fail(`The attack modifier must be a whole number from ${LIMITS.modifier[0]} to ${LIMITS.modifier[1]}, or dice such as +2d4 (${DICE_WORDS}).`);
  return read;
}

function countdown(value: number | string, feature: string): number | string {
  const read = readCountdown(value);
  if (read === null) {
    fail(`The countdown of ${feature} must be a whole number from ${LIMITS.countdown[0]} to ${LIMITS.countdown[1]}, or a label such as Countdown (Loop 1d6) (${DICE_WORDS}).`);
  }
  return read;
}

/** The draft checked and trimmed, or a RuleError (ENCOUNTER_RULE) naming the first field that is wrong. */
export function validateCustom(draft: CustomAdversaryInput): CustomAdversaryInput {
  const name = text(draft.name, LIMITS.name, "adversary", true);
  const tier = whole(draft.tier, [1, 4], "Tier");
  const hordePerHp = draft.type === "Horde" && draft.hordePerHp !== undefined ? whole(draft.hordePerHp, LIMITS.hordePerHp, "Creatures per HP") : undefined;
  const { major, severe } = draft.thresholds;
  if (major !== null) whole(major, LIMITS.threshold, "The Major threshold");
  if (severe !== null) whole(severe, LIMITS.threshold, "The Severe threshold");
  if (major !== null && severe !== null && severe <= major) fail("The Severe threshold must be higher than the Major threshold.");
  if (!(RANGES as readonly string[]).includes(draft.attack.range)) fail("Pick the attack's range.");
  if (draft.experiences.length > LIMITS.experiences) fail(`An adversary can have at most ${LIMITS.experiences} Experiences.`);
  if (draft.features.length > LIMITS.features) fail(`An adversary can have at most ${LIMITS.features} features.`);
  return {
    name,
    tier,
    type: draft.type,
    ...(hordePerHp !== undefined ? { hordePerHp } : {}),
    description: text(draft.description, LIMITS.text, "description"),
    motives: text(draft.motives, LIMITS.text, "Motives & Tactics"),
    difficulty: whole(draft.difficulty, LIMITS.difficulty, "Difficulty"),
    thresholds: { major, severe },
    hp: whole(draft.hp, LIMITS.hp, "HP"),
    stress: whole(draft.stress, LIMITS.stress, "Stress"),
    attack: {
      modifier: attackModifier(draft.attack.modifier),
      name: text(draft.attack.name, LIMITS.attackName, "attack", true),
      range: draft.attack.range,
      damage: text(draft.attack.damage, LIMITS.damage, "damage"),
    },
    experiences: draft.experiences.map((e) => ({
      name: text(e.name, LIMITS.experienceName, "Experience", true),
      value: whole(e.value, LIMITS.experienceValue, `Experience ${e.name.trim() || "value"}`),
    })),
    features: draft.features.map((f) => ({
      name: text(f.name, LIMITS.featureName, "feature", true),
      kind: f.kind,
      text: text(f.text, LIMITS.featureText, `text of ${f.name.trim() || "a feature"}`),
      ...(f.fearCost !== undefined ? { fearCost: whole(f.fearCost, LIMITS.fearCost, `The Fear cost of ${f.name.trim()}`) } : {}),
      ...(f.countdown !== undefined ? { countdown: countdown(f.countdown, f.name.trim()) } : {}),
    })),
    // Plan homebrew HB5: carried as they are; Convex checks the resistance's shape and the server the effects text.
    ...(draft.resistance !== undefined ? { resistance: draft.resistance } : {}),
    ...(draft.effects !== undefined ? { effects: draft.effects } : {}),
  };
}

/** The tier's improvised statistics applied to a draft (CB p.208): attack modifier, Difficulty, thresholds (Minions keep "None"). */
export function withImprovisedStats(draft: CustomAdversaryInput, tier: CustomTier): CustomAdversaryInput {
  const stats = IMPROVISED[tier];
  const thresholds = draft.type === "Minion" ? { major: null, severe: null } : { major: stats.major, severe: stats.severe };
  return { ...draft, tier, difficulty: stats.difficulty, thresholds, attack: { ...draft.attack, modifier: stats.modifier } };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)]!;
}

/**
 * HP and Stress for a blank block. The improvised table has no HP or Stress, so they are the median of the SRD blocks
 * of that tier and type (of the tier when none has that type); a Minion has 1 HP (CB p.201).
 */
function typicalHpStress(tier: CustomTier, type: AdversaryType): { hp: number; stress: number } {
  const sameTier = adversaryTable().filter((a) => a.tier === tier && a.source === "core");
  const pool = sameTier.some((a) => a.type === type) ? sameTier.filter((a) => a.type === type) : sameTier;
  const hp = type === "Minion" ? 1 : (median(pool.map((a) => a.hp)) ?? 5);
  return { hp, stress: median(pool.map((a) => a.stress ?? 0)) ?? 1 };
}

/** A blank stat block of `tier` and `type`, prefilled with the improvised statistics (CB p.208). */
export function blank(tier: CustomTier, type: AdversaryType): CustomAdversaryInput {
  const stats = IMPROVISED[tier];
  const base: CustomAdversaryInput = {
    name: "New adversary",
    tier,
    type,
    ...(type === "Horde" ? { hordePerHp: 2 } : {}),
    description: "",
    motives: "",
    difficulty: stats.difficulty,
    thresholds: { major: stats.major, severe: stats.severe },
    ...typicalHpStress(tier, type),
    // Minions deal a flat value, "usually between 1 and 5" (CB p.208).
    attack: { modifier: stats.modifier, name: "Attack", range: "Melee", damage: type === "Minion" ? "1 phy" : stats.damage },
    experiences: [],
    features: [],
  };
  return withImprovisedStats(base, tier);
}

/** The SRD entry's resistance as a custom block stores it (CA2's table), or undefined when it has none. */
function resistanceOf(id: string): CustomResistance | undefined {
  const r = ADVERSARY_RESISTANCE[id];
  if (r === undefined) return undefined;
  return { physical: r.physical, magic: r.magic, ...(r.conditional !== undefined ? { conditional: r.conditional } : {}) };
}

/**
 * A copy of an SRD stat block to edit ("Duplicate & edit"), as the book prints it: a dice attack bonus ("+2d4") and a
 * countdown label (Loop, Decreasing, dice) are kept (HB16), a plain "Countdown (N)" is its number, Stress "None" becomes
 * 0. Plan homebrew HB5: the entry's effect data (JSON text) and resistance come with it.
 */
export function fromSrd(def: AdversaryDef): CustomAdversaryInput & { basedOn: string } {
  const effects = adversaryEffects(def.id);
  const resistance = resistanceOf(def.id);
  return {
    name: def.name,
    tier: def.tier,
    type: def.type,
    ...(def.hordePerHp !== undefined ? { hordePerHp: def.hordePerHp } : {}),
    description: def.description,
    motives: def.motives,
    difficulty: def.difficulty,
    thresholds: { ...def.thresholds },
    hp: def.hp,
    stress: def.stress ?? 0,
    attack: { modifier: def.attack.modifier, name: def.attack.name, range: def.attack.range, damage: def.attack.damage },
    experiences: def.experiences.map((e) => ({ ...e })),
    features: def.features.map((f) => {
      const plain = f.countdown === undefined ? undefined : PLAIN_COUNTDOWN.exec(f.countdown)?.[1];
      return {
        name: f.name,
        kind: f.kind,
        text: f.text,
        ...(f.fearCost !== undefined ? { fearCost: f.fearCost } : {}),
        ...(f.countdown !== undefined ? { countdown: plain === undefined ? f.countdown : Number(plain) } : {}),
      };
    }),
    ...(resistance !== undefined ? { resistance } : {}),
    ...(effects.length > 0 ? { effects: JSON.stringify(effects) } : {}),
    basedOn: def.id,
  };
}

/** The fields of `next` that differ from `prev`: what an edit sends (CL3: only the edited fields). */
export function changedFields(prev: CustomAdversaryInput, next: CustomAdversaryInput): CustomField[] {
  return CUSTOM_FIELDS.filter((field) => JSON.stringify(prev[field] ?? null) !== JSON.stringify(next[field] ?? null));
}

// ---------------------------------------------------------------- features and their effects (HB16)
//
// The stored effects name their feature by its printed name, so an editor links them by position while a draft is open:
// a rename (even through a name another feature has) or a move keeps the link, a removed feature takes its effect with it.

/** One entry of a block's effects text (an `AdversaryFeatureEffect` as JSON). */
export type FeatureEffectEntry = Record<string, unknown>;

/** An effect entry with the index of its feature in the draft; null when no feature has its name (it never runs). */
export type LinkedEffect = { feature: number | null; entry: FeatureEffectEntry };

/** The block's effects, each linked to the first free feature with its name; null when the text is not a list of entries. */
export function linkEffects(features: readonly { name: string }[], effects: string | undefined): LinkedEffect[] | null {
  if (effects === undefined) return [];
  let entries: unknown;
  try {
    entries = JSON.parse(effects);
  } catch {
    return null;
  }
  if (!Array.isArray(entries) || !entries.every((e) => e !== null && typeof e === "object" && !Array.isArray(e))) return null;
  const taken = new Set<number>();
  return (entries as FeatureEffectEntry[]).map((entry) => {
    const feature = features.findIndex((f, i) => !taken.has(i) && f.name.trim() === entry.feature);
    if (feature === -1) return { feature: null, entry };
    taken.add(feature);
    return { feature, entry };
  });
}

/** The links after feature `index` was removed: its effect goes with it. */
export function unlinkFeature(links: readonly LinkedEffect[], index: number): LinkedEffect[] {
  return links.filter((l) => l.feature !== index).map((l) => (l.feature !== null && l.feature > index ? { ...l, feature: l.feature - 1 } : l));
}

/** The links after features `a` and `b` changed places. */
export function swapFeatures(links: readonly LinkedEffect[], a: number, b: number): LinkedEffect[] {
  return links.map((l) => (l.feature === a ? { ...l, feature: b } : l.feature === b ? { ...l, feature: a } : l));
}

/** The effects text to store: every entry under its feature's current name, in its old order; undefined for none. */
export function effectsTextOf(links: readonly LinkedEffect[], features: readonly { name: string }[]): string | undefined {
  if (links.length === 0) return undefined;
  return JSON.stringify(links.map(({ feature, entry }) => (feature === null ? entry : { ...entry, feature: features[feature]!.name.trim() })));
}

/** The book's effect of `basedOn`'s feature `name`, as an entry to edit; undefined when the book's block has none. */
export function bookEffect(basedOn: string, name: string): FeatureEffectEntry | undefined {
  const entry = adversaryEffects(basedOn).find((e) => e.feature === name.trim());
  return entry === undefined ? undefined : (JSON.parse(JSON.stringify(entry)) as FeatureEffectEntry);
}
