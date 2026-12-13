# TASK-HB5: Adversaries: replace / beside, effects run on the server

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB5, bead dcm-jh6d.73. Branch `hb5-adversaries` from master
(HB1, HB2, HB3, LT1 merged).

## Goal

A copied adversary keeps its working features: in a fight its edited attack and effect data run as the original's did,
and a replacing copy is what the campaign gets wherever the original is named (encounters, summons, Transform, Battle
Points).

## Done

- **`src/lib/adversaries/custom.ts`**: `fromSrd` copies the entry's effect data (`effects`, JSON text of its
  `AdversaryFeatureEffect[]`) and its resistance (`resistance`, CA2's table, with `conditional`). `CustomAdversaryInput`
  gains optional `resistance` and `effects`; `validateCustom` carries both through (Convex checks the resistance's
  shape, the server the effects text), so today's web editor and the phone's "Duplicate & edit" send them unchanged.
- **`convex/customAdversaries.ts`**:
  - `create` (widened args: `adversary.resistance?`, `adversary.effects?`, `mode?`). With the `homebrew` switch on for
    the campaign's GM, every new block is a homebrew block through `insertHomebrew`: key from `homebrewKeyFor(name)`,
    `mode` (default `beside`, which is what a custom block always was), `schemaVersion`, `version: 1`, effects checked
    with `validateEffect("adversary")` and the dry run (INVALID with the path). `mode` with the switch off is
    FEATURE_OFF; without the switch the effects are not kept (the resistance is). `replace` without `basedOn` is
    INVALID; a second live replacing block of one original HOMEBREW_REPLACED.
  - `update` **patches** (`ctx.db.patch`), so key, mode, schemaVersion, effects, version and archive survive (TASK-HB1
    gap 4); `hordePerHp: undefined` still drops it from a non-Horde. Widened patch: `resistance` and `effects` (null
    clears; `effects` only on a homebrew block, INVALID otherwise, FEATURE_OFF with the switch off). Optional
    `version`: checked (HOMEBREW_CHANGED) on a homebrew block; every write to a homebrew block saves the previous
    version (`homebrewRevisions`) and bumps it.
  - New `setMode` / `archive` / `restore` `{ customId, version, ... } -> { version }`, as `homebrewCards`' (INVALID for a
    block made before homebrew, FEATURE_OFF with the switch off).
