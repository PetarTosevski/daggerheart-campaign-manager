// The always-on numbers of the domain cards in the loadout (dcm-i4h8). Pure: `cardPassives` reads the `passive` uses of
// the effect tables (src/lib/srd/card-effects) in the campaign's version, as `passiveMods` does for features, and
// characters/derived.ts adds them to Evasion, the Armor Score, the damage thresholds and the traits.
//
// Book texts (CB = Core Book, HF = Hope & Fear):
// - CB p.341, Bare Bones: "When you choose not to equip armor, you have a base Armor Score of 3 + your Strength and use
//   the following as your base damage thresholds: Tier 1: 9/19 ...": `set` mods, kept in `base`. They stand for the
//   armor's own base values, so level and other bonuses still add.
// - CB p.342, Armorer: "While you're wearing armor, gain a +1 bonus to your Armor Score."
// - CB p.331, Untouchable: "Gain a bonus to your Evasion equal to half your Agility." Half rounds up (CB p.107).
//
// Only cards in the loadout count, never the vault. A use with a `situation` (Shadowhunter: "shrouded in low light or
// darkness") is the table's call and never counts here. Attack, damage, advantage and the other mods reach the rolls
// through `liveMods` (convex/lib/rolls.ts); they are left out here, so nothing counts twice.

import type { HomebrewOverlay } from "../../homebrew/overlay";
import { resolveCard } from "../../homebrew/resolve/card";
import { resolveCardEffect } from "../../homebrew/resolve/card-effect";
import { TRAIT_IDS, type DomainId, type TraitId } from "../../srd/types";
import type { CharacterSheet } from "../../validation/characters";
import { requirementMet } from "../card-effects/availability";
import type { Mod, NumberSource } from "../card-effects/types";
import { tierForLevel } from "../characters/index";
import { resolveNumber, type NumberEnv } from "../combat-actions/numbers";
import { requirementState, type PassiveSheet, type PassiveState } from "./passives";

/** The sheet fields card passives read; a partial sheet without `domainCards` holds no cards. */
export type CardPassiveSheet = PassiveSheet & Partial<Pick<CharacterSheet, "domainCards" | "traits">>;

const STATS = ["evasion", "armorScore", "majorThreshold", "severeThreshold"] as const;
type CardStat = (typeof STATS)[number];
const isCardStat = (stat: string): stat is CardStat => (STATS as readonly string[]).includes(stat);

export interface CardPassives extends Record<CardStat, number> {
  /** Base values a card sets in place of the armor's (Bare Bones). */
  base: Partial<Record<CardStat, number>>;
}

/** The mods of the loadout's passive uses whose requirements hold now. */
function cardMods(sheet: CardPassiveSheet, state: PassiveState, overlay: HomebrewOverlay): Mod[] {
  const loadout = sheet.domainCards?.loadout ?? [];
  if (loadout.length === 0) return [];
  const loadoutDomains = loadout.flatMap((id) => (resolveCard(overlay, id)?.domain as DomainId | undefined) ?? []);
  const req = { ...requirementState(sheet, state, overlay), loadoutDomains };
  return loadout.flatMap((id) =>
    (resolveCardEffect(overlay, id)?.uses ?? []).flatMap((use) =>
      use.activation.kind === "passive" && (use.requires ?? []).every((r) => r.kind !== "situation" && requirementMet(r, req)) ? [...(use.mods ?? [])] : [],
    ),
  );
}

/** A passive's amount. Nothing is rolled, paid or targeted outside a use, so those sources read 0. */
function amount(source: NumberSource, sheet: CardPassiveSheet, state: PassiveState, traits: Readonly<Record<TraitId, number>>): number {
  const level = sheet.level ?? 1;
  const env: NumberEnv = {
    traits,
    spellcast: 0,
    proficiency: sheet.proficiency ?? 0,
    level,
    tier: tierForLevel(level),
    spent: {},
    choices: {},
    cardTokens: 0,
    gmFear: 0,
    self: { hp: state.hp ?? sheet.hp ?? 0, stress: state.stress ?? sheet.stress ?? 0, armor: state.armor ?? sheet.armorMarked ?? 0 },
    markedThisMove: { self: {}, byTarget: {} },
    targetCount: { picked: 0, hit: 0, failedSave: 0 },
    loadoutDomains: [],
    vaultDomains: [],
  };
  // `+ 0`: half of Agility -1 rounds up to -0.
  return resolveNumber(source, env, () => 0) + 0;
}

const NO_TRAITS = Object.fromEntries(TRAIT_IDS.map((id) => [id, 0])) as Record<TraitId, number>;

/** The trait bonuses of the loadout's cards (Bone-Touched: "+1 bonus to Agility"). */
export function cardTraitBonuses(sheet: CardPassiveSheet, state: PassiveState, overlay: HomebrewOverlay): Partial<Record<TraitId, number>> {
  const out: Partial<Record<TraitId, number>> = {};
  for (const mod of cardMods(sheet, state, overlay)) {
    if (mod.kind !== "trait") continue;
    const delta = amount(mod.delta, sheet, state, sheet.traits ?? NO_TRAITS);
    for (const t of mod.trait === "all" ? TRAIT_IDS : [mod.trait]) out[t] = (out[t] ?? 0) + delta;
  }
  return out;
}

/**
 * What the loadout's cards add to the derived numbers. `traits`: the traits after effects and every passive bonus
 * (Untouchable reads the Agility that Bone-Touched raises); called only when a card needs them.
 */
export function cardPassives(sheet: CardPassiveSheet, state: PassiveState, overlay: HomebrewOverlay, traits: () => Readonly<Record<TraitId, number>>): CardPassives {
  const out: CardPassives = { evasion: 0, armorScore: 0, majorThreshold: 0, severeThreshold: 0, base: {} };
  const mods = cardMods(sheet, state, overlay).flatMap((mod) => ((mod.kind === "stat" && !mod.versus) || mod.kind === "set") && isCardStat(mod.stat) ? [{ mod, stat: mod.stat }] : []);
  if (mods.length === 0) return out;
  const live = traits();
  for (const { mod, stat } of mods) {
    if (mod.kind === "set") out.base[stat] = Math.max(out.base[stat] ?? -Infinity, amount(mod.to, sheet, state, live));
    else if (mod.kind === "stat") out[stat] += amount(mod.delta, sheet, state, live);
  }
  return out;
}
