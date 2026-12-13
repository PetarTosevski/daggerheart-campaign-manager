// Campaign homebrew (plan homebrew, HB1): the plain shapes of a campaign's homebrew rows as the overlay and the
// resolver read them, shared by the server (convex/lib/homebrew.ts builds them from the tables) and the client (the
// HomebrewProvider builds them from `homebrew.content`). Pure: no framework imports, and no SRD list (type imports
// only), so a module that holds the overlay never pulls an SRD table into its bundle.
//
// A row either replaces its original (`mode: "replace"`, `basedOn` = the original's id: the original's id resolves to
// the row in this campaign) or sits beside it (`mode: "beside"`, a new id from ./ids.ts). Its own id (`hb-<key>`, or
// `<source>:homebrew:<key>` for a feature) resolves in either mode. `effects` is JSON text in the effect vocabulary of
// its kind (docs/data-model.md, "Homebrew"); absent = no effect data (the entry shows its text and runs nothing).

import type { AdversaryFeatureKind, AdversaryType, DomainCardType, DomainId, Range, TraitId } from "../srd/types";

/**
 * The version of a homebrew row's shape and of its `effects` text (rule 7): the `schemaVersion` stored on the row and
 * passed to HB2's `readEffect` / `validateEffect`. Equal to `EFFECT_SCHEMA_VERSION` (./effect-schema/validate.ts,
 * checked in tests/unit/homebrew/resolver.test.ts); not imported from there, which would pull zod into every holder.
 */
export const HOMEBREW_SCHEMA_VERSION = 1;

/** Replace the original in this campaign, or sit beside it as a separate entry (user decision 2026-12-12). */
export const HOMEBREW_MODES = ["replace", "beside"] as const;
export type HomebrewMode = (typeof HOMEBREW_MODES)[number];

/**
 * The feature sources homebrew covers (Q1 a: class, subclass, ancestry and community features; a class's Hope
 * feature is a class feature that can only be replaced, since `hope:<class>` ids have no slug for a beside id).
 */
export const HOMEBREW_FEATURE_SOURCES = ["hope", "class", "subclass", "ancestry", "community"] as const;
export type HomebrewFeatureSource = (typeof HOMEBREW_FEATURE_SOURCES)[number];

/** The kinds of homebrew item (`homebrewItems.kind`). */
export const HOMEBREW_ITEM_KINDS = ["weapon", "armor", "loot"] as const;
export type HomebrewItemKind = (typeof HOMEBREW_ITEM_KINDS)[number];

/** The fields every homebrew row has, whatever its table. */
export interface HomebrewBase {
  /** Unique per table and campaign; the row's own id is built from it (./ids.ts). */
  key: string;
  mode: HomebrewMode;
  /** The original's id (SRD id) for a copy; absent for an entry made from scratch. */
  basedOn?: string;
  schemaVersion: number;
  /** Effect data as JSON text; absent = none. */
  effects?: string;
  /** Bumped on every write; a write based on another version refuses with HOMEBREW_CHANGED. */
  version: number;
  /** Archived ("deleted"): out of every picker, holders keep it; an archived replacing row gives the original back. */
  archivedAt?: number;
}

/** A printed feature line on a weapon or armor (CB p.124). */
export interface HomebrewItemFeature {
  name: string;
  text: string;
}

export interface HomebrewCardRow extends HomebrewBase {
  name: string;
  domain: DomainId;
  level: number;
  type: DomainCardType;
  recallCost: number;
  text: string;
}

export interface HomebrewFeatureRow extends HomebrewBase {
  source: HomebrewFeatureSource;
  name: string;
  text: string;
}

export interface HomebrewWeaponRow extends HomebrewBase {
  kind: "weapon";
  name: string;
  slot: "primary" | "secondary";
  category: "physical" | "magic";
  tier: 1 | 2 | 3 | 4;
  trait: TraitId | "choice";
  range: Range;
  damage: string;
  damageType: "physical" | "magic" | "either";
  burden: "one-handed" | "two-handed" | "barehanded";
  feature: HomebrewItemFeature | null;
}

export interface HomebrewArmorRow extends HomebrewBase {
  kind: "armor";
  name: string;
  tier: 1 | 2 | 3 | 4;
  baseThresholds: { major: number; severe: number };
  baseScore: number;
  feature: HomebrewItemFeature | null;
}

export interface HomebrewLootRow extends HomebrewBase {
  kind: "loot";
  name: string;
  /** A reusable item or a consumable (CB p.129-133). */
  lootKind: "item" | "consumable";
  text: string;
}

export type HomebrewItemRow = HomebrewWeaponRow | HomebrewArmorRow | HomebrewLootRow;

/** A homebrew adversary: a `customAdversaries` row with a `mode` (rows without one are today's custom blocks). */
export interface HomebrewAdversaryRow extends HomebrewBase {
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
  attack: { modifier: number | string; name: string; range: string; damage: string };
  experiences: { name: string; value: number }[];
  features: { name: string; kind: AdversaryFeatureKind; text: string; fearCost?: number; countdown?: number | string }[];
}

/**
 * A campaign's homebrew as the overlay is built from it. `adversaries` is the GM's only: the content a player receives
 * never holds it (plan risk "Leaks").
 */
export interface HomebrewContent {
  cards: readonly HomebrewCardRow[];
  features: readonly HomebrewFeatureRow[];
  items: readonly HomebrewItemRow[];
  adversaries?: readonly HomebrewAdversaryRow[];
}

/** Marks a resolved entry as homebrew (docs/glossary.md, "Homebrew": shown wherever its name shows). */
export interface HomebrewMark {
  key: string;
  mode: HomebrewMode;
  version: number;
  archived: boolean;
}
