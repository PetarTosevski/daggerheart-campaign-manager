// Witch (HF 16). Hope feature: Witch's Charm, when you or an ally fails an action roll, change it into
// a success with Fear. The sheet can't tell a failure (the Difficulty may be hidden, an ally may not be a PC),
// so the table decides and the button always works (user 2026-10-18). Its only automation: if the latest
// roll of the chosen ally (or the Witch's own) was an action roll with Hope, the Hope it gave is removed and
// the GM gains 1 Fear, and the roll is logged as a success with Fear; otherwise only the 3 Hope is spent.
//
// Class features (HF 16):
// - Hex: mark a Stress to temporarily Hex a target within Far range (`classState.hexes`, named by `params.choice` or
//   "Target N"): −tier to its damage rolls and Difficulty (the GM applies it). At most Spellcast-trait targets at once:
//   at the maximum a new Hex ends the oldest, or the one picked in `params.amount` (user 2026-10-29, `hexesToEnd`).
//   Temporary: "Clear Hexes" ends them, and every rest and session end clears them.
// - Commune: once per long rest, roll Spellcast-trait d6s and read a result on the chart.
import type { CharacterSheet } from "../../../validation/characters";
import { applyResourceDelta, tierForLevel } from "../../characters/index";
import { withEffects } from "../../characters/effects";
import { effectiveSpellcast, type MulticlassSpellcastMode } from "../../characters/spellcast";
import type { ClassFeatures } from "../types";
import { HOPE_COST, refuse } from "./shared";

/** The Spellcast trait value (with effects; the multiclass choice, CB 111, and the house rule `mode`, via `effectiveSpellcast`), or 0 when it is not positive. */
export function witchSpellcast(sheet: CharacterSheet, mode: MulticlassSpellcastMode): number {
  return Math.max(0, effectiveSpellcast(sheet, mode, withEffects(sheet).traits).value);
}

/** Commune's chart (HF 16). */
export function communeVision(result: number): string {
  if (result >= 6) return "you psychically experience a scene relevant to the answer as if you were there";
  if (result >= 4) return "you hear sounds or see a vision relevant to the answer";
  return "you taste a flavor, smell a scent, or feel a sensation relevant to the answer";
}

/** The sheet without any Hexes. */
function unhexed(sheet: CharacterSheet): CharacterSheet {
  if (sheet.classState.hexes === undefined) return sheet;
  const classState = { ...sheet.classState };
  delete classState.hexes;
  return { ...sheet, classState };
}

/**
 * The Hexes a new Hex ends at the maximum (HF p.16: "The maximum number of creatures you can Hex at one time is equal to
 * your Spellcast trait"; user 2026-10-29: the oldest by default, or the one the player picks before casting). `pick` is
 * the 1-based place of the Hex to end in the list (`FeatureParams.amount`); absent or 0 ends the oldest. When the list
 * is longer than the maximum allows (the trait went down), the oldest others end too, so the new Hex fits.
 */
export function hexesToEnd(hexes: readonly string[], max: number, pick: number | undefined): string[] {
  if (hexes.length < max) return [];
  if (pick !== undefined && (!Number.isInteger(pick) || pick < 0 || pick > hexes.length)) refuse("Choose a Hex you hold to end.");
  const first = hexes[pick ? pick - 1 : 0]!;
  const rest = hexes.filter((h) => h !== first);
  return [first, ...rest.slice(0, hexes.length - max)];
}

/**
 * The Hex to end before casting at the maximum, as picker options (`value`: the `amount` to send): the oldest first
 * (the default), then every current Hex by its place. Null below the maximum, when a new Hex ends nothing.
 */
export function hexDropOptions(sheet: CharacterSheet, spellcastMode: MulticlassSpellcastMode): { value: number; label: string }[] | null {
  const hexes = sheet.classState.hexes ?? [];
  const max = witchSpellcast(sheet, spellcastMode);
  if (max === 0 || hexes.length === 0 || hexes.length < max) return null;
  return [{ value: 0, label: `The oldest (${hexes[0]})` }, ...hexes.map((h, i) => ({ value: i + 1, label: h }))];
}

