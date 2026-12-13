# TASK-HB4: Pure rules read the overlay: held features, passives, derived stats

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB4, bead dcm-jh6d.73. Branch `hb4-pure-rules` from master
(HB1, HB2, HB3, LT1 merged).

## Goal

With an overlay in scope, the features a sheet holds, their passive bonuses, Evasion, Armor Score, thresholds, traits
and Spellcast come from the campaign's version, including granted features and the features of equipped homebrew
items.

## Done

The overlay is an optional argument everywhere (default `NO_HOMEBREW`), so every untouched caller keeps the SRD.

- **`FeatureScope.overlay?`** (`src/lib/domain/class-features/types.ts`) and **`OwnedScope.overlay?`**
  (`feature-effects/owned.ts`): the one vehicle. `derived.ts` passes it from `FeatureScope` to `owned` / `passiveMods`,
  and `run.ts`'s `sheetNumbers(sheet, scope)` gets it through the same `scope` (no change needed there).
- **`owned()`** (`feature-effects/owned.ts`):
  - A replaced feature answers under its original id (limits, tokens and upgrades keep their keys) with the campaign's
    name and text (`resolveFeature`) and `homebrew` (the mark); its usage stays the original's classification.
  - `sheet.homebrewFeatures` (Q1 a, the GM's grants) follow the stances: a homebrew row's id or an SRD feature id;
    ids that resolve to nothing are skipped; duplicates fold as before.
  - The feature of an equipped homebrew weapon or armor (`primaryWeaponId`, `secondaryWeaponId`, `armorId` that the
    overlay answers for) is held under the new source `item`, id `item:<item id>:feature` (`itemFeatureId`), when the
    row has a printed feature line or effects.
  - The usage of a homebrew feature without a classification (beside, granted, item) reads its effect entry: every use
    passive `passive`, any other use `combat`, none `outOfCombat` (as an unclassified feature, and as HB3's card from
    scratch).
  - `OwnedFeature.source` is `HeldFeatureSource` (`FeatureSource | "item"`); `OwnedFeature.homebrew?` is the mark.
- **Ids** (`feature-effects/ids.ts`, `types.ts`): `ITEM_FEATURE_SOURCE`, `HeldFeatureSource`, `itemFeatureId(itemId)`,
  `parseHeldFeatureId(id)` (`parseFeatureId` plus `item`), `overlayFeatureIds(overlay)` (every feature id the overlay
  answers to). `FEATURE_SOURCES` / `parseFeatureId` are unchanged (see Open questions 1).
- **Passives** (`feature-effects/passives.ts`): `featureEffectIn(overlay, id)` (an item's effects, else
  `resolveFeatureEffect`); `activePassives` / `passiveMods` / `versusMods` read entries through it with `scope.overlay`;
  `sheetFacts(sheet, overlay?)` reads `feat:<hash>` keys of homebrew ids back from the overlay (hashed per call, the SRD
  map stays SRD-only); `featureHashCollision(id)` names the SRD feature whose hash a homebrew id would share (null: free).
- **Derived** (`characters/derived.ts`): weapons and armor through `resolveWeapon` / `resolveArmor` (a copy's numbers
  and printed feature line, so `equipmentModifiers` reads the copy's text); `derivedDefense` returns
  `armorMarked = min(sheet.armorMarked, armorScore)` (clamped on read, never written).
- **Rest** (`rest/feature-moves.ts`): `restFeaturesOf`'s default `entryOf` is `featureEffectIn(scope.overlay)`.
- **Slots** (`characters/slots.ts`): `getAncestry` from the heritage leaf instead of the `srd/index` barrel, which
  derived.ts reached through passives.ts → slots.ts.
- **Server** (`convex/lib`): `featureScope(campaign, overlay?)`, `ownedHere(sheet, campaign, overlay?)` (without an
  overlay its type says no feature has source `item`, which keeps `convex/lib/featureDrawer.ts`'s returns validator
  valid until HB9 widens it: Open questions 8);
  `conditionMarkers.ts`: `featureIdOfEffect`, `sourceEnds`, `conditionMarkerOf`, `isMarker`, `conditionSources`,
  `withoutCondition` take `overlay?` (a homebrew source's condition steps are read uncached; `SOURCE_STEPS` and the
  hash map stay SRD-only); `isFeatureUseId` accepts item ids, so their tokens and effects are `feat:`-keyed.

## API for later tracers

```ts
// pure
owned(sheet, { hopeAndFear, overlay });                    // OwnedFeature.homebrew, source "item"
passiveMods(sheet, state, { hopeAndFear, overlay }); activePassives(…); versusMods(…, scope);
derivedDefense(sheet, augments, { hopeAndFear, ikonis, overlay }).armorMarked;  // clamped
derivedThresholds(sheet, scope); derivedTraits(sheet, scope); withPassiveTraits(sheet, scope); sheetNumbers(sheet, scope);
featureEffectIn(overlay, featureId); featureHashCollision(homebrewFeatureId(source, key)); // HB12: refuse at create when non-null
sheetFacts(sheet, overlay); restFeaturesOf(sheet, { hopeAndFear, overlay });
itemFeatureId(itemId); parseHeldFeatureId(id); overlayFeatureIds(overlay);
// server
featureScope(campaign, overlay); ownedHere(sheet, campaign, overlay);
featureIdOfEffect(effect, overlay); sourceEnds(id, condition, overlay); conditionMarkerOf(effect, overlay);
isMarker(e, id, c, overlay); conditionSources(sheet, c, overlay); withoutCondition(sheet, c, overlay);
```

## Checks

- `pnpm typecheck`, `pnpm lint`: pass.
- vitest (`--maxWorkers=2`): `tests/unit/homebrew/held-features.test.ts`, `tests/unit/homebrew/derived.test.ts`, the
  other `tests/unit/homebrew/*` (drift included), and the unit tests that import the touched modules (derived,
  feature-passives, feature-classification, rest-feature-moves, feature-slots, spellcast-trait, derived-moon,
  lazy-boundaries, `tests/unit/feature-effects/**`, …): pass.

## Open questions

1. **`item` is not in `FEATURE_SOURCES`.** Adding it would widen `FeatureEffect.source`, which the effect descriptor
   (`src/lib/homebrew/effect-schema/descriptor.ts`, HB2's, generated) mirrors: the drift test would fail without a
   regenerate outside HB4's owns, and `tests/unit/feature-classification.test.ts:143` types `parsed.source` as a
   `FeatureSource`. So held features have `HeldFeatureSource`, `parseHeldFeatureId` reads item ids, and an item's
   entry is the `feature` effect kind with `source: "item"` set by `featureEffectIn` (as `resolveFeatureEffect` sets
   source and owner). Callers outside the owns that call `parseFeatureId` on a runner id (`convex/lib/featureRunner.ts`,
   `featurePrompts*`) do not know item ids yet: an item feature shows on the drawer and its passives count, but its
   Use buttons wait for the tracer that runs item features (HB13 / wave 4 callers).
2. **Item feature id** `item:<item id>:feature`: an item prints at most one feature (CB p.124), so the slug is fixed and
   a rename keeps the id. Only homebrew items (the overlay answers for the equipped id) hold one; an SRD item's printed
   feature stays `equipmentModifiers` text as today. A homebrew item's printed line is read by `equipmentModifiers` too
   (as for an SRD item), and its effects add passives: a GM who writes both "+1 Armor Score" text and a `+1 armorScore`
   mod gets +2. The editor (HB13) should say so.
3. **"Take the place of one feature they have"** (Q1 a) has no sheet field yet (HB1 gave `homebrewFeatures` only);
   granted features are added. HB12 decides how a grant replaces a held feature and changes `owned()` (it reads it).
4. **Spellcast**: homebrew has no subclasses (Q1 a), so the Spellcast trait still comes from the SRD subclass;
   its value comes from the traits the caller passes (`derivedTraits(sheet, scope)` with the overlay), so
   `spellcast.ts` is unchanged. `effects.ts` (`withEffects`) reads sheet effects only and is unchanged too.
5. **Armor clamp**: `derivedDefense(...).armorMarked` is the clamped value. Readers of `sheet.armorMarked` outside the
   owns (the sheet's Armor section, the HUD, `markArmor` in combat) still read the stored number; they switch when they
   get the overlay (wave 4 / HB13).
6. **Hash collisions**: `featureHashCollision` exists; the refusal at create belongs to `convex/homebrewFeatures.ts`
   (HB12). The unit test checks every SRD id and 2,000+ generated homebrew ids are free.
7. **Callers**: no caller passes an overlay yet (wave 4: `featureScope(campaign, await contentOf(ctx, campaign))`,
   `ownedHere(…, overlay)`; client: `useHomebrewOverlay()` into the `FeatureScope` of the sheet). `convex/lib/restView.ts`
   builds `{ hopeAndFear }` itself and needs `overlay` added.
8. **`convex/lib/featureDrawer.ts` (HB9's)**: its `features[].source` returns validator lists the eight
   `FeatureSource` literals. When HB9 passes the overlay to `ownedHere`, it adds `v.literal("item")` to that union
   (and the drawer shows item features with the Homebrew mark, `OwnedFeature.homebrew`).
