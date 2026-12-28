import { v, type Infer } from "convex/values";

import { TRAIT_IDS, type TraitId } from "../../../src/lib/srd/types";
import { ADVANCEMENT_OPTIONS, CONDITION_UNTIL, CONDITIONS, EFFECT_UNTIL, FEATURE_USE_UNTIL, HELD_DIE_KINDS, HELD_DIE_UNTIL, PRONOUNS_LABELS, SUBCLASS_RANKS } from "../../../src/lib/validation/character-constants";

/**
 * Convex validators for characters (CD19). They describe shapes only; the zod
 * schemas in `src/lib/validation/characters.ts` keep the ranges and
 * cross-field rules and run in the handlers.
 */

export const traitIdValidator = v.union(...TRAIT_IDS.map((t) => v.literal(t)));

export const traitsValidator = v.object(Object.fromEntries(TRAIT_IDS.map((t) => [t, v.number()])) as Record<TraitId, ReturnType<typeof v.number>>);

export const portraitValidator = v.union(
  v.object({ kind: v.literal("asset"), asset: v.string() }),
  v.object({ kind: v.literal("upload"), storageId: v.string() }),
);

/**
 * The portrait close-up (plan portrait-frame, PZ1; zod `portraitFrameSchema`, which keeps the ranges): zoom 1..3, the
 * focal point x and y in percent, 0..100. Helpers: src/lib/party/portrait-frame.ts.
 */
export const portraitFrameValidator = v.object({ zoom: v.number(), x: v.number(), y: v.number() });

/** How the `pronouns` field is labelled (dcm-bxp.35): "gender" (the default when missing) or "pronouns". */
export const pronounsLabelValidator = v.union(...PRONOUNS_LABELS.map((l) => v.literal(l)));

/** `coins?` (0–9): the Gold coins optional rule (CB p.104, plan rule-switches OSC); widened, unset reads as 0. */
export const goldValidator = v.object({ handfuls: v.number(), bags: v.number(), chest: v.boolean(), coins: v.optional(v.number()) });

const ancestryValidator = v.union(
  v.object({ kind: v.literal("single"), id: v.string() }),
  v.object({ kind: v.literal("mixed"), first: v.string(), second: v.string(), name: v.string() }),
  v.object({ kind: v.literal("shapeshifter"), form: v.string(), feature: v.string() }),
);

/**
 * The wizard draft (`characterDraftSchema`). `ancestry.kind` is a plain string
 * here so callers that build the draft without literal types still compile;
 * `ancestryChoiceSchema` narrows it in the handler.
 */
export const characterDraftValidator = v.object({
  classId: v.string(),
  subclassId: v.string(),
  ancestry: v.union(
    v.object({ kind: v.string(), id: v.string() }),
    v.object({ kind: v.string(), first: v.string(), second: v.string(), name: v.string() }),
    v.object({ kind: v.string(), form: v.string(), feature: v.string() }),
  ),
  communityId: v.string(),
  traits: traitsValidator,
  name: v.string(),
  pronouns: v.string(),
  pronounsLabel: v.optional(pronounsLabelValidator),
  description: v.string(),
  primaryWeaponId: v.string(),
  secondaryWeaponId: v.optional(v.string()),
  armorId: v.string(),
  potion: v.string(),
  classItem: v.string(),
  background: v.array(v.string()),
  experiences: v.array(v.string()),
  /** Purposeful Design (CB p.53, DA11): the index of the Experience that gets the +1. Optional (widened). */
  purposefulExperience: v.optional(v.union(v.literal(0), v.literal(1))),
  domainCards: v.array(v.string()),
  connections: v.array(v.string()),
  portrait: v.optional(portraitValidator),
});

/**
 * An inventory line. `ref` and `count` (homebrew HB1, widened, optional): the SRD loot id or homebrew item id the line
 * stands for, and how many (absent = a plain line of text, one).
 */
export const inventoryItemValidator = v.object({ id: v.string(), name: v.string(), ref: v.optional(v.string()), count: v.optional(v.number()) });

