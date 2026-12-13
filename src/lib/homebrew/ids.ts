// Homebrew ids (plan homebrew, architecture 4). Pure; imports no SRD list.
//
// - A row's `key` is a slug ([a-z0-9] runs joined by single hyphens, at most HOMEBREW_KEY_MAX characters), unique per
//   table and campaign.
// - Cards, items and adversaries: `hb-<key>`. It matches the card effect id pattern (`card:<id>:<n>`,
//   convex/lib/conditionMarkers.ts) and no SRD id starts with `hb-` (tests/unit/homebrew/ids.test.ts).
// - Features: `<source>:homebrew:<key>`, which parseFeatureId reads as owner `homebrew`, slug `<key>`; the longest,
//   `feat:subclass:homebrew:<key>`, fits the 60-character token key (FEATURE_TOKEN_KEY_MAX).
// - A replacing row keeps the original's id (`basedOn`), so sheets, use limits and tokens do not move. Its own id
//   resolves too, in either mode, so switching the mode is safe.
//
// ```ts
// homebrewId("fireball-2");                // "hb-fireball-2"
// homebrewFeatureId("class", "rally-2");   // "class:homebrew:rally-2"
// parseHomebrewId("ancestry:homebrew:x");  // { kind: "feature", source: "ancestry", key: "x" }
// homebrewKeyFor("Fireball!", ["fireball"]); // "fireball-2"
// ```

import type { HomebrewFeatureSource } from "./types";

/** The most characters of a key: `feat:subclass:homebrew:` (23) + 32 = 55, inside the 60 of a token key. */
export const HOMEBREW_KEY_MAX = 32;

/** The prefix of a card, item or adversary row's own id. */
export const HOMEBREW_ID_PREFIX = "hb-";

/** The owner part of a homebrew feature id. */
export const HOMEBREW_FEATURE_OWNER = "homebrew";

/** Feature sources a beside feature can have (a Hope feature id `hope:<class>` has no slug, so it can only be replaced). */
export const BESIDE_FEATURE_SOURCES = ["class", "subclass", "ancestry", "community"] as const;
export type BesideFeatureSource = (typeof BESIDE_FEATURE_SOURCES)[number];

const KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Whether `key` is a valid homebrew key. */
export function isHomebrewKey(key: string): boolean {
  return key.length > 0 && key.length <= HOMEBREW_KEY_MAX && KEY_PATTERN.test(key);
}

/** The own id of a card, item or adversary row. */
export function homebrewId(key: string): string {
  return `${HOMEBREW_ID_PREFIX}${key}`;
}

/** Whether a source can hold a beside feature. */
export function isBesideFeatureSource(source: string): source is BesideFeatureSource {
  return (BESIDE_FEATURE_SOURCES as readonly string[]).includes(source);
}

/** The own id of a feature row: `<source>:homebrew:<key>`. Throws for a Hope source (no beside id). */
export function homebrewFeatureId(source: HomebrewFeatureSource, key: string): string {
  if (!isBesideFeatureSource(source)) throw new Error(`A ${source} feature has no homebrew id of its own.`);
  return `${source}:${HOMEBREW_FEATURE_OWNER}:${key}`;
}

/** The parts of a homebrew id, or null for an id that is not one (an SRD id, or a malformed one). */
export function parseHomebrewId(id: string): { kind: "entry"; key: string } | { kind: "feature"; source: BesideFeatureSource; key: string } | null {
  if (id.startsWith(HOMEBREW_ID_PREFIX)) {
    const key = id.slice(HOMEBREW_ID_PREFIX.length);
    return isHomebrewKey(key) ? { kind: "entry", key } : null;
  }
  const [source, owner, key, ...rest] = id.split(":");
  if (rest.length > 0 || owner !== HOMEBREW_FEATURE_OWNER || source === undefined || key === undefined) return null;
  if (!isBesideFeatureSource(source) || !isHomebrewKey(key)) return null;
  return { kind: "feature", source, key };
}

/** Whether `id` is a homebrew row's own id. */
export function isHomebrewId(id: string): boolean {
  return parseHomebrewId(id) !== null;
}

/** The slug of a name, cut to HOMEBREW_KEY_MAX without a trailing hyphen; "entry" for a name with no letters or digits. */
function slugOf(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "entry" : slug;
}

/** A fresh key for `name`: its slug, or the slug with `-2`, `-3`, … when taken; always within HOMEBREW_KEY_MAX. */
export function homebrewKeyFor(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = slugOf(name);
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : `-${n}`;
    const key = `${base.slice(0, HOMEBREW_KEY_MAX - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!used.has(key)) return key;
  }
}
