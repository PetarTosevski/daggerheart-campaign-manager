# TASK-HBW: Engine wiring: the callers HB7 and HB8 left on the book

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HBW, bead dcm-jh6d.73. Branch `hbw-engine-wiring` from master
(HB1-HB8, HB11, LT1 merged).

## Goal

Every caller HB7 and HB8 listed as still passing no overlay passes the campaign's: read once per public function with
`contentOf(ctx, campaign)`, or the overlay `buildRun` already holds (`built.overlay`). No behaviour change without
homebrew: every new argument is optional and an empty overlay reads the SRD as before.

## Done

- **`convex/combatRidersReads.ts`** `riders`: `weaponIn` and `riderOptions` with `contentOf` (one read).
- **`convex/combatActionsReads.ts`** `targets`: `weaponIn` with `contentOf` (the target hints' range).
- **`convex/combatRequests.ts`**: `sanction`'s `equippedWeapon` with `contentOf(ctx, ctx.campaign)`; the e2e seed
  `seedHeldAttackForE2e` reads the character's campaign for it.
- **`convex/combatWithdraw.ts`**: `withdrawalUseName` with `contentOf` (the feed line names the campaign's card).
- **`convex/combatCards.ts`**: `rollHost(…, domain?, overlay?)` (its `weaponIn`; `cardHost` passes `req.overlay`);
  `autoUsesOn(…, overlay?)`; `runWithRiders` reads `contentOf(ctx, use.campaign)` once (memoized, so the card and feature
  paths both get it without a `RiderUse` change) for `pickRiders`, the own-picks test
  (`hasOwnPicks(riderUseOf(r, overlay)…)` instead of `riderHasOwnPicks`), `defaultOnRiders`, `autoUsesOn`,
  `damagePrompts` and `RiderEnv.overlay`; `riseApplies` passes `req.overlay`. With `built.overlay`: `afterUse`'s two
  `activeAreasOnMap`, `endSpellCast`, `actorSheetAfter` (both calls), the allies' `writeSheetChanges`, the roll's
  `endOnSheet` (`conditionMarkerOf` + `lookup: usesLookup`), `endAdversaryConditionsOnRoll`, `formInstanceEffect`, the
  stance shift's `effectEndsOf(e, usesLookup(built.overlay), built.overlay)`.
- **`convex/combatAreas.ts`** `list`, **`convex/combatAreaEdits.ts`** (live-area cap): `activeAreasOnMap` with `contentOf`.
- **`convex/combatTokens.ts`** `move`: one `contentOf` when the token moves (`moveRules` read it already) passed to
  `endAreasOnCasterEvent`, `areasAfterMove` and `endAreasOwnerLeft`. `remove` / `clear` keep their lazy read (the
  functions read the campaign's version only when the map has a live area).
- **`convex/lib/cardRunner.ts`**: `pcCombatant` reads the campaign's armor and weapons (Evasion, Armor Score,
  thresholds through `derivedDefense` / `derivedThresholds` with the `numbersScope` shape; no scope at all with an empty
  overlay, so the numbers are exactly the old ones); `Creatures` passes its overlay for a PC target; `buildRun` passes it
  to `activeAreasOnMap`, `memberConditionsFor`, `observerConditions`; `cardActor`'s weapons through `resolveWeapon`;
  `endConditionsOnRoll(…, attack?, overlay?)`, `lapsedConditions(…, overlay?)`, `writeSheetChanges(…, overlay?)`,
  `sheetModsOn`'s `featureIdOfEffect`, `actorSheetAfter(…, { rng?, out?, overlay? })`; `cardActor`'s
  `withPassiveTraits` gets the same scope as `pcCombatant` (a homebrew feature's trait bonus reaches a card's Spellcast;
  no scope without homebrew).
- **`convex/lib/cardRows.ts`**: `effectSource(effect, overlay?)` and `effectEndsOf(effect, lookup?, overlay?)` (a beside
  feature's effect id parses through `featureIdOfEffect(effect, overlay)`); `endPlanAreas` / `endTokensGone` take `overlay?` (from `applyUseEnds`' `built.overlay`;
  `endTokensGone` reads it lazily when not given); `endCasterAreas(…, except?, overlay?)` reads it lazily
  (`adversaryOverlay`) when the caster has an area, so `incomingHits`' caller gets the campaign's version unchanged;
  `endSpellCast` takes `overlay?` (its `isSpell`, its lookup); `applyUseEnds`' default lookup is
  `usesLookup(built.overlay)` (`srdUses` when empty); `endAdversaryConditionsOnRoll(…, attack?, overlay?)` and
  `endAdversaryConditions`' `opts.overlay` (the card markers a lapsed condition checks).
- **`convex/lib/adversaryFeatures.ts`**: `sheetLasting(sheet, overlay)`; `attackedRidersOn(sheet, adversaryId, overlay?)`;
  `gmControlOf` passes its overlay to `sheetLasting` too.

## API for later tracers

```ts
rollHost(sheet, use, roll, weaponChoice, fromUse, domain?, overlay?); autoUsesOn(sheet, campaign, host, overlay?);
endConditionsOnRoll(sheet, record, attack?, overlay?); lapsedConditions(before, after, overlay?);
writeSheetChanges(sheet, steps, who, cardId, cardName, exclusive, isActor, overlay?);
actorSheetAfter(paidSheet, plan, actorId, cardName, { rng?, out?, overlay? });
endAdversaryConditionsOnRoll(sheet, record, attack?, overlay?); endCasterAreas(ctx, campaignId, characterId, occ, except?, overlay?);
endSpellCast(ctx, { …, overlay? }); endPlanAreas(ctx, { …, overlay? }); endTokensGone(ctx, { …, overlay? });
attackedRidersOn(sheet, attackerAdversaryId, overlay?);
effectSource(effect, overlay?); effectEndsOf(effect, lookup?, overlay?);
```

## Checks

- `pnpm typecheck` (web + mobile): pass. `pnpm lint:web`: pass.
- vitest (`--maxWorkers=2`): `tests/convex/homebrew-wiring.test.ts` (new, 10 tests: the Attack bar's reads, the GM's
  sanction, a withdrawal's feed line, a card roll's host, three area paths, a PC's armor, a homebrew card's condition
  marker ending on a roll, a homebrew block's rider on a PC; each with a second campaign that keeps the book) plus the
  related homebrew, combat, area, condition and withdrawal suites: 33 files, 373 tests pass.

## Changes needed outside the owns

Each one line; until then those callers read the SRD there (default `NO_HOMEBREW`):

1. `convex/lib/adversaryActions.ts:1385`: `attackedRidersOn(p.member.sheet, block.adversaryId, scene.overlay)`.
2. `convex/lib/rolls.ts:782` (HB10): `endConditionsOnRoll(sheet, record, extra.attack, overlay)`; `:893`
   `endAdversaryConditionsOnRoll(rolledEnds.sheet, roll, …, overlay)`; `:382, :394, :556` `actorSheetAfter(…, { rng,
   overlay })`.
3. `convex/lib/combatActions.ts:2988, 2991` (HB7's): `endConditionsOnRoll(sheet, roll, "weapon", overlay)`,
   `endAdversaryConditionsOnRoll(rollEnds.sheet, roll, "weapon", overlay)`; `:1423, :2177` `actorSheetAfter(…, {
   overlay })`.
4. `convex/lib/adversaryHits.ts:1048, 1069` (HB8's): `writeSheetChanges(…, true, overlay)`,
   `endConditionsOnRoll(sheet, plan.roll.record, undefined, overlay)`.
5. `convex/combatFeatures.ts` (HB13): `:225, :464` `rollHost(…, undefined, overlay)`; `:246` `autoUsesOn(…, overlay)`;
   `:326` `actorSheetAfter(…, { overlay: r.built.overlay })`; HB7's `:247` `defaultOnRiders` and `:465` `riderOptions`.
6. `convex/lib/featureRunner.ts:820, 883` (HB9): `actorSheetAfter(…, { out, overlay })`, `writeSheetChanges(…, false,
   overlay)`; `convex/lib/allyPicks.ts:256` `writeSheetChanges(…, false, overlay)`; `convex/lib/cardHand.ts:179, 240,
   271` and `convex/lib/incomingHits.ts:495, 1088` `actorSheetAfter(…, { …, overlay })`.
7. `convex/lib/combatMovement.ts:563`: `endConditionsOnRoll(…, roll, undefined, overlay)`.
8. `effectEndsOf(e)` with no overlay: `convex/combatFeatures.ts:630` (HB13), `convex/lib/featureRunner.ts:845` (HB9)
   `effectEndsOf(e, usesLookup(overlay), overlay)`; `convex/lib/rolls.ts:449` (HB10); `convex/lib/incomingHits.ts:929,
   1201, 1229` add `overlay` as the third argument.

## Open questions

1. **Narrowest reading of "the callers HB7 and HB8 listed"**: those are all wired. Same-kind misses found in the owned
   files on the way were wired too when the overlay was already in hand (`cardActor`'s weapons, `writeSheetChanges`'
   markers, `sheetModsOn`, the roll's own `endOnSheet`, `formInstanceEffect`, `endSpellCast`, `applyUseEnds`' lookup).
   `effectSource` / `effectEndsOf` take an optional overlay (orchestrator request); `effectSource`'s other callers inside
   cardRows (`planEndsOnSheet`, `castersEffect`, `endSharedGrants`, `planEndsOnSheet`'s `sheetMadeBy`) still pass none.
   Left on the book, as not listed and with no overlay in hand: `selfCombatant`'s `instanceStatsOf` and
   `instanceBearerRiders`' `entrySteps` (adversaryFeatures), `combatTokens`' `adversaryType` (reads it lazily already).
2. **`pcCombatant`'s scope** is `numbersScope`'s shape (Hope & Fear content on, no Ikonis), inlined: importing
   `numbersScope` from adversaryHits would make cardRunner import a module that imports it. With an empty overlay it
   passes no scope, so a campaign without homebrew reads exactly the old numbers (HB8 open question 6 holds here too).
3. **`combatTokens.remove` / `clear`** keep `endAreasOwnerLeft`'s lazy read rather than an eager `contentOf`: the read
   costs one `campaigns` row only when the map has a live area, where an eager read costs the GM's user row and the
   homebrew rows on every removal.