/** `purposefulDesign` (DA11, optional, widened): the Experience a Clank chose for Purposeful Design (+1, CB p.53). */
export const experienceValidator = v.object({ id: v.string(), name: v.string(), value: v.number(), purposefulDesign: v.optional(v.literal(true)) });

/** A sheet edit (`sheetPatchSchema`): every field optional; `null` unequips. */
export const sheetPatchValidator = v.object({
  name: v.optional(v.string()),
  pronouns: v.optional(v.string()),
  pronounsLabel: v.optional(pronounsLabelValidator),
  description: v.optional(v.string()),
  traits: v.optional(traitsValidator),
  evasion: v.optional(v.number()),
  primaryWeaponId: v.optional(v.string()),
  secondaryWeaponId: v.optional(v.union(v.string(), v.null())),
  armorId: v.optional(v.union(v.string(), v.null())),
  inventory: v.optional(v.array(v.union(v.string(), inventoryItemValidator))),
  gold: v.optional(goldValidator),
  experiences: v.optional(v.array(v.object({ id: v.optional(v.string()), name: v.string(), value: v.number(), purposefulDesign: v.optional(v.literal(true)) }))),
  background: v.optional(v.array(v.string())),
  connections: v.optional(v.array(v.string())),
  notes: v.optional(v.string()),
  portrait: v.optional(portraitValidator),
  hpMax: v.optional(v.number()),
  stressMax: v.optional(v.number()),
});

const literals = <T extends string>(values: readonly T[]) => v.union(...values.map((value) => v.literal(value)));

/** D5 sheet parts (T0), mirroring the zod schemas in src/lib/validation/characters.ts. */
export const conditionValidator = literals(CONDITIONS);

const advancementValidator = v.object({
  level: v.number(),
  picks: v.array(v.object({ option: literals(ADVANCEMENT_OPTIONS), tier: v.number(), slot: v.number(), targets: v.optional(v.array(v.string())) })),
  cardId: v.string(),
  tradeOut: v.optional(v.string()),
  tradeIn: v.optional(v.string()),
  experienceId: v.optional(v.string()),
  at: v.optional(v.number()),
});

/** When a condition with provenance ends (dcm-bxp.99.32.1; `CONDITION_UNTIL`). */
export const conditionUntilValidator = literals(CONDITION_UNTIL);

/** A sheet condition's provenance (dcm-bxp.99.32.1; zod `conditionSourceSchema`). */
export const conditionSourceValidator = v.object({
  condition: conditionValidator,
  source: v.string(),
  casterId: v.optional(v.string()),
  until: v.optional(conditionUntilValidator),
  endsWhen: v.optional(v.string()),
});

export const effectValidator = v.object({
  id: v.string(),
  source: v.string(),
  text: v.string(),
  until: literals(EFFECT_UNTIL),
  mods: v.optional(
    v.object({
      evasion: v.optional(v.number()),
      attack: v.optional(v.number()),
      damage: v.optional(v.number()),
      trait: v.optional(v.object({ id: traitIdValidator, delta: v.number() })),
    }),
  ),  /** Who cast it / which instance it targets (V4, dcm-lztq, dcm-qxb6; zod effectSchema). */
  casterId: v.optional(v.string()),
  targetInstanceId: v.optional(v.string()),
});

export const heldDieValidator = v.object({
  id: v.string(),
  kind: literals(HELD_DIE_KINDS),
  sides: v.number(),
  value: v.optional(v.number()),
  until: literals(HELD_DIE_UNTIL),
  fromCharacterId: v.optional(v.string()),
});

const classStateValidator = v.object({
  unstoppable: v.optional(v.object({ value: v.number(), max: v.number() })),
  focus: v.optional(v.string()),
  strangeNumber: v.optional(v.number()),
  marked: v.optional(v.string()),
  getInGetOut: v.optional(v.boolean()),
  comboDie: v.optional(v.number()),
  favor: v.optional(v.number()),
  hexes: v.optional(v.array(v.string())),
  /** Martial Artist stances and Focus (`martialStateSchema`, plan sheet-drawer SD0, Q5; widened). */
  martial: v.optional(v.object({ known: v.array(v.string()), active: v.optional(v.string()), focus: v.number() })),
});