- **Engine** (every `srdAdversary` / `adversaryEffects` lookup in the owned files goes through
  `resolveAdversary` / `resolveAdversaryEffects`):
  - `convex/lib/adversaryFeatures.ts`: `blockOf(ctx, instance, overlay?)` (reads `adversaryOverlay` when the caller
    passes none, so the out-of-owns callers get the campaign's version too). SRD source: the campaign's replacing copy
    (attack, features, effects; resistance from the row, `homebrewResistance`). Custom source: the row as before, and a
    homebrew block's id is **`hb-<key>`** (was `custom:<id>`, which never matched `ADVERSARY_SHEET_EFFECT`) with its
    effect data while the overlay holds it. `formOf`, `instanceStatsOf`, `formInstanceEffect`, `adversaryFeatureSteps`,
    `mapCreatures`, `gmControlOf` take an optional `overlay` (Transform reads the campaign's version);
    `entrySteps` passes its overlay on; `loadActor` / `featureAsk` read `contentOf` once.
  - `convex/lib/cardRunner.ts`: `Creatures` takes the overlay (6th argument, default none); its stat block reader, the
    runner's creature names, `planHandoff`'s form name and `barsHopeFeatures` (now
    `async (ctx, instance, overlay)`; a homebrew custom block's flags count) read the campaign's version.
    `entryStepsOf` reads `hb-<key>` effects through the overlay, so `sheetModsOn` / `instanceModsOn` read them back.
  - `convex/encounters.ts`: `addAdversary` (and so summons) and `get` resolve the slug through the overlay; an `hb-`
    id is not an SRD source (ADVERSARY_UNKNOWN; homebrew blocks are added as `custom`); an archived block is out of the
    picker (ADVERSARY_UNKNOWN). `convex/sessionPrep.ts`: Battle Points read the replacing copy's type and tier.
    `convex/lib/combatTokenViews.ts`: `adversaryType(…, overlay?)`. `convex/lib/encounters.ts`: `adversaryOverlay(ctx,
    campaignId)`.
  - `convex/encounterTracking.ts`: `minionX` through the resolver; new **`updateNumbers`** `{ instanceId }` (keyed GM
    mutation, running encounter): copies the block's current Difficulty, thresholds and HP / Stress maximums into the
    instance; marked HP and Stress stay (held within the new maximums), a Minion group keeps its size, `defeated` is not
    touched (Q7 a).
- A player's token views and feed: unchanged shape (only `adversaryType`'s value can differ for a replacing copy).

## API for later tracers

```ts
// server
await blockOf(ctx, instance, overlay?);          // Block.adversaryId: slug | "hb-<key>" | "custom:<id>"
await adversaryOverlay(ctx, campaignId);         // convex/lib/encounters.ts
formOf(instance, overlay); instanceStatsOf(instance, overlay); formInstanceEffect(effects, id, feature, overlay);
adversaryFeatureSteps(id, feature, overlay); mapCreatures(self, instances, party, map, overlay); gmControlOf(sheet, overlay);
homebrewResistance(overlay, id);                 // a replacing copy's stored resistance
new Creatures(ctx, campaignId, scene, sheet, sightMode, overlay); await barsHopeFeatures(ctx, instance, overlay);
await adversaryType(ctx, campaignId, instance, overlay?);
// public functions
api.customAdversaries.create({ adversary, basedOn?, mode? }); api.customAdversaries.update({ customId, patch, version? });
api.customAdversaries.{setMode, archive, restore}({ customId, version, mode? }) -> { version };
api.encounterTracking.updateNumbers({ instanceId }) -> { stats, hp, stress };
```

## Checks

- `pnpm typecheck`, `pnpm lint`: pass.
- vitest (`--maxWorkers=2`): `tests/convex/homebrew-adversaries.test.ts`, `tests/convex/authz/homebrew-adversaries.test.ts`,
  `tests/convex/custom-adversaries.test.ts`, `tests/unit/custom-adversaries.test.ts`, plus authz-matrix,
  unauthenticated-sweep, schema-guard, authz/adversaries, adversary-actions, adversary-sheet-effect-mods,
  adversary-countdowns, adversary-area-features, rules-adversary-attacks, encounters, encounter-tracking, session-prep,
  session-encounter, combat-cards, combat-tokens, combat-riders, homebrew-cards, homebrew-foundation, lane3-e7-round3,
  lane-e2-ends, lane3-e2-hits, lane4-e1a-use-paths: pass.
- No e2e spec is HB5's.

## Open questions

1. **Dice attack modifier and countdown label are NOT widened on this branch (TASK-HB1 gap 3; acceptance "no longer
   loses a dice attack bonus or a non-plain countdown").** Widening `convex/lib/validators/encounters.ts` (not in HB5's
   owns) and `CustomAdversaryInput` breaks the typecheck of two files outside HB5's owns, which read the fields as
   numbers: `src/components/adversaries/custom/editor.tsx` (HB16) and `apps/mobile/src/features/adversaries/editor.tsx`
   (PH). Verified: with the validator and `custom.ts` hunks below applied, `pnpm typecheck` fails only on the three
   editor lines the editor hunks change (the editor hunks themselves were not applied: outside HB5's owns). Until then `fromSrd` still folds a dice bonus into the attack's name and a non-plain countdown into the
   feature's text (its effect data still holds the countdown step and the runner the dice). Patch for the merge (or for
   HB16 + the phone tracer):

```diff
--- a/convex/lib/validators/encounters.ts
-const attackValidator = v.object({ modifier: v.number(), name: v.string(), range: v.string(), damage: v.string() });
+/** Plan homebrew HB5 (widened): `modifier` may also be the printed dice bonus ("+2d4"), as in `AdversaryDef.attack`. */
+const attackValidator = v.object({ modifier: v.union(v.number(), v.string()), name: v.string(), range: v.string(), damage: v.string() });
@@ featureValidator
-  countdown: v.optional(v.number()),
+  /** A plain countdown's start (N of "Countdown (N)"), or (widened) its printed label ("Countdown (Loop 1d6)"). */
+  countdown: v.optional(v.union(v.number(), v.string())),
--- a/src/lib/adversaries/custom.ts
-  countdown?: number;                                   // CustomFeature
+  countdown?: number | string;
-  attack: { modifier: number; name: string; range: string; damage: string };
+  attack: { modifier: number | string; name: string; range: string; damage: string };
+  // LIMITS: countdownLabel: 60, modifierDice: [1, 10], modifierSides: [2, 20]
+  // validateCustom: modifier = typeof m === "number" ? whole(m, LIMITS.modifier, …) : dice text /^\+?(\d*)d(\d+)$/
+  //   (1-10 dice of 2-20 sides, normalised "+NdS"); countdown = number within LIMITS.countdown or a 1-60 character label
+  // fromSrd: attack.modifier = def.attack.modifier (no "(+2d4)" in the name); feature text = f.text;
+  //   countdown = plain ? Number(plain[1]) : f.countdown (when the feature has one)
--- a/src/components/adversaries/custom/editor.tsx
-<NumberField label="Attack modifier" value={draft.attack.modifier} …
+<NumberField label="Attack modifier" value={typeof draft.attack.modifier === "number" ? draft.attack.modifier : null} …
-<NumberField label="Countdown" nullable value={feature.countdown} …
+<NumberField label="Countdown" nullable value={typeof feature.countdown === "number" ? feature.countdown : undefined} …
--- a/apps/mobile/src/features/adversaries/editor.tsx
-… value={draft.attack.modifier} />
+… value={typeof draft.attack.modifier === "number" ? draft.attack.modifier : null} />
```

   The editor lines only keep the type check green; showing and editing dice / labels is HB16's (and the phone's) form
   work. Then `tests/unit/custom-adversaries.test.ts`'s "keeps what the custom row cannot store" case changes to expect
   `modifier: "+2d4"` and the loop countdown label.
2. **A new block is homebrew whenever the switch is on** (narrowest reading of "a copied adversary keeps its working
   features" with no editor change: HB16 adds the replace / beside choice). Without the switch nothing changes.
3. **Blocks made before homebrew** (no mode) stay custom blocks: no effect data (`update` refuses `effects`), no mode
   switch, archive or versions (INVALID). Turning one into a homebrew block (key, count) is left to HB16 if wanted.
4. **`remove`** still deletes (it refuses while the running encounter uses the block); "delete archives" for homebrew
   blocks is `archive`. The plan's counts keep the deleted row (CD10), which costs only a read.
5. **Effects are not tied to the feature list on the server**: an effect whose `feature` no longer names a feature of
   the block simply never matches (HB16's editor keeps them together, plan acceptance).
6. **`updateNumbers`** needs a running encounter (as the rest of the tracker) and does not touch `defeated`; a Minion
   group keeps its group size as its HP track.
7. **Callers outside HB5's owns** (`adversaryActions.ts`, `adversaryHits.ts`, `combatAreas.ts`, `combatActions.ts`)
   call `blockOf(ctx, instance)` without an overlay: it reads the campaign (one `campaigns` read per call) and
   `contentOf` (memoized). HB7 / HB8 pass the overlay they already hold. `adversaryHits.ts:328`
   (`adversaryFeatureSteps`), `combatActions.ts:2079` (`entrySteps`), `combatCards.ts:1223` (`formInstanceEffect`),
   `adversaryActions.ts` (`instanceStatsOf`, `formInstanceEffect`, `mapCreatures`, `gmControlOf`) and the
   `featurePrompts*` `Creatures` still use the SRD until they pass the overlay (default `NO_HOMEBREW`).
8. **The resistance of a replacing copy** is read from the overlay row's runtime `resistance` field
   (`homebrewResistance`); `HomebrewAdversaryRow` (src/lib/homebrew/types.ts, HB1's) does not type it.
9. **Bundle**: `custom.ts` now imports the adversary effect tables (for `fromSrd`). The web loads `custom.ts` and the
   editor on demand (RD4c), so the Adversaries route's initial JS should not change; not measured with
   `scripts/perf/bundle.mjs` here (HB16's acceptance measures that route).
