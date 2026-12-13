# TASK-HB7: Engine: attacks, riders and ally picks

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB7, bead dcm-jh6d.73. Branch `hb7-engine-attacks` from master
(HB1-HB6, LT1 merged).

## Goal

Weapon attacks, the riders a player can add, what a target's conditions add and ally picks use the campaign's cards,
features, weapons and adversaries.

## Done

No direct `cardEffect`, `featureEffect`, `getDomainCard`, `getWeapon`, `srdAdversary`, `cardUsage` or `srdUses` call is
left in the owned files. The overlay is read once per call (`contentOf`, memoized on `ctx.db`) and passed down; exported
helpers take it as an optional last argument (default `NO_HOMEBREW`), so callers outside the owns keep the SRD.

- **`convex/lib/combatActions.ts`**
  - Weapons: `weaponIn(sheet, slot, overlay?)` and `equippedWeapon(…, overlay?)` resolve through `resolveWeapon` (a
    replacing copy under the SRD id, a beside copy under `hb-<key>`): range, trait and damage type of the attack.
  - Riders: `pickRiders`, `autoRiders`, `defaultOnRiders`, `riderOptions`, `damagePrompts`, `setupReach` take `overlay?`;
    cards through `resolveCardEffect` / `resolveCard` / `usageOf`, features through `ownedHere(…, overlay)` and
    `featureEffectIn` (granted and item features included). `heldEntries` returns the raw entry and holdings too.
  - `RiderEnv.overlay?` (absent: `contentOf`); `runRiderPart` picks a card rider with it (`pickCard(…, overlay)`).
  - Targets: the local `blockOf(ctx, instance, overlay)` reads a replacing copy's type, Minion X and resistance
    (`resolveAdversary`, `homebrewResistance`); `targetFacts`, `withoutForcedStress` pass it to `adversaryFeatures.blockOf`;
    `instanceAttackedRiders(…, overlay?)` reads `adv:` / `card:` / `feat:` modifiers with `entrySteps(…, overlay)`.
  - `tagRiderEntry(tag, overlay, own)`: the campaign's own cards, features and adversaries first (`overlayTagRiders`,
    built per call, never cached), then the SRD's (the module cache is SRD-only and now lists every entry per tag, so an
    SRD entry the campaign replaces is skipped).
  - `resolveAttack` reads the overlay once: live mods, Spirit Weapon, Sneak Attack's offer, Sacred Resonance, the after-roll
    offers and answer, the riders' instance writes (`usesLookup(overlay)`), allies' automatic uses (`allyAutoRuns(…,
    overlay?)`), effect ends (`endsFromAttack(…, overlay?)`, `partyEndsFromAttack` lookup, `uncloakedByAttack(…,
    overlay?)`), Minion offers, rider benefits (`attackerStepsRun(…, overlay?)`), `payerFlags(…, overlay?)`.
  - HOMEBREW_CHANGED: `pickRiders` for a rider whose use id the campaign's card or feature no longer has;
    `answerRiderPick` `use` on a rider whose use an edit removed (or made no longer a rider); `pass`
    still dismisses it. A held attack's after-roll `use` whose feature use is gone refuses the same way (Pass resolves it).
- **`convex/combatActions.ts`**: `attack` and `afterRoll` resolve the weapon, the riders, the reach and the sanction's
  pre-check with the overlay.
- **`convex/lib/allyPicks.ts`**: `riderUseOf(r, overlay?)` (exported); `openRiderAllyPicks` / `dryRun` / `completeRider`
  use the campaign's version. `answerAllyPick` refuses a rider pick whose use is gone (HOMEBREW_CHANGED);
  `sendAllyPicks` declines it whatever its review state (the actor or the GM dismisses it with `allyPicks.send`; a GM line
  says nothing applied). `riderHasOwnPicks(r)` keeps one argument (it is a `.filter` callback in combatCards).
- **`convex/combatRequestsReads.ts`**: `mine` names the after-roll options and the rider prompt's costs from the overlay;
  `withdrawn` names the use with it. **`convex/lib/withdrawals.ts`**: `withdrawalUseName(…, overlay?)`.

## API for later tracers

```ts
weaponIn(sheet, slot, overlay); equippedWeapon(sheet, slot, overlay);
pickRiders(sheet, campaign, host, riders, overlay); autoRiders(sheet, campaign, host, overlay);
defaultOnRiders(sheet, campaign, host, off, already, overlay); riderOptions(sheet, campaign, host, overlay);
damagePrompts(sheet, campaign, host, overlay); setupReach(picked, overlay);
const env: RiderEnv = { …, overlay };          // runRiderPart / openRiderAllyPicks read it
instanceAttackedRiders(instance, sheet, me, overlay); targetFacts(ctx, s, areas, target, sheet, me, overlay);
withoutForcedStress(ctx, writes, known, overlay); afterRollOffers(…, from, scene, overlay); payerFlags(sheet, campaign, overlay);
allyAutoRuns(…, rangeNotes, overlay); endsFromAttack(ctx, campaignId, token, sheet, record, at, overlay);
uncloakedByAttack(sheet, overlay); spiritWeaponOn(…, roll, overlay); attackerStepsRun(…, spellcastMode, overlay);
riderUseOf(rider, overlay) /* allyPicks */; withdrawalUseName(action, sheet, campaign, overlay);
```

