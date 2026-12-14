"use client";

import { useHomebrewOverlay } from "@/components/homebrew/provider";
import { derivedDefense } from "@/lib/domain/characters/derived";
import { isEmptyOverlay } from "@/lib/homebrew/overlay";

import type { CharacterView } from "../../../../../../convex/characters";

/**
 * A roster card's Evasion (equipment, subclass, feature passives, Motherboard augments). Its own module because
 * derivedDefense carries the rules engine (every feature effect, the SRD barrel with the domain cards and the Tier 2-4
 * equipment): roster.tsx loads it with next/dynamic beside the roster's data, off the Party tab's initial JS (NB3).
 * Plan homebrew HB18: with the campaign's homebrew it reads the sheet's scope (its equipment and passives), so the roster
 * shows the sheet's Evasion; without any, as before.
 */
export function RosterEvasion({ sheet, augments, hopeAndFear, ikonis }: { sheet: CharacterView["sheet"]; augments: readonly string[]; hopeAndFear: boolean; ikonis: boolean }) {
  const overlay = useHomebrewOverlay();
  const scope = isEmptyOverlay(overlay) ? undefined : { hopeAndFear, ikonis, overlay };
  return <span data-testid="roster-evasion">{derivedDefense(sheet, augments, scope).evasion}</span>;
}
