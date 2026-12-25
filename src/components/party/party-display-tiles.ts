// The resource tiles of a party card (ported from reference/designs/project/CampaignHub.dc.html). Split out of
// party-display.ts (SW4): this module imports no SRD list, so the dashboard's party cards do not load the ancestry,
// community, class and subclass lists. Their class line comes from `charactersReads.partySummary` (`names`).

import type { CSSProperties } from "react";

import { hopeMax } from "@/lib/domain/characters";
import type { CharacterSheet } from "@/lib/validation/characters";

/** Resource tile art (CampaignHub `.st-hp`, `.st-stress`, `.st-hope`). */
export const TILE_ART = {
  hp: "385b2e5dbf2e03d3d350a56249c18af1",
  stress: "01faedf2925c87a23cab4d30d8272e54",
  hope: "cb6e4fcec4424c63d8bcd09160fba0c0",
} as const;

export { applyResourceDelta, type Resource } from "@/lib/domain/characters";

export type TileKey = "hp" | "stress" | "hope";

export type Tile = {
  key: TileKey;
  label: string;
  /** Marked HP/Stress slots, or Hope held. */
  value: number;
  max: number;
  /** Scars: Hope slots lost, drawn as broken segments after the max. */
  broken: number;
  color: string;
  hint: string;
};

/**
 * The three tiles. HP and Stress show marked slots out of the maximum, as the
 * sheet tracks them (the Hub board's convention, used on the roster too); Hope
 * shows Hope held out of 6 (+1 with Light in the Dark) − scars.
 */
export function resourceTiles(
  sheet: Pick<CharacterSheet, "hp" | "hpMax" | "stress" | "stressMax" | "hope" | "scars"> & { hopeSlotBonus?: number },
): Tile[] {
  const hope = hopeMax(sheet.scars, sheet.hopeSlotBonus ?? 0);
  return [
    { key: "hp", label: "HP", value: Math.min(sheet.hp, sheet.hpMax), max: sheet.hpMax, broken: 0, color: "#e0605a", hint: sheet.hp >= sheet.hpMax ? "Down" : "" },
    {
      key: "stress",
      label: "Stress",
      value: Math.min(sheet.stress, sheet.stressMax),
      max: sheet.stressMax,
      broken: 0,
      color: "#b9a3f5",
      hint: sheet.stress >= sheet.stressMax ? "Breaking" : "",
    },
    {
      key: "hope",
      label: "Hope",
      value: Math.min(sheet.hope, hope),
      max: hope,
      broken: sheet.scars,
      color: "#f0cf8a",
      hint: sheet.scars ? `${sheet.scars} scar${sheet.scars > 1 ? "s" : ""}` : "",
    },
  ];
}

/** Tile look by fill ratio `t` (0–1): HP drains, Stress glows violet, Hope brightens. */
export function tileLook(key: TileKey, t: number): { tile: CSSProperties; overlay: CSSProperties } {
  const f = (n: number) => n.toFixed(2);
  if (key === "hp") {
    return {
      tile: { filter: `saturate(${f(1 - t * 0.7)}) brightness(${f(1 - t * 0.45)})`, boxShadow: `0 0 0 1px rgba(224, 96, 90, ${f(0.3 + t * 0.6)})` },
      overlay: {
        left: 0,
        right: 0,
        bottom: 0,
        height: `${Math.round(t * 100)}%`,
        background: "linear-gradient(0deg, rgba(120, 10, 10, 0.75), rgba(60, 0, 0, 0.35))",
        mixBlendMode: "multiply",
        transition: "height .3s",
      },
    };
  }
  if (key === "stress") {
    return {
      tile: {
        filter: `contrast(${f(1 + t * 0.5)}) hue-rotate(${Math.round(t * 25)}deg) brightness(${f(0.8 + t * 0.3)})`,
        boxShadow: `0 0 ${Math.round(t * 16)}px rgba(170, 140, 255, ${f(t * 0.8)}), 0 0 0 1px rgba(185, 163, 245, ${f(0.3 + t * 0.6)})`,
      },
      overlay: { inset: 0, boxShadow: `inset 0 0 ${Math.round(4 + t * 30)}px rgba(170, 140, 255, ${f(0.15 + t * 0.7)})` },
    };
  }
  return {
    tile: {
      filter: `grayscale(${f(1 - t)}) brightness(${f(0.45 + t * 0.65)})`,
      boxShadow: `0 0 ${Math.round(t * 18)}px rgba(240, 207, 138, ${f(t * 0.7)}), 0 0 0 1px rgba(240, 207, 138, ${f(0.3 + t * 0.6)})`,
    },
    overlay: { inset: 0, background: `radial-gradient(circle at 50% 35%, rgba(255, 215, 120, ${f(t * 0.45)}) 0%, transparent 65%)` },
  };
}

/** Segment states under a tile: filled, empty, or broken (a scar). */
export function segments(value: number, max: number, broken = 0): ("on" | "off" | "broken")[] {
  return Array.from({ length: max + broken }, (_, k) => (k >= max ? "broken" : k < value ? "on" : "off"));
}
