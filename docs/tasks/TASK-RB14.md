# TASK-RB14: entryStepsOf reuse (dcm-egcv)

Status: Review. Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB14. Branch `ready-batch/RB14` from `master`.
Follow-up to RB8 (`docs/tasks/TASK-RB8.md`, "Open"). Pure refactor, no behaviour change.

## Changes

- `convex/lib/adversaryFeatures.ts` exports `entrySteps` (the steps of the entry a lasting effect came from: an
  adversary feature via `adversaryFeatureSteps`, or a card / PC feature via `srdUses`, upgrades included).
- `convex/lib/combatActions.ts`: its `entryStepsOf` was a line-for-line copy of `entrySteps`. It is gone, and
  `instanceAttackedRiders` calls `entrySteps` from `./adversaryFeatures` (already imported from there, so no new import
  edge). The `adversaryEffects` import is unused now and dropped.
- `convex/lib/cardRunner.ts` drops its own `ADVERSARY_SHEET_EFFECT` regex and its adversary steps lookup and imports
  `ADVERSARY_SHEET_EFFECT` / `adversaryFeatureSteps` from `./adversaryFeatures`. Its `entryStepsOf` stays, because its
  card / PC feature branch differs: `cardEffect ?? featureEffect` uses only, no upgrades and no `srdUses`. Merging the
  two would change `sheetModsOn` / `instanceModsOn`, so this tracer leaves it; a comment notes the difference.

## Import cycle

`cardRunner.ts` now imports `adversaryFeatures.ts` directly. Both were already in one cycle by value imports
(`cardRunner -> rolls -> adversaryFeatures` and `adversaryFeatures -> cardRows -> cardRunner`), so the new edge adds no
cycle. The imported regex and function are used only inside function bodies, never at module evaluation.

## Checks

- vitest (`--maxWorkers=2`), 21 files, 253 tests, all pass with no test changes: convex adversary-sheet-effect-mods,
  lane-e2-ends, lane-e2-hits, lane-e2-round2, lane-e2-window, lane-e7-round2, lane3-e2-hits, lane3-e7-round3,
  lane4-e2-hits, lane4-e7-round4, lane3-e1b-pure, lane4-e1b-pure, lane4-s1-card-switches, lane3-e1b-attack,
  lane4-e1b-attack, combat-riders, adversary-actions, adversary-attack-defences; unit adversary-effects-run-aa2b,
  lane3-e2-window, adversary-effects/lane-e7-server.
- `pnpm lint`, `pnpm typecheck`.

## Open

- Whether `cardRunner.ts` `entryStepsOf` should also read upgrades / `srdUses` (as `entrySteps` does) is a behaviour
  question, not part of this refactor.
