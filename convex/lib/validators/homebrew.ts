import { v, type Infer } from "convex/values";

import type { DomainId } from "../../../src/lib/srd/types";
import { HOMEBREW_FEATURE_SOURCES, HOMEBREW_MODES } from "../../../src/lib/homebrew/types";
import { traitIdValidator } from "./characters";

/**
 * Validators of the homebrew tables (plan homebrew HB1, `convex/tables/homebrew.ts`), defined once (CD19). Printed
 * fields are typed; `effects` is JSON text in the effect vocabulary (Convex allows 16 levels of nesting and SRD effect
 * entries reach 25), read only through src/lib/homebrew/resolve and checked on write by HB2's validator, with the row's
 * `schemaVersion` (rule 7). Caps the validators cannot express are in src/lib/homebrew/limits.ts.
 */

export const homebrewModeValidator = v.union(...HOMEBREW_MODES.map((m) => v.literal(m)));

/** The fields every homebrew row has (src/lib/homebrew/types.ts `HomebrewBase`), plus its campaign and times. */
export const homebrewBaseFields = {
  campaignId: v.id("campaigns"),
  /** Unique per table and campaign (`isHomebrewKey`); the row's own id is built from it. */
  key: v.string(),
  mode: homebrewModeValidator,
  /** The original's SRD id for a copy; absent for an entry made from scratch. */
  basedOn: v.optional(v.string()),
  schemaVersion: v.number(),
  /** Effect data as JSON text; absent = none. */
  effects: v.optional(v.string()),
  /** Bumped on every write; a write based on another version refuses with HOMEBREW_CHANGED. */
  version: v.number(),
  /** Archived ("deleted"): holders keep it; an archived replacing row gives the original back. */
  archivedAt: v.optional(v.number()),
  createdAt: v.number(),
  updatedAt: v.number(),
};

const DOMAIN_IDS = ["arcana", "blade", "bone", "codex", "grace", "midnight", "sage", "splendor", "valor", "dread"] as const satisfies readonly DomainId[];
// Every DomainId is listed (compile-time check).
const allDomains: Exclude<DomainId, (typeof DOMAIN_IDS)[number]> extends never ? true : false = true;
void allDomains;

const tierValidator = v.union(v.literal(1), v.literal(2), v.literal(3), v.literal(4));
const itemFeatureValidator = v.union(v.object({ name: v.string(), text: v.string() }), v.null());

export const homebrewCardFields = {
  ...homebrewBaseFields,
  name: v.string(),
  domain: v.union(...DOMAIN_IDS.map((d) => v.literal(d))),
  level: v.number(),
  type: v.union(v.literal("ability"), v.literal("spell"), v.literal("grimoire")),
  recallCost: v.number(),
  text: v.string(),
};

export const homebrewFeatureFields = {
  ...homebrewBaseFields,
  source: v.union(...HOMEBREW_FEATURE_SOURCES.map((s) => v.literal(s))),
  name: v.string(),
  text: v.string(),
};

export const homebrewWeaponValidator = v.object({
  ...homebrewBaseFields,
  kind: v.literal("weapon"),
  name: v.string(),
  slot: v.union(v.literal("primary"), v.literal("secondary")),
  category: v.union(v.literal("physical"), v.literal("magic")),
  tier: tierValidator,
  trait: v.union(traitIdValidator, v.literal("choice")),
  range: v.union(v.literal("Melee"), v.literal("Very Close"), v.literal("Close"), v.literal("Far"), v.literal("Very Far")),
  damage: v.string(),
  damageType: v.union(v.literal("physical"), v.literal("magic"), v.literal("either")),
  burden: v.union(v.literal("one-handed"), v.literal("two-handed"), v.literal("barehanded")),
  feature: itemFeatureValidator,
});

export const homebrewArmorValidator = v.object({
  ...homebrewBaseFields,
  kind: v.literal("armor"),
  name: v.string(),
  tier: tierValidator,
  baseThresholds: v.object({ major: v.number(), severe: v.number() }),
  baseScore: v.number(),
  feature: itemFeatureValidator,
});

export const homebrewLootValidator = v.object({
  ...homebrewBaseFields,
  kind: v.literal("loot"),
  name: v.string(),
  lootKind: v.union(v.literal("item"), v.literal("consumable")),
  text: v.string(),
});

/** A weapon, an armor or a loot item / consumable. */
export const homebrewItemValidator = v.union(homebrewWeaponValidator, homebrewArmorValidator, homebrewLootValidator);
export type HomebrewItemDoc = Infer<typeof homebrewItemValidator>;

/** The tables a homebrew entry lives in (`customAdversaries` holds the adversaries, widened). */
export const HOMEBREW_TABLES = ["homebrewCards", "homebrewFeatures", "homebrewItems", "customAdversaries"] as const;
export type HomebrewTable = (typeof HOMEBREW_TABLES)[number];
export const homebrewTableValidator = v.union(...HOMEBREW_TABLES.map((t) => v.literal(t)));

/** One older version of an entry (`homebrewRevisions`): the row's printed fields and effects as JSON text. */
export const homebrewRevisionFields = {
  campaignId: v.id("campaigns"),
  table: homebrewTableValidator,
  entryId: v.union(v.id("homebrewCards"), v.id("homebrewFeatures"), v.id("homebrewItems"), v.id("customAdversaries")),
  /** The entry's `version` this snapshot was. */
  version: v.number(),
  /** The row without its id, campaign and times, as JSON text. */
  snapshot: v.string(),
  schemaVersion: v.number(),
  createdAt: v.number(),
  createdBy: v.id("users"),
};

/** How many rows of each homebrew table the campaign holds (archived included): `campaigns.homebrewCounts`. */
export const homebrewCountsValidator = v.object({
  cards: v.number(),
  features: v.number(),
  items: v.number(),
  adversaries: v.number(),
});
export type HomebrewCounts = Infer<typeof homebrewCountsValidator>;
