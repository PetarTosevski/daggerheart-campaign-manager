# TASK-HB10: Engine: rolls, vision, HUD numbers and party summary

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB10, bead dcm-jh6d.73. Branch `hb10-engine-rolls` from master
(HB1-HB8, HB11, LT1 merged).

## Goal

Duality and damage rolls, the Combat Map HUD, vision and the party summary show and use numbers from the campaign's
version.

## Done

No direct `cardEffect`, `featureEffect`, `getWeapon` or `adversaryEffects` call is left in the owned files; every
`derivedDefense`, `derivedThresholds`, `derivedTraits` and `withPassiveTraits` call gets `featureScope(campaign,
overlay)`. The overlay is read once per call (`contentOf`, memoized per `ctx.db`) and passed down; exported helpers take
it as an optional last argument (default `NO_HOMEBREW`), so callers outside the owns keep the SRD.

- **`convex/lib/rolls.ts`**
  - `liveMods`, `plainRollAutos`, `situationalAdvantage` take `Pick<FeatureScope, "hopeAndFear" | "overlay">` and read
    the overlay from it: loadout cards via `resolveCardEffect`, held features via `owned({ hopeAndFear, overlay })` and
    `featureEffectIn` (granted and item features included), effect sources via `featureIdOfEffect(…, overlay)`;
    `cardActor(…, overlay)` for the passive state and the automatic uses. HB7's callers already pass
    `featureScope(campaign, overlay)`, so their live mods follow the campaign now.
  - `sheetBearerMods(sheet, overlay?)`, `sheetCarriedMods(sheet, overlay?)`, `bearerRollMods(sheet, args, overlay?)`,
    `bearerRiderRuns(…, spellcastMode, overlay?)`: a carried effect's steps from the campaign's card, feature or
    adversary (`resolveAdversaryEffects`); a homebrew feature's `feat:` effect is found through the overlay.
  - `rollEndsOnSheet(…, situations?, overlay?)`: condition markers of homebrew sources.
  - `resolveDuality` reads `contentOf` once; `scope = featureScope(campaign, overlay)` (passive traits, roll options,
    situational advantage, bearer mods); returns `overlay` too. `duality` passes it to `rollEndsOnSheet`.
  - `resolveDamage` passes `featureScope(campaign, await contentOf(ctx, campaign))`; `prepareDamage` / `magicDamage`
    use `resolveWeapon(scope.overlay ?? NO_HOMEBREW, id)`: a replacing copy rolls its own dice and damage type, a
    beside weapon (`hb-<key>`) rolls instead of refusing (HB7 open question 2). Combat Training (`physicalOnly`) follows
    the copy's damage type.
- **`convex/rolls.ts`**: the Tag Team's passive traits read the overlay (once for both sides).
- **`convex/combatHud.ts`**: `party` reads the overlay once and passes it to `partyMemberOf`; `sheet` uses it for
  Evasion, Armor Score, thresholds and condition markers. The Armor tracker shows `derivedDefense(…).armorMarked`
  (clamped to the Armor Score on read, HB4).
- **`convex/lib/combatHud.ts`**: `partyMemberOf(…, characterId, overlay?)`; the banner's Armor reads the campaign's
  armor and is clamped the same way.
- **`convex/lib/combatVision.ts`**: `loadScene` reads the overlay once: `areaSightBlocks(await activeAreasOnMap(ctx,
  map._id, overlay), tokens, overlay)` (HB8 open question 1) and `scope: featureScope(campaign, overlay)` (a viewer's
  Instinct).
- **`convex/charactersReads.ts`**: `partySummary`'s `armorMarked` is clamped to the campaign's Armor Score
  (`withHomebrewArmor`). With no homebrew (empty overlay) nothing more is read or sent; with homebrew only cards with
  marked slots compute it (one `characterExtras` read each in Motherboard). Payload shape unchanged.
