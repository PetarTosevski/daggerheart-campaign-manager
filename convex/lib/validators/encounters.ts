import { v, type Infer } from "convex/values";

import { CONDITION_UNTIL } from "../../../src/lib/validation/character-constants";
import { homebrewModeValidator } from "./homebrew";

/**
 * Validators of the adversary and encounter tables (D8, `convex/tables/encounters.ts`), defined once (CD19).
 * All typed, no blob, so no `schemaVersion`. Length and count caps the validators cannot express are checked by
 * the helpers in `convex/lib/encounters.ts`.
 */

/** An encounter's life: prepared, being played, finished. At most one `running` per campaign. */
export const ENCOUNTER_STATUSES = ["draft", "running", "ended"] as const;
export const encounterStatusValidator = v.union(...ENCOUNTER_STATUSES.map((s) => v.literal(s)));
export type EncounterStatus = (typeof ENCOUNTER_STATUSES)[number];

/**
 * Battle Points adjustments (CB p.197): easy −1 (less difficult or shorter), twoSolo −2 (2 or more Solos),
 * dmg −2 (+1d4 or +2 to all adversary damage), lowTier +1 (an adversary from a lower tier), noBig +1 (no
 * Bruisers, Hordes, Leaders or Solos), hard +2 (more dangerous or longer).
 */
export const BP_ADJUSTMENTS = ["easy", "twoSolo", "dmg", "lowTier", "noBig", "hard"] as const;
export const bpAdjustmentValidator = v.union(...BP_ADJUSTMENTS.map((a) => v.literal(a)));
export type BpAdjustment = (typeof BP_ADJUSTMENTS)[number];

/** Conditions the tracker toggles on an instance (CB p.102, plus Distracted from the Bard's Make a Scene). */
export const ENCOUNTER_CONDITIONS = ["hidden", "restrained", "vulnerable", "distracted"] as const;
export const encounterConditionValidator = v.union(...ENCOUNTER_CONDITIONS.map((c) => v.literal(c)));
export type EncounterCondition = (typeof ENCOUNTER_CONDITIONS)[number];

/** An instance condition's provenance (dcm-bxp.99.32.1; the sheet's is `conditionSourceValidator`). */
export const instanceConditionSourceValidator = v.object({
  condition: encounterConditionValidator,
  source: v.string(),
  casterId: v.optional(v.string()),
  until: v.optional(v.union(...CONDITION_UNTIL.map((u) => v.literal(u)))),
  endsWhen: v.optional(v.string()),
});
export type InstanceConditionSource = Infer<typeof instanceConditionSourceValidator>;

/** Adversary types (CB p.194). A Horde's "(N/HP)" is stored apart, as `hordePerHp`. */
export const ADVERSARY_TYPES = [
  "Bruiser",
  "Horde",
  "Leader",
  "Minion",
  "Ranged",
  "Skulk",
  "Social",
  "Solo",
  "Standard",
  "Support",
] as const;
export const adversaryTypeValidator = v.union(...ADVERSARY_TYPES.map((t) => v.literal(t)));

/** Feature kinds (CB p.194, plus Evolution from HF p.61). */
export const FEATURE_KINDS = ["passive", "action", "reaction", "evolution"] as const;
export const featureKindValidator = v.union(...FEATURE_KINDS.map((k) => v.literal(k)));

/** How a creature takes one damage type (CB p.99): halve it, take none, or take it as is. Same values as CA2's table. */
export const RESISTANCE_LEVELS = ["none", "resistant", "immune"] as const;
export const resistanceLevelValidator = v.union(...RESISTANCE_LEVELS.map((l) => v.literal(l)));
export type ResistanceLevel = (typeof RESISTANCE_LEVELS)[number];

/**
 * Resistance and immunity per damage type (plan combat-actions CA0, Q8; CB p.99). `conditional`: the resistance holds
 * only in a state the engine cannot see ("While underground"); the text names it, and the instance's
 * `resistanceActive` switches it on (a GM toggle). Absent = always on. Shape of `AdversaryResistance`
 * (src/lib/srd/adversary-resistance.ts) without its display fields.
 */
export const resistanceValidator = v.object({
  physical: resistanceLevelValidator,
  magic: resistanceLevelValidator,
  conditional: v.optional(v.string()),
});
export type Resistance = Infer<typeof resistanceValidator>;