/**
 * The D5 fields. Optional here although `readSheet` always fills them: a view
 * built without them (older fixtures, a placeholder) stays valid.
 */
const d5SheetFields = {
  hopeSlotBonus: v.optional(v.number()),
  subclassRank: v.optional(literals(SUBCLASS_RANKS)),
  /** `spellcastTrait`: the Spellcast trait chosen when multiclassing (CB 111, SS2). */
  multiclass: v.optional(v.object({ classId: v.string(), domainId: v.string(), subclassId: v.string(), spellcastTrait: v.optional(traitIdValidator) })),
  advancements: v.optional(v.array(advancementValidator)),
  levelUpPending: v.optional(v.boolean()),
  conditions: v.optional(v.array(conditionValidator)),
  /** dcm-bxp.99.32.1 (widened): where each condition came from and when it ends. */
  conditionSources: v.optional(v.array(conditionSourceValidator)),
  effects: v.optional(v.array(effectValidator)),
  heldDice: v.optional(v.array(heldDieValidator)),
  /** `until` gained `scene` (plan sheet-drawer SD0, Q7; widened, every stored entry still conforms). */
  featureUses: v.optional(v.array(v.object({ key: v.string(), until: literals(FEATURE_USE_UNTIL) }))),
  classState: v.optional(classStateValidator),
  wither: v.optional(v.number()),
  journeyEnds: v.optional(v.boolean()),
  /** Feature slot bonuses already applied (SS1). */
  slotBonuses: v.optional(v.array(v.string())),
  /** Slayer Dice, Know the Tide tokens and the Lunar Phases die (`sessionFeaturesSchema`, session-features F0). */
  sessionFeatures: v.optional(
    v.object({
      slayerDice: v.optional(v.number()),
      slayerClaim: v.optional(v.string()),
      tideTokens: v.optional(v.number()),
      moonDie: v.optional(v.number()),
    }),
  ),
  /** Tokens on domain cards (`cardTokensSchema`, plan combat-actions CA0): one `{cardId, count}` per card holding any. */
  cardTokens: v.optional(v.array(v.object({ cardId: v.string(), count: v.number() }))),
  /** Named creature tokens on the PC (V4, dcm-wiwi; zod creatureTokens). */
  creatureTokens: v.optional(v.array(v.object({ name: v.string(), count: v.number() }))),
  /** A lowered maximum loadout (Andaluria's Reanimated, HF p.153; bead dcm-psg9; zod loadoutMax). Absent = 5. */
  loadoutMax: v.optional(v.number()),
  /** Homebrew features the GM gave this character (homebrew HB1, Q1 a; zod homebrewFeatures): feature ids. Absent = none. */
  homebrewFeatures: v.optional(v.array(v.string())),
  /**
   * Homebrew features that take the place of one the character has (homebrew HB12b, Q1 a, widened; zod
   * homebrewReplaces): while `given` (one of `homebrewFeatures`) is held, `replaced` is not. Absent = nothing is replaced.
   */
  homebrewReplaces: v.optional(v.array(v.object({ given: v.string(), replaced: v.string() }))),
};