- **`convex/lib/motherboardState.ts`**: no lookup there; unchanged.

## API for later tracers

```ts
liveMods(sheet, featureScope(campaign, overlay)); plainRollAutos(…, scope, …); situationalAdvantage(sheet, args, scope);
sheetBearerMods(sheet, overlay); sheetCarriedMods(sheet, overlay); bearerRollMods(sheet, args, overlay);
bearerRiderRuns(sheet, args, rng, spellcastMode, overlay); rollEndsOnSheet(sheet, record, extra, situations, overlay);
(await resolveDuality(…)).overlay;                       // the overlay the roll read
partyMemberOf(ctx, campaign, user, gm, tokenId, characterId, overlay);
```

## Checks

- `pnpm typecheck` (web + mobile), `pnpm lint`: pass.
- vitest (`--maxWorkers=2`): `tests/convex/homebrew-rolls.test.ts` (4: an edited passive changes the action roll's total
  and the HUD's Evasion and thresholds; a replacing magic Broadsword drops Combat Training, a beside weapon rolls its own
  dice; a lowered Armor Score clamps the HUD's and the party summary's marked slots and not the sheet; without homebrew
  the summary sends the stored value): pass. Related: beastform-rolls, characters-summary, combat-vision(-sprites),
  free-rolls, homebrew-attacks, homebrew-hits, hud-party, hud-sheet, hud-end-effect, hud-enemy-conditions,
  lane-e1-triggers-rolls, rolls-session-features, rolls, rules-roll-costs, rules-roll-aftermath, combat-attack: 198 pass.

## Open questions

1. **Out-of-owns callers that still pass no overlay** (each one line):
   - `convex/lib/combatActions.ts:2188` `sheetCarriedMods(sheet, overlay)` and `:2547` `sheetBearerMods(sheet0,
     overlay)` (HB7's file; the overlay is in scope at both).
   - `convex/combatHud.ts` `sheet`: `drawerOf(character._id, s, campaign, augments)` (HB9's `convex/lib/featureDrawer.ts`)
     takes no overlay yet; when HB9 adds one, pass `overlay` (already read in the handler).
   - `convex/lib/cardRunner.ts` `cardActor` reads `withPassiveTraits(withEffects(sheet))` without a scope, and
     `pcCombatant` ignores its overlay (HB8 open question 2): a homebrew passive's trait bonus does not reach a card's
     Spellcast, and a homebrew armor's score does not reach a hit window's armor, until that file passes
     `{ …, overlay }`.
   - `convex/lib/cardRunner.ts` `endConditionsOnRoll` and `convex/lib/cardRows.ts` `endAdversaryConditionsOnRoll` /
     `effectSource` / `effectEndsOf` take no overlay (HB7 open question 6); `rollEndsOnSheet` passes its overlay to
     `conditionMarkerOf` only.
   - Class-feature hooks (`rollOptions`, `weaponOverrides`, `afterDualityRoll`) are the 13 built-ins (Q4 a); switching a
     built-in off when the GM gives it new steps is not this tracer's.
2. **Party summary (narrowest reading).** Its only number a homebrew entry can change is `armorMarked` (HP, Stress, Hope
   and the slot bonus are stored); it is clamped as on the HUD. No homebrew mark is added (homebrew has no classes,
   subclasses, ancestries or communities, Q1 a), so the payload does not change. `listByCampaign` and `get` send the
   stored sheet; the client derives its numbers with `useHomebrewOverlay()`.
3. **Module load.** `convex/charactersReads.ts` now imports `derived.ts` (and through it the feature tables), which
   dcm-uh6r had kept out of this often-open module. It runs only with homebrew; if the cold-start cost shows, the clamp
   can move into a separate module loaded with `await import()`.
4. **HUD Armor tracker** now shows the clamped value in every campaign; without homebrew it differs from the stored one
   only for a sheet whose marked slots already exceed its Armor Score (not a valid state).