export const witch: ClassFeatures = {
  classId: "witch",
  hopeFeature: {
    key: "witchsCharm",
    name: "Witch’s Charm",
    text: "When you or an ally within Far range fails an action roll, change it into a success with Fear.",
    cost: HOPE_COST,
    automation: "auto",
    target: "ally",
    use: ({ sheet, others, roll }) => {
      const ally = others[0];
      const who = ally?.sheet ?? sheet;
      const whose = ally ? `${who.name}’s` : "their";
      const withHope = roll?.kind === "action" && (roll.outcome === "failHope" || roll.outcome === "successHope");
      if (!withHope) return { sheet, summary: `used Witch’s Charm: ${whose} roll succeeds with Fear` };
      const changed = applyResourceDelta(who, "hope", -1);
      const next = { ...roll, outcome: "successFear" as const };
      const summary = `used Witch’s Charm: ${whose} roll succeeds with Fear (the Hope becomes the GM’s Fear)`;
      if (ally === undefined) return { sheet: changed, roll: next, fearDelta: 1, summary };
      return { sheet, others: [{ characterId: ally.characterId, sheet: changed }], roll: next, fearDelta: 1, summary };
    },
  },
  classActions: [
    {
      key: "hex",
      name: "Hex",
      text: "Temporarily Hex a target within Far range: −your tier to its damage rolls and Difficulty. At most as many Hexed as your Spellcast trait.",
      cost: { stress: 1 },
      automation: "auto",
      target: "none",
      inputs: [{ kind: "text", param: "choice", label: "Target name", placeholder: "Target 1" }],
      use: ({ sheet, params, spellcastMode }) => {
        const held = sheet.classState.hexes ?? [];
        const max = witchSpellcast(sheet, spellcastMode ?? "book");
        if (max === 0) refuse("Your Spellcast trait allows no Hexes.");
        const named = params.choice?.trim().slice(0, 80);
        if (named && held.includes(named)) refuse(`${named} is already Hexed.`);
        // At the maximum the new Hex ends one: the oldest, or the one the player picked (user 2026-10-29).
        const ended = held.length >= max ? hexesToEnd(held, max, params.amount) : [];
        const hexes = held.filter((h) => !ended.includes(h));
        const target = named || `Target ${Array.from({ length: hexes.length + 1 }, (_, i) => i + 1).find((n) => !hexes.includes(`Target ${n}`))}`;
        const tier = tierForLevel(sheet.level);
        const end = ended.length > 0 ? `; ended the Hex on ${ended.join(", ")}` : "";
        return {
          sheet: { ...sheet, classState: { ...sheet.classState, hexes: [...hexes, target] } },
          summary: `used Hex on ${target}: −${tier} to its damage rolls and Difficulty${end}`,
        };
      },
    },
    {
      key: "clearHexes",
      name: "Clear Hexes",
      text: "End your Hexes (a Hexed target cleared it, or the scene ended).",
      automation: "auto",
      target: "none",
      use: ({ sheet }) => {
        const hexes = sheet.classState.hexes ?? [];
        if (hexes.length === 0) refuse("Nothing is Hexed.");
        return { sheet: unhexed(sheet), summary: `ended their Hex on ${hexes.join(", ")}` };
      },
    },
    {
      key: "commune",
      name: "Commune",
      text: "Once per long rest, in a moment of calm: ask an ancestor, deity, spirit or otherworldly being a question and roll d6s equal to your Spellcast trait; choose a result.",
      cost: { use: { key: "commune", until: "longRest" } },
      automation: "auto",
      target: "self",
      use: ({ sheet, rng, spellcastMode }) => {
        const count = witchSpellcast(sheet, spellcastMode ?? "book");
        if (count === 0) refuse("Your Spellcast trait gives no dice to roll.");
        const results = Array.from({ length: count }, () => rng(6));
        const best = Math.max(...results);
        return {
          sheet,
          roll: { kind: "free", dice: results.map((value) => ({ sides: 6, value, role: "extra" as const })), modifier: 0, total: best, outcome: "none", manual: false },
          summary: `used Commune: d6 ${results.join(", ")}; best ${best}: ${communeVision(best)}`,
        };
      },
    },
  ],
  // A Hex is temporary: a rest or the session's end is past its scene.
  onRest: (sheet) => unhexed(sheet),
  onSessionEnd: (sheet) => unhexed(sheet),
};