/** The current sheet (`characterSheetSchema`, version 2) as queries return it. Keep in step with the zod schema. */
export const sheetValidator = v.object({
  name: v.string(),
  pronouns: v.string(),
  pronounsLabel: v.optional(pronounsLabelValidator),
  description: v.string(),
  level: v.number(),
  classId: v.string(),
  subclassId: v.string(),
  ancestry: ancestryValidator,
  communityId: v.string(),
  transformationId: v.optional(v.string()),
  traits: traitsValidator,
  traitMarks: v.record(v.string(), v.number()),
  evasion: v.number(),
  hpMax: v.number(),
  hp: v.number(),
  stressMax: v.number(),
  stress: v.number(),
  hope: v.number(),
  scars: v.number(),
  armorMarked: v.number(),
  proficiency: v.number(),
  primaryWeaponId: v.string(),
  secondaryWeaponId: v.optional(v.string()),
  armorId: v.optional(v.string()),
  inventory: v.array(inventoryItemValidator),
  gold: goldValidator,
  experiences: v.array(experienceValidator),
  domainCards: v.object({ owned: v.array(v.string()), loadout: v.array(v.string()) }),
  background: v.array(v.string()),
  connections: v.array(v.string()),
  notes: v.string(),
  portrait: v.optional(portraitValidator),
  /** The portrait close-up (PZ1; widened, optional): absent = today's framing. */
  portraitFrame: v.optional(portraitFrameValidator),
  ...d5SheetFields,
});

/**
 * The stored sheet blob as `storedSheet` writes it: the current sheet with its `schemaVersion` (CD3). `characters.sheet`
 * is this validator (narrowed from `v.any()` on 2026-12-28, dcm-bxp.28, CD4): `migrations/characters:versionSheets` had
 * run and `migrations/characters:auditSheets` logged no failing row on production and dev.
 */
export const storedSheetValidator = v.object({ schemaVersion: v.number(), ...sheetValidator.fields });

/**
 * The statuses `characters.setStatus` sets by hand. `away` there benches the
 * character (`away: { reason: "benched" }`, X6); `active` brings them back.
 */
export const characterStatusValidator = v.union(v.literal("active"), v.literal("dead"), v.literal("retired"), v.literal("away"));

/**
 * Every stored status: `away` is a Castle High less-lethal death move (HF 127;
 * set by death moves, cleared only by the GM) or a bench (X6, `setStatus`).
 */
export const storedCharacterStatusValidator = v.union(v.literal("active"), v.literal("dead"), v.literal("retired"), v.literal("away"));

/** The Castle High death-move reasons (HF 127): only the GM returns these. */
const deathAwayReasonValidator = v.union(v.literal("infirmary"), v.literal("sentHome"));

/**
 * Why an `away` character is gone: a Castle High death move (HF 127), or
 * `benched` by its player or the GM (X6). Widened from the two death reasons;
 * every stored row still conforms, so there is no migration.
 * `requested: true` (LL1): a player's death move picked the reason and the GM
 * has not yet confirmed or changed it (`deathMoves.settleAway`). Absent means
 * final, so rows stored before LL1 stay settled.
 */
export const awayValidator = v.object({
  reason: v.union(deathAwayReasonValidator, v.literal("benched")),
  note: v.optional(v.string()),
  requested: v.optional(v.literal(true)),
});

/**
 * `away` as the views return it: the death-move reasons only. A benched
 * character comes back with `benched: true` instead, so readers that label
 * the death reasons keep their exhaustive maps.
 */
const awayViewValidator = v.object({ reason: deathAwayReasonValidator, note: v.optional(v.string()) });

/**
 * One character as `get` and `listByCampaign` return it. Only editors get an
 * uploaded portrait's storage id (others see `"hidden"` and use `portraitUrl`).
 * `corrupt: true` marks a sheet that failed to read: `listByCampaign` returns
 * it with a placeholder sheet and `canEdit: false` instead of failing the list.
 */
export const characterViewValidator = v.object({
  _id: v.id("characters"),
  ownerId: v.id("users"),
  status: storedCharacterStatusValidator,
  /** Set while `status` is `away` after a Castle High death move. */
  away: v.optional(awayViewValidator),
  /** Set while `status` is `away` because the character is benched (X6). */
  benched: v.optional(v.literal(true)),
  sheet: sheetValidator,
  /** Resolved URL of an uploaded portrait, or null. */
  portraitUrl: v.union(v.string(), v.null()),
  canEdit: v.boolean(),
  mine: v.boolean(),
  updatedAt: v.number(),
  corrupt: v.optional(v.literal(true)),
});

export type CharacterView = Infer<typeof characterViewValidator>;