/** The Defined Ranges in the effect vocabulary's form (src/lib/domain/card-effects/types.ts `Range`). */
export const VOCABULARY_RANGES = ["melee", "veryClose", "close", "far", "veryFar"] as const;
const vocabularyRangeValidator = v.union(...VOCABULARY_RANGES.map((r) => v.literal(r)));

/** How long an instance modifier lasts: until the GM clears it, the instance's next attack, the end of the scene, or for good. */
export const INSTANCE_EFFECT_UNTIL = ["temporary", "hit", "scene", "permanent"] as const;

/**
 * A modifier on one adversary instance from a card or a feature (plan combat-actions CA0): Glyph of Nightfall "reducing
 * the target's Difficulty", Corrosive Projectile's Corroded, a feature's attack or damage bonus. The engine adds the
 * deltas; the GM ends it from the tracker. The fields mirror the card vocabulary's `Mod`s an adversary can carry
 * (src/lib/domain/card-effects/types.ts).
 */
export const instanceEffectValidator = v.object({
  id: v.string(),
  /** What made it, e.g. "Glyph of Nightfall". */
  source: v.string(),
  label: v.string(),
  difficulty: v.optional(v.number()),
  attack: v.optional(v.number()),
  damage: v.optional(v.number()),
  /** Chains of Affliction: the targets of its hits mark this many more (negative: fewer) HP. */
  hpMarked: v.optional(v.number()),
  /** Blighting Strike: its next successful attack deals half damage. */
  halfDamage: v.optional(v.boolean()),
  /** Goad Them On: its next attack is made with disadvantage. */
  disadvantage: v.optional(v.boolean()),
  /**
   * Plan lanes-2, lane E7 (dcm-gx3; widened, absent = none): Evolution (HF p.61). `standardAttack` replaces the stat
   * block's standard attack while the modifier lasts (Enraged Mountain Troll's "Claw Swipe: Very Close | 1d10+3 phy",
   * HF p.65; Vampire Lord Hellwing's Claws, HF p.88); `range` and `damage` in the stat block's printed form.
   * `featuresRemoved` / `featuresAdded`: printed feature names the instance loses / gains ("loses their Stolen Armor and
   * Flail Swipe features … gain the Double Swipe feature"). Adding optional fields is a widen only: no stored row changes.
   */
  standardAttack: v.optional(v.object({ name: v.string(), range: v.string(), damage: v.string() })),
  featuresRemoved: v.optional(v.array(v.string())),
  featuresAdded: v.optional(v.array(v.string())),
  /** Lane E7 round 3 (dcm-qw4f; Seven-Headed, HF p.92: "Permanently remove the Elemental Breath option"): `choose` options gone for good. */
  optionsRemoved: v.optional(v.array(v.object({ feature: v.string(), choose: v.string(), option: v.string() }))),
  /**
   * Plan lanes-2, lane E7 round 3 (widened, absent = none; a widen only, no stored row changes). `moveLimit` (`Mod
   * moveLimit`; Creeping Fire, CB p.216: "can only move within Very Close range"; Hurricane, CB p.339: "can't move against
   * the wind"): `maxRange` in vocabulary form, `direction` the wind direction already resolved from the use's choice (one
   * of the eight map directions; dcm-3oe, dcm-wuu). `forcedMoveReduce` (`Mod forcedMoveReduce`; Immovable Object, CB
   * p.230: "two fewer ranges"; dcm-1yo): ranges taken off a forced move. E4's moveRules reads both.
   */
  moveLimit: v.optional(v.object({ maxRange: v.optional(vocabularyRangeValidator), direction: v.optional(v.string()), text: v.optional(v.string()) })),
  forcedMoveReduce: v.optional(v.number()),
  /**
   * Lane E7 round 3 (dcm-3ag5; Transform, HF p.142-143: "While she embodies a form, she uses its statistics and
   * features"): the SRD stat block (slug) the instance now uses, keeping its marked HP and Stress. The latest one counts.
   */
  form: v.optional(v.string()),
  /**
   * Lane E7 round 3 (dcm-f70y, dcm-iedr, dcm-b77): a condition's entry fields on an instance. `condition`: the standard
   * condition or tag this modifier belongs to (it goes with it). `endsOn` / `endsOnCaster`: end events (`EndEvent` names)
   * on the bearer / on `casterId` (a character or instance id). `endsOnRoll`: the next roll that ends it. `escape`: how the
   * bearer can break free (Restrained's escape roll). `recorded`: a number the use recorded (Words of Discord's -5 lives
   * in the campaign memory instead). `endFear`: the Fear a `gmSpendsFear` end costs.
   */
  condition: v.optional(v.string()),
  casterId: v.optional(v.string()),
  endsOn: v.optional(v.array(v.string())),
  endsOnCaster: v.optional(v.array(v.string())),
  endsOnRoll: v.optional(v.object({ roll: v.string(), by: v.optional(v.union(v.literal("bearer"), v.literal("caster"))), result: v.optional(v.string()) })),
  escape: v.optional(v.object({ traits: v.optional(v.array(v.string())), difficulty: v.optional(v.number()), attack: v.optional(v.boolean()) })),
  recorded: v.optional(v.number()),
  endFear: v.optional(v.number()),
  until: v.union(...INSTANCE_EFFECT_UNTIL.map((u) => v.literal(u))),
});
export type InstanceEffect = Infer<typeof instanceEffectValidator>;

