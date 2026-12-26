import type { HomebrewMode } from "../../../../../src/lib/homebrew/types";
import { sectionHref } from "../../shell/sections";

/** The types `homebrew.library` lists, in the website's order (src/components/homebrew/library/types.tsx). */
export const LIBRARY_TYPES = [
  { id: "card", label: "Domain cards", one: "a domain card", empty: "No homebrew cards yet. Copy one or make a new one to start." },
  { id: "feature", label: "Features", one: "a feature", empty: "No homebrew features yet." },
  { id: "item", label: "Items", one: "an item", empty: "No homebrew items yet. Weapons, armor, loot and consumables are listed here." },
  { id: "adversary", label: "Adversaries", one: "an adversary", empty: "No homebrew adversaries yet." },
] as const;

export type LibraryType = (typeof LIBRARY_TYPES)[number]["id"];

/** The types with their own copy and new forms (copy.tsx, new.tsx); an adversary is made in its editor (adversary-entry.tsx). */
export type MadeHere = Exclude<LibraryType, "adversary">;

export function typeOf(id: LibraryType): (typeof LIBRARY_TYPES)[number] {
  return LIBRARY_TYPES.find((type) => type.id === id) ?? LIBRARY_TYPES[0];
}

/** The type a route names, or null for a link that names none. */
export function readType(param: string): LibraryType | null {
  return LIBRARY_TYPES.find((type) => type.id === param)?.id ?? null;
}

export const MODE_LABEL: Record<HomebrewMode, string> = { replace: "Replaces the original", beside: "Beside the original" };

export function homebrewHref(campaignId: string): string {
  return sectionHref(campaignId, "homebrew");
}

export function copyHref(campaignId: string, type: LibraryType): string {
  return `${homebrewHref(campaignId)}/${type}/copy`;
}

export function newHref(campaignId: string, type: LibraryType): string {
  return `${homebrewHref(campaignId)}/${type}/new`;
}

export function entryHref(campaignId: string, type: LibraryType, entryId: string): string {
  return `${homebrewHref(campaignId)}/${type}/${entryId}`;
}
