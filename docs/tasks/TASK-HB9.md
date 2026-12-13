# TASK-HB9: Engine: feature uses, drawer and prompts

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB9, bead dcm-jh6d.73. Branch `hb9-engine-features` from master
(HB1-HB8, HB11, LT1 merged).

## Goal

The feature drawer lists and runs the campaign's version of every feature a character holds, with granted and item
features, and its prompts survive an edit.

## Done

No `featureEffect`, `getWeapon` or `featureEffect(...)!` is left in the owned files. The overlay is read once per call
(`contentOf`, memoized per `ctx.db`) and passed down; exported helpers take it as an optional last argument (default
`NO_HOMEBREW`), so callers outside the owns keep the SRD.

- **`convex/lib/featureRunner.ts`**
  - `pickFeature({ …, overlay })`: held features through `ownedHere(sheet, campaign, overlay)` (granted features and
    equipped homebrew items' features included), the entry through `featureEffectIn(overlay, id)`, the sheet's numbers
    through `sheetNumbers(sheet, { …, overlay })`, its facts through `factsOf(…, overlay)` / `ownFacts(…, overlay)`.
  - HOMEBREW_CHANGED (`homebrewChanged()`): a use asked of a homebrew feature (`isHomebrewFeature(overlay, id)`: the
    overlay answers for the id, or it is the feature of an equipped homebrew item) whose entry is gone, whose use is gone
    or that an edit made text-only. Nothing is paid; an SRD feature refuses as before.
  - `ownFacts(sheet, featureId, overlay?)`: weapon ranges through `resolveWeapon`. `factsOf(sheet, used, overlay?)`:
    `featureIdOfEffect(e, overlay)`. `withCreatureAreas(…, characterId, overlay?)`: `activeAreasOnMap(ctx, mapId,
    overlay)` (HB8's line 436).
- **`convex/combatFeatures.ts`**: `prepare` reads the overlay once and returns it; `useFeature`, `sanction` (its
  re-check), `riders`, `setFlying`, `shiftStance`, `refocus` use it (`ridesWith(…, overlay)` →
  `defaultOnRiders(…, overlay)`; `riderOptions(…, overlay)`; `featureScope(campaign, overlay)`). A sanction whose use an
  edit removed refuses approval with HOMEBREW_CHANGED; `approve: false` declines it as before.
- **`convex/combatFeaturesReads.ts`**: `drawer` passes the overlay to `drawerOf`; `pending` names the feature from it.
- **`convex/lib/featureDrawer.ts`**: `drawerOf(…, augments, overlay?)`: every held feature's entry, uses, badges and
  upgrades are the campaign's; `homebrew: true` marks a feature the campaign's homebrew answers for; `how` of a homebrew
  feature reads its entry (first non-passive use); the Armor tracker reads `derivedDefense` with the overlay (homebrew
  Armor Score) and shows the clamped `armorMarked` (HB4 Open question 5).
- **`convex/featurePrompts.ts`**: `rollCount`, `targetCount`, `charge` (both paths), `answerDifficulty` (through
  `runCharge`) and `allyRoll` read the campaign's version. `allyRoll` of a homebrew feature whose rolled-by-an-ally use is
  gone refuses with HOMEBREW_CHANGED; the GM's `cancelAllyRoll` dismisses it.
- **`convex/featurePromptsReads.ts`**: `allyRolls` no longer asserts the entry exists (`featureEffect(…)!`): a use an edit
  removed lists with no enemies to pick, and every name comes from the overlay.
- **`convex/lib/featurePrompts.ts`**: `rolledFirstUse(featureId, useId, overlay?)`, `featureName(featureId, overlay?)`,
  `rollAndStoreCount({ …, overlay? })` (the actor's card domains).
- **`convex/lib/unshakable.ts`**: unchanged (see Open questions 4).

Limits and tokens: a replaced feature keeps its original id (HB4), a beside or granted one its own
`<source>:homebrew:<key>`, so `feat:<id>` keys stay put through edit, mode switch, archive and restore (tests).

## API for later tracers

```ts
pickFeature({ …, overlay });                                // convex/lib/featureRunner.ts
isHomebrewFeature(overlay, featureId); homebrewChanged();
factsOf(sheet, rollUsedExperience, overlay); ownFacts(sheet, featureId, overlay);
withCreatureAreas(ctx, scene, token, facts, characterId, overlay);
drawerOf(characterId, sheet, campaign, augments, overlay);   // convex/lib/featureDrawer.ts; Drawer feature `homebrew?: true`
rolledFirstUse(featureId, useId, overlay); featureName(featureId, overlay); rollAndStoreCount({ …, overlay });
```

## Checks

- `pnpm typecheck`, `pnpm lint`: pass.
- vitest (`--maxWorkers=2`): `tests/convex/homebrew-feature-uses.test.ts` (5: an edited Hope feature costs 1 Hope instead
  of 3 and shows the campaign's name and text under the original id; a granted feature has a Use button and keeps its
  once-per-rest limit through edit, mode switch, archive and restore; a replaced feature's limit stays on its original id
  through an edit; a waiting sanction whose use was removed refuses with HOMEBREW_CHANGED, pays nothing and is declined,
  and a direct use of the gone use refuses the same way; no Homebrew mark without homebrew), plus every test that calls
  the touched modules (combat-features, feature-prompts, cannonball, drawer-answers-d5, beastform-*, unshakable,
  shadow-stepper, stance-drop, hud-sheet, lane*/rules* feature paths, homebrew-attacks, ally-picks, combat-riders,
  authz-matrix): pass.

## Open questions

1. **Out-of-owns: item features are not listed in the drawer yet.** The drawer's client sections
   (`src/components/combat-map/drawer/list/model.ts`, HB13's) switch on `source` and know no `item`, so adding
   `v.literal("item")` to `featureDrawer.ts`'s source union breaks the web typecheck. `drawerOf` filters `source ===
   "item"` out for now; their passives count (HB4) and `useFeature` runs them (`pickFeature` holds them through the
   overlay). Change (both at once): `convex/lib/featureDrawer.ts` add `v.literal("item")` to `source` and drop the
   `listed` filter; `model.ts` `sectionOf`: `case "item": return "other";` (or an "Items" section).
2. **Out-of-owns callers that still pass no overlay** (each one line):
   - `convex/lib/combatActions.ts` `runRiderPart` and `convex/lib/allyPicks.ts` `dryRun`: `pickFeature({ …, overlay })`
     (HB7 Open question 1); `combatActions.ts:1333/1340/1345` `withCreatureAreas(…, characterId ?? null, overlay)`;
     `:1832` `factsOf(sheet, rollUsedExperience, overlay)`.
   - `convex/combatCards.ts:755` `autoUsesOn(sheet, campaign, host)` → `autoRiders(sheet, campaign, host, overlay)` (a
     feature's automatic riders read the SRD until then; `ridesWith` calls it).
   - `convex/combatHud.ts:256` `drawerOf(character._id, s, campaign, augments, await contentOf(ctx, campaign))` (HB10).
3. **Narrowest reading of HOMEBREW_CHANGED**: only for ids the campaign's homebrew answers for, and only when a use was
   asked (`useId` sent, as every queued prompt stores it) or, for an ally roll, when its rolled-by-an-ally use is gone. A
   homebrew feature whose use still exists but no longer fits (other targets, other costs) refuses as an SRD feature
   would. Dismissal reuses what exists: `sanction` with `approve: false`, `cancelAllyRoll` (GM), `answerDifficulty` with
   `null`; a stored target count is declined by the next roll or the scene's end. The asked ally cannot dismiss an ally
   roll themselves (no new public function).
4. **Unshakable** (`unshakable.ts`) reads `owned(sheet)` without the overlay: whether a sheet holds Unshakable is the same
   either way (a replacing copy keeps the SRD id; a beside copy has another id), and its d6 is a built-in rule (not one of
   Q4's 13). Threading the overlay would touch incomingHits / combatCards / cardRunner callers for no change.
5. **Flying** (`FLYING_FEATURES`) and the drawer's `how` for SRD features come from the book's classification: a beside
   homebrew feature cannot turn the Flying toggle on.
6. **The 13 built-in features (Q4 a)**: giving one new steps does not switch its built-in part off here (not in HB9's
   goal; the built-ins live in class-features / cardRunner).