/**
 * One limited feature use of an instance (`encounterAdversaries.featureUses`, AA2b). `scene` is the encounter's
 * `startedAt` when it was used. AA2c (widened, absent = none): `session`, the live session's `sessionStartedAt`, on a
 * "once per session" use made while a session runs; such an entry counts until that session ends, across encounters.
 */
export const instanceFeatureUseValidator = v.object({
  key: v.string(),
  until: v.union(v.literal("rest"), v.literal("longRest"), v.literal("session"), v.literal("gmTurn"), v.literal("day"), v.literal("week")),
  scene: v.number(),
  session: v.optional(v.number()),
});
export type InstanceFeatureUse = Infer<typeof instanceFeatureUseValidator>;

/** Where an instance's stat block comes from: an SRD entry by its slug, or one of the campaign's custom adversaries. */
export const adversarySourceValidator = v.union(
  v.object({ kind: v.literal("srd"), adversaryId: v.string() }),
  v.object({ kind: v.literal("custom"), customId: v.id("customAdversaries") }),
);
export type AdversarySource = Infer<typeof adversarySourceValidator>;

/** An instance's numbers, copied from its stat block when added; later edits to the block do not move live pips. null = "None". */
export const instanceStatsValidator = v.object({
  difficulty: v.number(),
  major: v.union(v.number(), v.null()),
  severe: v.union(v.number(), v.null()),
  hpMax: v.number(),
  stressMax: v.number(),
});
export type InstanceStats = Infer<typeof instanceStatsValidator>;

export const encounterFields = {
  campaignId: v.id("campaigns"),
  name: v.string(),
  status: encounterStatusValidator,
  /** Party size for the Battle Points budget, 1..12 (CB p.197 "the number of PCs in combat"). */
  pcs: v.number(),
  /** Unique, at most one of each. */
  adjustments: v.array(bpAdjustmentValidator),
  /** The GM turn number, from 1; spotlight counts reset when it moves on. */
  gmTurn: v.number(),
  notes: v.optional(v.string()),
  createdAt: v.number(),
  updatedAt: v.number(),
  startedAt: v.optional(v.number()),
  endedAt: v.optional(v.number()),
};

