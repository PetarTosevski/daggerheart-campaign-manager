# TASK-RB8: adversary hits cleanup (dcm-ou8h)

Status: Review. Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB8. Branch `ready-batch/RB8` from `master`.
Follow-up to dcm-12kx (see `docs/tasks/TASK-NB1.md`, "Not done"). No behaviour change.

## Shared adversary sheet-effect lookup

- `convex/lib/adversaryFeatures.ts` now exports `ADVERSARY_SHEET_EFFECT` (`/^card:([^/:]+)\/(.+):\d+$/`) and
  `adversaryFeatureSteps(adversaryId, feature)`, the adversary branch of `entrySteps` (the steps of that feature's uses).
  `entrySteps` calls it.
- `convex/lib/adversaryHits.ts` drops its own copy of the regex and of the steps lookup. `pcMods` imports both from
  `./adversaryFeatures`. It already imported `blockOf` from there, so this adds no import cycle. The unused
  `adversaryEffects` import is gone.

## Reminders

The stale reason ("over the 40-character cap and can't be saved", dcm-s7hd) is gone from both comments. Such ids save
now (dcm-s7hd; `tests/unit/adversary-effects/sheet-effect-ids.test.ts`).

- **Reality Quake** (`src/lib/srd/adversary-effects/t4-core.ts`): the comment says that an incoming hit on a PC reads
  Unstuck's x2 from the sheet (dcm-12kx). The reminder covers the rest: Hope spent and Armor Slots, HP or Stress marked
  outside a hit (dcm-q40t). The reminder text now names that scope ("outside an incoming hit (a hit's marks are doubled
  for you)"), so the GM doesn't double a hit twice. It still ends with "(an Armor Slot needs two free slots)", which
  `tests/unit/adversary-effects/t4-core.test.ts` matches.
- **Burrowing Leechpoles** (`src/lib/srd/adversary-effects/t4-hf.ts`): the comment says what the entry still doesn't
  do: roll 2d4 and place that many `leechpole` tokens on the target. Until it does, a hit counts no tokens. The reminder
  text is unchanged, because the GM still rolls the 2d4 and applies the +1 per leechpole.

## Checks

- vitest (`--maxWorkers=2`), 21 files, all pass with no test changes: the convex tests lane3-s4-adversary-data,
  lane4-e2-hits, adversary-sheet-effect-mods, lane-e2-round2, lane3-e2-hits, lane-e2-hits, adversary-condition-ends,
  lane-e2-window, lane4-s4-adversary-data, lane3-s3-adversary-data, lane4-e7-round4, lane3-e7-round3,
  adversary-attack-defences and adversary-actions; the unit tests adversary-effects/sheet-effect-ids, lane3-e2-window,
  adversary-effects-run-aa2b, adversary-effects/t4-core, adversary-effects/t4-hf, adversary-effects-types and
  adversary-effects/lane-e7-server.
- `pnpm lint`, `pnpm typecheck`.

## Open (outside owns)

- `convex/lib/cardRunner.ts` (`entryStepsOf`, about line 555) and `convex/lib/combatActions.ts` (`entryStepsOf`, about
  line 2018) have their own copies of `entrySteps` and of the adversary sheet-effect regex. They could reuse
  `adversaryFeatureSteps` / `ADVERSARY_SHEET_EFFECT` too.
- Burrowing Leechpoles could now get a real tokens step (2d4 `creatureTokens` on the target). A step that targets a PC
  writes to the sheet (E7.4, dcm-wiwi). Adding it changes behaviour, so this tracer leaves it out.
