# TASK-HBW2: Engine wiring, part 2: the callers HBW listed

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HBW2, bead dcm-jh6d.73. Branch `hbw2-engine-wiring` from master
(HB1-HB11, HBW, LT1 merged).

## Goal

Every caller listed in TASK-HBW.md under "Changes needed outside the owns" (1-8) and "Open questions" 1 passes the
campaign's overlay: the one already in scope (`built.overlay`, `scene.overlay`, `this.overlay`, a function's `overlay`,
`resolveDuality`'s `overlay`), or the memoized `contentOf` / `adversaryOverlay` read. No behaviour change without homebrew:
every new argument is optional, and an empty overlay reads the SRD as before (`usesLookup(NO_HOMEBREW)` is `srdUses`).

## Done

1. **`convex/lib/adversaryActions.ts`**: `attackedRidersOn(…, scene.overlay)`. Same-kind misses with the overlay in hand:
   `Work`'s two `writeSheetChanges(…, this.overlay)`; `respondPreRoll`'s `actorSheetAfter(…, { overlay })`; every
   `selfCombatant(…, overlay)` (`base.scene.overlay`, `h.scene.overlay`, `scene.overlay`, `this`'s constructor
   argument; `adversaryAction`'s first one before the scene is read: `await contentOf(ctx, campaign)`, memoized);
   `instanceBearerRiders(…, scene.overlay)`.
2. **`convex/lib/rolls.ts`**: `rollEndsOnSheet`: `endConditionsOnRoll(…, overlay)`, its `endOnSheet` gets `overlay`, and
   `rollEndSituationHolds(effect, situations, overlay?)` reads `effectEndsOf(effect, usesLookup(overlay), overlay)`;
   `duality`: `endAdversaryConditionsOnRoll(…, overlay)` and `grantEndsOnRoll(…, overlay?)` (`endGrantedBenefit`,
   `endSharedGrants`); `plainRollAutos` (two) and `bearerRiderRuns`: `actorSheetAfter(…, { rng, overlay })`;
   `sheetEffectSteps`: `effectSource(effect, overlay)`.
3. **`convex/lib/combatActions.ts`**: the weapon attack's `endConditionsOnRoll` / `endAdversaryConditionsOnRoll(…,
   "weapon", overlay)`; `runRiderPart`'s `actorSheetAfter(…, { overlay: built.overlay })`; `attackerStepsRun`'s
   `actorSheetAfter(…, { rng, overlay })`; `endsFromAttack`'s two `endOnSheet` get `overlay` (they had the lookup only).
4. **`convex/lib/adversaryHits.ts`**: `sheetAfterCard(…, overlay?)` (its `rollEnds` and `writeSheetChanges(…, true,
   overlay)`), `rollEnds(sheet, plan, overlay?)` (`endConditionsOnRoll(…, undefined, overlay)`), `rollEndLines(…,
   overlay?)`. The callers are incomingHits' (5).
5. **`convex/combatFeatures.ts`**: `featureHost(req, overlay)` → `rollHost(…, undefined, overlay)`; `ridesWith`'s
   `autoUsesOn(…, overlay)` (its `defaultOnRiders` had it); `resolveWithRiders`' `actorSheetAfter(…, { overlay:
   r.built.overlay })`; `riders`' `rollHost(…, undefined, overlay)` (its `riderOptions` had it); `shiftStance` reads
   `contentOf` once for `ownedHere` and `effectEndsOf(e, usesLookup(overlay), overlay)`.
6. **`convex/lib/featureRunner.ts`** (`resolveFeatureUse`, all `built.overlay`): `actorSheetAfter`, the allies'
   `writeSheetChanges`, the stance shift's `effectEndsOf`, the `usedAgain` `endOnSheet`, and `instanceWrites`' lookup
   (`usesLookup(built.overlay)`, as combatCards does). **`convex/lib/allyPicks.ts`**: `writeSheetChanges(…, false,
   run.built.overlay)`. **`convex/lib/cardHand.ts`**: the three `actorSheetAfter(…, { …, overlay })`.
   **`convex/lib/incomingHits.ts`**: `actorSheetAfter(…, { …, overlay })` (feature answer, after-hit feature);
   `sheetAfterCard(…, overlay)` and `rollEndLines(…, overlay)` (card answer, after-hit autos and answer);
   `hitEndEvents`' `endOnSheet` / `effectEndsOf` get `overlay`; `payToMaintain` and `maintainViews` pass it to
   `effectEndsOf` (the first reads `adversaryOverlay` once, only when the effect exists, as before).
7. **`convex/lib/combatMovement.ts`** `rollCloak`: `endConditionsOnRoll(…, roll, undefined, overlay)` with
   `resolveDuality`'s own `overlay`.
8. **`convex/lib/cardRows.ts`** `effectSource` callers: `planEndsOnSheet(…, lookup?, overlay?)` (with `sheetMadeBy` and
   `withoutEffects(…, overlay?)`; `applyUseEnds` passes `built.overlay`); `castersEffect(…, overlay)` through
   `endOnTokensGone(…, lookup?, overlay?)` (`endTokensGone` passes `input.overlay`); `endSharedGrants(…, lookup?,
   overlay?)`; `endGrantedBenefit(…, lookup?, overlay?)`. `endOnSheet`'s opts take `overlay?`: its `effectEndsOf(e,
   opts.lookup ?? usesLookup(opts.overlay), opts.overlay)`.
9. **`convex/lib/adversaryFeatures.ts`**: `selfCombatant(instance, block, overlay?)` → `instanceStatsOf(instance,
   overlay)` (`featureAsk` reads `contentOf`, memoized); `instanceBearerRiders(instance, on, overlay?)` → `entrySteps(…,
   overlay)`; `sheetLasting`'s `effectSource(e, overlay)`.

## API for later tracers

```ts
selfCombatant(instance, block, overlay?); instanceBearerRiders(instance, on, overlay?);       // adversaryFeatures
sheetAfterCard(sheet, plan, who, cardName, overlay?); rollEnds(sheet, plan, overlay?);
rollEndLines(name, sheet, plan, overlay?);                                                    // adversaryHits
endOnSheet(sheet, occ, { …, overlay? }); planEndsOnSheet(sheet, steps, who, cardId, lookup?, overlay?);
endOnTokensGone(caster, party, sourceIds, lookup?, overlay?); endSharedGrants(ended, party, lookup?, overlay?);
endGrantedBenefit(sheet, effectId, lookup?, overlay?);                                        // cardRows
rollEndSituationHolds(effect, situations, overlay?); grantEndsOnRoll(sheet, ids, ended, party, overlay?);  // rolls
```

## Checks

- `pnpm typecheck` (web + mobile): pass. `pnpm lint`: 0 errors (warnings only, none in the touched files).
- vitest (`--maxWorkers=3`): `tests/convex/homebrew-wiring-2.test.ts` (new, 5: a homebrew feature's use writes its
  condition marker; that condition ends on a roll with Fear through the dice box, a weapon attack and a move's Finesse
  roll, and stays on a roll with Hope; a homebrew block's rider on a PC adds +100 to the Bear's attack once this
  campaign has the block, not while only another campaign has it). Reverting `rolls.ts`, `combatActions.ts` or
  `combatMovement.ts` alone fails exactly its test; on master all 5 fail. Plus 58 related suites (homebrew-*,
  adversary-*, lane-c2/e1/e6, lane3-*/lane4-* use paths, attacks, hits and endings, rolls, rests, cloaked, stance,
  beastform, unshakable, feature prompts, riders, ally picks, drawer answers, token movement, authz-matrix): 59 files,
  717 tests pass.

## Changes needed outside the owns

1. `convex/combatCards.ts` (card roll's shared grants): `endSharedGrants(rollEnded, party…, undefined, built.overlay)`.

## Open questions

1. **Narrowest reading.** The listed calls are all wired; same-kind calls in the owned files were wired only where an
   overlay was already in hand (listed above). Left on the book, no overlay in hand without a new parameter on a
   function not listed: `cardRows`' `endForCasterOnSheets`, `endOnDefeat`, `refusedConditions`, `endOnSpellCast` (its
   caller `endSpellCast` has the overlay and passes its lookup), `liftTargetTags`, `gmFearForInstanceEffect` (they take a
   `lookup`, and their `effectSource` / `instanceEffectSource` reads no overlay: only a beside homebrew feature's effect
   id needs it); `holdsSource` reads `owned(sheet)` without the overlay (a beside feature does not count as held for
   the caster fallback); `adversaryFeatures`' `tagEntry` (a tag's riders come from the book's cards and blocks only).
2. **`selfCombatant`**: the plan named only `instanceStatsOf` inside it; all its callers in owns now pass the overlay so a
   homebrew Transform form's numbers reach the engine.
