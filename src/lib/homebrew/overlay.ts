// The homebrew overlay (plan homebrew, architecture 5): a campaign's homebrew rows in Maps keyed by every id they answer
// to. Built once per server call (convex/lib/homebrew.ts `contentOf`) or per client subscription (HomebrewProvider), and
// passed to the resolver leaves (./resolve/*) as `scope.overlay`. Pure; imports no SRD list.
//
// Each row is reachable under its own id (`hb-<key>`, `<source>:homebrew:<key>`) whatever its mode or archive state:
// holders of a beside entry keep it when it is archived, and switching the mode never strands a holder. A live (not
// archived) replacing row is also reachable under its original's id (`basedOn`); an archived one is not, so the
// original comes back. One live replacing row per original is enforced on write (convex/lib/homebrew.ts); if two ever
// meet here, the first one keeps the id.
//
// Never cache an overlay at module level: Convex isolates serve many campaigns.
//
// ```ts
// const overlay = buildOverlay({ cards: [{ key: "fireball", mode: "replace", basedOn: "book-of-ava", … }], features: [], items: [] });
// overlay.cards.get("book-of-ava"); // the row
// overlay.cards.get("hb-fireball"); // the same row
// ```

import { homebrewFeatureId, homebrewId, isBesideFeatureSource } from "./ids";
import type {
  HomebrewAdversaryRow,
  HomebrewArmorRow,
  HomebrewBase,
  HomebrewCardRow,
  HomebrewContent,
  HomebrewFeatureRow,
  HomebrewLootRow,
  HomebrewMark,
  HomebrewWeaponRow,
} from "./types";

export interface HomebrewOverlay {
  readonly cards: ReadonlyMap<string, HomebrewCardRow>;
  readonly features: ReadonlyMap<string, HomebrewFeatureRow>;
  readonly weapons: ReadonlyMap<string, HomebrewWeaponRow>;
  readonly armor: ReadonlyMap<string, HomebrewArmorRow>;
  readonly loot: ReadonlyMap<string, HomebrewLootRow>;
  readonly adversaries: ReadonlyMap<string, HomebrewAdversaryRow>;
}

/** The overlay of a campaign with no homebrew (and of callers without a campaign). */
export const NO_HOMEBREW: HomebrewOverlay = Object.freeze({
  cards: new Map(),
  features: new Map(),
  weapons: new Map(),
  armor: new Map(),
  loot: new Map(),
  adversaries: new Map(),
});

/** Whether the overlay holds nothing. */
export function isEmptyOverlay(overlay: HomebrewOverlay): boolean {
  return (
    overlay.cards.size === 0 &&
    overlay.features.size === 0 &&
    overlay.weapons.size === 0 &&
    overlay.armor.size === 0 &&
    overlay.loot.size === 0 &&
    overlay.adversaries.size === 0
  );
}

/** Adds `row` under its own id and, while it replaces live, under its original's id. */
function put<T extends HomebrewBase>(map: Map<string, T>, ownId: string | null, row: T): void {
  if (ownId !== null && !map.has(ownId)) map.set(ownId, row);
  if (row.mode === "replace" && row.archivedAt === undefined && row.basedOn !== undefined && !map.has(row.basedOn)) map.set(row.basedOn, row);
}

/** The overlay of one campaign's homebrew. */
export function buildOverlay(content: HomebrewContent): HomebrewOverlay {
  const cards = new Map<string, HomebrewCardRow>();
  const features = new Map<string, HomebrewFeatureRow>();
  const weapons = new Map<string, HomebrewWeaponRow>();
  const armor = new Map<string, HomebrewArmorRow>();
  const loot = new Map<string, HomebrewLootRow>();
  const adversaries = new Map<string, HomebrewAdversaryRow>();
  for (const row of content.cards) put(cards, homebrewId(row.key), row);
  for (const row of content.features) put(features, isBesideFeatureSource(row.source) ? homebrewFeatureId(row.source, row.key) : null, row);
  for (const row of content.items) {
    if (row.kind === "weapon") put(weapons, homebrewId(row.key), row);
    else if (row.kind === "armor") put(armor, homebrewId(row.key), row);
    else put(loot, homebrewId(row.key), row);
  }
  for (const row of content.adversaries ?? []) put(adversaries, homebrewId(row.key), row);
  return { cards, features, weapons, armor, loot, adversaries };
}

/** The homebrew mark of a resolved row. */
export function markOf(row: HomebrewBase): HomebrewMark {
  return { key: row.key, mode: row.mode, version: row.version, archived: row.archivedAt !== undefined };
}
