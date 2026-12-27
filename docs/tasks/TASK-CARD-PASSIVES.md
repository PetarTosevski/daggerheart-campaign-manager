# TASK: Passive domain cards count in the sheet's numbers (dcm-i4h8)

Status: Complete (Untouchable with negative Agility is open, see docs/game-interpretation.md).

## Problem

`passiveMods` reads the passive uses of features only and skips `set` mods, so no domain card changed Evasion, the Armor
Score, the thresholds or a trait on the website, the server or the phone.

## Change

- `src/lib/domain/feature-effects/card-passives.ts` (new): the `passive` uses of the loadout's cards, in the campaign's
  version, with their requirements. Amounts go through the runner's `resolveNumber`.
- `src/lib/domain/characters/derived.ts`: `derivedDefense`, `derivedThresholds` and `derivedTraits` add them, so every
  reader (both sheets, roster, wizard, hits, HUD) agrees.
- `convex/characters.ts`: the Armor Score behind `updateSheet`, `adjustResource` and `applyDamage` reads the sheet with its
  active effects, as the sheet shows it (Strength counts in Bare Bones).
- Attack, damage, advantage, Proficiency and Spellcast mods are not summed here: rolls read cards through `liveMods`.

## Acceptance criteria

Bare Bones, Armorer, Fortified Armor, Rise Up, Untouchable, Eldritch Flesh and Blade-, Splendor-, Valor- and Bone-Touched
count while in the loadout and while their condition holds, and only then. Shadowhunter does not (scene-dependent).

## Tests

`tests/unit/card-passives.test.ts`, `tests/convex/characters.test.ts` (Armor Slots and thresholds on the server).