## Checks

- `pnpm typecheck`, `pnpm lint`: pass.
- vitest (`--maxWorkers=2`): `tests/convex/homebrew-attacks.test.ts` (5: an edited card rider's cost and damage, an
  edited weapon's range and damage type, a homebrew tag's `attackedRider` through `tagRiderEntry`, each in this campaign
  only against a second campaign's row; a rider prompt and an ally pick whose use is gone refuse with HOMEBREW_CHANGED,
  are dismissed and pay nothing), plus ally-picks, combat-attack, combat-attack-authz, combat-riders, combat-cards,
  e2e-seed-held-attack, hud-withdraw, lane3-e1b-attack, lane4-e1b-attack, rules-pc-attacks, homebrew-adversaries,
  homebrew-cards: pass.

## Open questions

1. **Out-of-owns: feature riders run the book's entry until `pickFeature` takes the overlay (HB9 owns
   `convex/lib/featureRunner.ts`).** The options, picking, costs shown and availability are the campaign's; the run
   (`pickFeature` → `ownedHere(sheet, campaign)` + `featureEffect`) is not, and a granted / beside / item feature rider is
   FEATURE_NOT_OWNED there. Change: `pickFeature` input `overlay?: HomebrewOverlay`, used for `ownedHere(sheet,
   input.campaign, input.overlay)` and `featureEffectIn(input.overlay ?? NO_HOMEBREW, id)`; then
   `convex/lib/combatActions.ts` `runRiderPart` and `convex/lib/allyPicks.ts` `dryRun` add `overlay: await overlayOf(env)`
   / `overlay` to the `pickFeature({ … })` call (one line each).
2. **Out-of-owns: the weapon's damage dice are rolled in `convex/lib/rolls.ts` (HB10).** `prepareDamage` / `magicDamage`
   read `getWeapon(sheet.primaryWeaponId)`: a replacing copy rolls the book's dice, and a beside weapon (`hb-<key>`)
   refuses the damage roll ("No primary weapon is equipped"). Change: `resolveWeapon(scope.overlay ?? NO_HOMEBREW, id)`
   at rolls.ts:973 and :1004 and `featureScope(campaign, await contentOf(ctx, campaign))` in `resolveDamage` (and
   `resolveDuality` / `prepareDuality` callers). The test here checks the copy's range and damage type (both read in
   combatActions); the dice wait for HB10.
3. **Out-of-owns callers that still pass no overlay** (each one line):
   - `convex/combatRidersReads.ts:38-40`: `const overlay = await contentOf(ctx, ctx.campaign)`; `weaponIn(sheet, slot ??
     "primary", overlay)`; `riderOptions(sheet, ctx.campaign, host, overlay)` (the Attack bar's rider toggles).
   - `convex/combatActionsReads.ts:48`: `weaponIn(sheet, slot ?? "primary", await contentOf(ctx, ctx.campaign))` (target
     hints' range).
   - `convex/combatRequests.ts:60` (GM sanction) and `:132` (e2e seed): `equippedWeapon(…, await contentOf(ctx,
     ctx.campaign))`.
   - `convex/combatCards.ts` (HB3's): `:716` `weaponIn(sheet, slot, overlay)`, `:756` `autoRiders(…, overlay)`, `:868`
     `pickRiders(…, overlay)`, `:870` `chosenAll.filter((r) => hasOwnPicks(riderUseOf(r, use.overlay)?.steps ?? []))`,
     `:872` / `:1443` `defaultOnRiders(…, overlay)`, `:990` `damagePrompts(…, overlay)`.
   - `convex/combatFeatures.ts` (HB9): `:247` `defaultOnRiders(…, overlay)`, `:465` `riderOptions(…, overlay)`.
   - `convex/combatWithdraw.ts:63`: `withdrawalUseName(action, sheet, ctx.campaign, await contentOf(ctx, ctx.campaign))`.
4. **A held or sanctioned attack whose stored riders an edit changed** (narrowest reading): the replay re-checks them
   with `pickRiders`; a rider whose use id the campaign's card or feature no longer has refuses with HOMEBREW_CHANGED
   (any other mismatch stays INVALID). Such a held attack (`afterRoll`) cannot be passed either, since Pass replays the
   riders too; it closes when the encounter ends. Dropping gone riders on replay would change `resolveAttack`'s answer
   for every caller, so it is left for a decision.
5. **Ally pick dismissal** reuses `allyPicks.send` (no new public function): with the rider's use gone it declines the
   row before or after the review. The last chooser's `answer` refuses with HOMEBREW_CHANGED rather than declining
   silently (the old behaviour for a missing use, which the SRD never produced).
6. `endConditionsOnRoll` (cardRunner) and `endAdversaryConditionsOnRoll` (cardRows) take no overlay; a homebrew
   condition that ends on the attacker's roll still reads the SRD there (not HB7's files).