export const encounterAdversaryFields = {
  campaignId: v.id("campaigns"),
  encounterId: v.id("encounters"),
  source: adversarySourceValidator,
  /** "Bear 2". */
  label: v.string(),
  order: v.number(),
  /** Summoned adversaries cost no Battle Points (CB p.197). */
  summoned: v.boolean(),
  /** A Minion group's size, 1..30 (one row per group). */
  minionCount: v.optional(v.number()),
  stats: instanceStatsValidator,
  /** Marked HP and Stress. */
  hp: v.number(),
  stress: v.number(),
  defeated: v.boolean(),
  conditions: v.array(encounterConditionValidator),
  /**
   * dcm-bxp.99.32.1 (widened, absent = unknown): where each of `conditions` came from and when it ends, for the stat
   * block's "From Vicious Entangle (Moss) - until it breaks free". One entry per condition; `casterId` is the caster's
   * id as a plain string (a character's or another instance's). At most one per encounter condition.
   */
  conditionSources: v.optional(v.array(instanceConditionSourceValidator)),
  /** The GM's own condition labels (Cursed, Glowing, …). */
  tags: v.array(v.string()),
  /** Times spotlighted in GM turn `spotlightTurn`. */
  spotlights: v.number(),
  spotlightTurn: v.number(),
  note: v.optional(v.string()),
  updatedAt: v.number(),
  /** Copied from the stat block when added (CA2's table or the custom block) or set by the GM (Q8). Absent = none. */
  resistance: v.optional(resistanceValidator),
  /** The GM's toggle for a `conditional` resistance (Q8). Absent = off. */
  resistanceActive: v.optional(v.boolean()),
  /** Card and feature modifiers on this instance (CA0). Absent = none. */
  effects: v.optional(v.array(instanceEffectValidator)),
  /**
   * Tokens on this instance's stat block (plan combat-actions AA1): the Zombie's "a token on their stat block", the
   * Candlemaker's five, a Pool. Read by `tokens` requirements and the `tokens` outcome of adversary features. Absent = 0.
   */
  tokens: v.optional(v.number()),
  /**
   * Limited feature uses of this instance (plan combat-actions AA2b; widened, absent = none): "Once per scene" and the
   * like (TASK-CA-AA1 Q4). `key` is `adversaryFeatureUseKey`, `until` the limit's period as the runner records it, `scene`
   * the encounter's `startedAt` when it was used: an entry from an earlier run of the encounter no longer counts, so
   * per-scene limits reset when the encounter ends (a restart is a new scene). At most `MAX_INSTANCE_FEATURE_USES`.
   * AA2c: an entry's optional `session` keeps a "once per session" use spent until that session ends
   * (`instanceFeatureUseValidator`).
   */
  featureUses: v.optional(v.array(instanceFeatureUseValidator)),
  /**
   * Plan lanes-2, lane E7 round 3 (dcm-n3mp; widened, absent = none): named tokens a card or feature put on this
   * instance (Encumber's bramble tokens, CB p.218), by name. At most `MAX_CREATURE_TOKEN_KINDS` names.
   */
  creatureTokens: v.optional(v.array(v.object({ name: v.string(), count: v.number() }))),
};

/** The most token names one instance keeps (`creatureTokens`). */
export const MAX_CREATURE_TOKEN_KINDS = 10;

/** The most `featureUses` entries one instance keeps (oldest dropped first). */
export const MAX_INSTANCE_FEATURE_USES = 40;

const thresholdsValidator = v.object({ major: v.union(v.number(), v.null()), severe: v.union(v.number(), v.null()) });
/**
 * Plan homebrew HB16 (widened, user decision 2026-12-26): `modifier` may also be a dice bonus ("+2d4"), as the book's
 * `AdversaryDef.attack`. Writes go through `readAttackModifier` (src/lib/adversaries/custom.ts), which bounds the dice.
 */
const attackValidator = v.object({ modifier: v.union(v.number(), v.string()), name: v.string(), range: v.string(), damage: v.string() });
const experienceValidator = v.object({ name: v.string(), value: v.number() });
const featureValidator = v.object({
  name: v.string(),
  kind: featureKindValidator,
  text: v.string(),
  fearCost: v.optional(v.number()),
  /** N of a plain "Countdown (N)", or (HB16, widened) its printed label ("Countdown (Loop 1d6)"), bounded by `readCountdown`. */
  countdown: v.optional(v.union(v.number(), v.string())),
});

/** A campaign's own stat block (open question 6: yes; "Duplicate & edit" or blank, tracer A5). */
export const customAdversaryFields = {
  campaignId: v.id("campaigns"),
  name: v.string(),
  tier: v.number(),
  type: adversaryTypeValidator,
  hordePerHp: v.optional(v.number()),
  description: v.string(),
  motives: v.string(),
  difficulty: v.number(),
  thresholds: thresholdsValidator,
  hp: v.number(),
  stress: v.number(),
  attack: attackValidator,
  experiences: v.array(experienceValidator),
  features: v.array(featureValidator),
  /** The SRD entry it was duplicated from. */
  basedOn: v.optional(v.string()),
  /** Resistance and immunity from the custom adversary form's picker (Q8, CA0). Absent = none. */
  resistance: v.optional(resistanceValidator),
  createdAt: v.number(),
  updatedAt: v.number(),
  // Homebrew (plan homebrew HB1, widened): set together on a homebrew adversary (`mode` present); a row without `mode`
  // is a custom block as before. Meanings as `homebrewBaseFields` (./homebrew.ts); `effects` holds an
  // `AdversaryFeatureEffect[]` as JSON text.
  key: v.optional(v.string()),
  mode: v.optional(homebrewModeValidator),
  schemaVersion: v.optional(v.number()),
  effects: v.optional(v.string()),
  version: v.optional(v.number()),
  archivedAt: v.optional(v.number()),
};
