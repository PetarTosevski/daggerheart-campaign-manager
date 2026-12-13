# TASK-HB8: Engine: hits, reactions, areas and adversary actions

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB8, bead dcm-jh6d.73. Branch `hb8-engine-hits` from master
(HB1-HB6, LT1 merged).

## Goal

Incoming hits, the reaction window, areas on the map and adversary actions use the campaign's cards, features and
adversaries on both sides.

## Done

Every card, feature, weapon and adversary lookup in the owned files goes through the resolver with the campaign's
overlay; the overlay is read once per call (`contentOf`, memoized per `ctx.db`; `adversaryOverlay(ctx, campaignId)` where
only the id is at hand) and passed down.

- **`convex/lib/adversaryHits.ts`**: no `cardEffect` / `featureEffect` / `getDomainCard` / `adversaryTable` left.
  - `FeatureScope.overlay?`; `numbersScope(overlay)` (the derived-numbers scope: as "no scope" plus the overlay, so a
    campaign without homebrew reads the same numbers).
  - Trailing `overlay = NO_HOMEBREW`: `featureActor`, `answeringFeatures` (held features via `owned({ overlay })`, entries
    via `featureEffectIn`), `pcMods` (adversary effects via `adversaryFeatureSteps(…, overlay)`, cards via
    `resolveCardEffect`, features via `featureEffectIn`), `keywordGuards`, `pcDamageMods`, `pcFlags`, `markHpGuard`,
    `attackerAreasOnMap`, `attackerCombatant`, `featureReplayActor`, `runAfterHitCard`; `pcResistance`'s scope takes
    `overlay`; `windowPcOf(member, band?, scope?, overlay = scope?.overlay)`; `windowParty`'s `features.overlay`.
  - Optional `overlay?` (else `blockOf` / `adversaryOverlay` read it): `goldForHpOf`, `armorCostOf`, `hitKeywordInfoOf`,
    `hitKeywordOf`, `markHpKeywordOf`, `standardDamageOf`. `srdAttack` reads `resolveAdversary` (a replacing copy's
    attack keyword; a homebrew block's under `hb-<key>`).
  - `rebuildWindow` reads the overlay once (`adversaryOverlay`) and returns it on `Rebuilt.overlay`: stored answers replay
    with the campaign's version **now** (a card or use gone since folds nothing; the hit stands).
- **`convex/lib/incomingHits.ts`**: `openIncomingHit` reads the overlay once and passes it to the keyword, areas, party,
  attacker, armor cost and gold readers; `respondToHit`, `resolveIncomingHit`, `respondAfterHit`, `hitView` use
  `Rebuilt.overlay` / one read. Hit ends, maintain offers and refused conditions read `usesLookup(overlay)`;
  `hitEndEvents(…, overlay)`, `hitCasterEnds(…, overlay)`, `openingKeywordAsk(…, overlay)`, `featureView(…, overlay)`,
  `runAfterHitFeature(…, overlay)`. Names from `resolveCard`.
  - **HOMEBREW_CHANGED**: a card answer the window offered this responder whose homebrew card has no entry or lost the
    use asked for (`assertCardUnchanged`); a homebrew feature answer listed for the responder whose entry or asked use is
    gone; an after-hit offer of a homebrew card whose use is gone (runner `noUse`) or of a homebrew feature that no
    longer answers. Nothing is paid; the target can still answer armor / pass and the GM can resolve, so the hit itself
    is always taken. SRD cards and features never meet these checks (no change without homebrew).
- **`convex/lib/combatAreas.ts`**: `areaSpecOf(…, overlay)` (`resolveCardEffect` ?? `featureEffectIn`), `areaTokenKey`,
  `activeAreasOnMap(ctx, mapId, overlay)`, `sightBlockers`, `areaSightBlocks`, `memberConditionsFor`,
  `observerConditions`, `leaveGate` take `overlay = NO_HOMEBREW`. `moveRules` and `rangeTriggersAfterMove` read
  `contentOf` from the campaign they already read; `areasAfterMove` (`options.overlay`), `endAreasOwnerLeft`
  (`input.overlay`), `endAreasOnCasterEvent` (5th arg), `forcedMoveReduceOf` (4th arg), `forcedMove` / `pullIntoMelee`
  (`input.overlay`) take it or read it (`adversaryOverlay`) when the caller has none; `endAreasOwnerLeft` and
  `endAreasOnCasterEvent` read it only when there is an area to check. `runTriggeredUse` passes `built.overlay` on.
- **`convex/lib/adversaryActions.ts`**: `ActionScene.overlay` (`contentOf` in `actionScene`) carries it through the action:
  `resolveCreatures` (`blockOf`, `pcCombatant`), `preRollDefences`, `mapCreatures(…, overlay)`; `Work` takes it (7th
  constructor arg) for `formInstanceEffect` and `commit`'s `instanceStatsOf`. `pathMove`, `afterHitTriggers`,
  `respondPreRoll` / `replayHeld` (`heldAttacker(…, overlay)`; a homebrew before-roll feature that is gone refuses with
  HOMEBREW_CHANGED), `gmControlledAttack` (`gmControlOf(sheet, overlay)`, `resolveWeapon` instead of `getWeapon`),
  `pcRollAdversaryUses`, `pcEscape` read `contentOf` once.
- **`convex/adversaryActions.ts`**: `startCountdown`'s `blockOf` gets `contentOf(ctx, ctx.campaign)`.
- **`src/lib/domain/adversary-actions/**`**: no lookup there (pure window, attack and features code); unchanged.

## API for later tracers

```ts
numbersScope(overlay);                                     // convex/lib/adversaryHits.ts
featureActor(id, sheet, spellcastMode, overlay); answeringFeatures(sheet, hopeAndFear, overlay);
pcMods(sheet, hopeAndFear, overlay); keywordGuards(…, overlay); markHpGuard(sheet, hf, keyword, overlay);
windowPcOf(member, band?, scope?, overlay?); runAfterHitCard(…, spellcastMode, overlay); Rebuilt.overlay;
areaSpecOf(sourceId, useId, label, overlay); activeAreasOnMap(ctx, mapId, overlay);
memberConditionsFor(areas, tokens, token, overlay); observerConditions(…, overlay); areaSightBlocks(areas, tokens, overlay);
endAreasOwnerLeft(ctx, { …, overlay? }); areasAfterMove(…, { groupId?, overlay? }); endAreasOnCasterEvent(…, event, overlay?);
```

## Checks

- `pnpm typecheck` (web + mobile): pass. `pnpm lint`: 0 errors (warnings are pre-existing, apps/mobile tests).
- vitest (`--maxWorkers=2`): `tests/convex/homebrew-hits.test.ts` (new: an edited Shrug It Off reduces a Severe hit two
  steps instead of one; a homebrew block's on-hit save and Hexed condition land and read back through `pcMods` with the
  overlay only; a homebrew Mysterious Mist ends when its caster leaves it; a window opened before an edit refuses the
  removed use with HOMEBREW_CHANGED and the hit is still taken): 5 pass; plus lane3-e2-hits, lane-e2-hits,
  lane4-e2-hits, lane-e2-window, adversary-actions, adversary-area-features, lane-e4-areas-round2,
  lane-e4-targeting-areas, lane4-e4-areas-light, gm-owned-areas, homebrew-adversaries: 160 pass.

## Open questions

1. **Out-of-owns callers keep the SRD** until their tracers pass the overlay (default `NO_HOMEBREW`):
   `convex/lib/cardRunner.ts:798` `activeAreasOnMap(ctx, mapId)` and `:945-946` `memberConditionsFor` /
   `observerConditions` (pass `overlay`, already in `buildRun`); `convex/lib/combatActions.ts:2158-2159, 2442` (HB7);
   `convex/lib/combatVision.ts:209` `areaSightBlocks(await activeAreasOnMap(ctx, map._id, overlay), tokens, overlay)` (HB10);
   `convex/lib/featureRunner.ts:436` (HB9); `convex/lib/cardRows.ts:1023, 1110, 1127` (`areaSpecOf`, `activeAreasOnMap`);
   `convex/combatCards.ts:1322, 1350`, `convex/combatAreas.ts:51`, `convex/combatAreaEdits.ts:95`. Exact change: add the
   call's overlay (`contentOf(ctx, ctx.campaign)` or `built.overlay`) as the new last argument.
   `convex/combatTokens.ts` (`endAreasOwnerLeft`, `endAreasOnCasterEvent`, `areasAfterMove`) gets the campaign's version
   already (the functions read it when not given: one `campaigns` read); passing `{ overlay: await contentOf(ctx,
   ctx.campaign) }` saves that read.
2. **`convex/lib/cardRunner.ts` `pcCombatant(id, sheet, overlay)` ignores the overlay** (HB3: "taken for wave 4"), so a
   homebrew armor's score or thresholds do not reach the window's `armor` / `armorMax` or a target's Evasion yet. HB8 passes
   the overlay everywhere it calls it; the body is cardRunner's (HB7 / HB10). `windowPcOf`'s thresholds already read it.
3. **`convex/lib/adversaryFeatures.ts` `attackedRidersOn` / `sheetLasting`** read the SRD's adversary effects for a PC's
   sheet effects (no overlay argument): riders on attacks against a PC marked by a homebrew block do not fold yet.
   Needs an `overlay` argument there (not HB8's file).
4. **Beastforms** (`beastformEndsOn` in `incomingHits.ts`) stay the SRD's: Beastforms are not in this plan.
5. **Narrowest reading of HOMEBREW_CHANGED**: it is raised only for homebrew entries the window or offer listed, when the
   entry or the use asked for is gone. A homebrew card whose use still exists but no longer fits the hit refuses as an SRD
   card would (NOT_A_RESPONDER / the runner's refusal). A stored answer whose use is gone replays as nothing (no fold),
   and the hit resolves with the rest.
6. **`derivedThresholds` / `sheetNumbers` with an overlay** use `numbersScope` (Hope & Fear on, as with no scope), not the
   campaign's Hope & Fear option, so a campaign without homebrew reads exactly what it read before.
