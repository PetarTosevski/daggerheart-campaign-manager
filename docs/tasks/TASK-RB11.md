# TASK-RB11: either-cost picks go to the cost they were asked for

Status: Review. Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB11, bead dcm-bxp.134.10 (found by dcm-bxp.134.9,
`docs/tasks/TASK-FP5.md`). Latent: no printed adversary has an `either` cost inside a step yet.

## The bug

`featureAsk` (convex/lib/adversaryFeatures.ts) asks the GM one pick per `either` cost: the use's upfront costs', then each
`pay` / `optional` step's in walk order. The client sends the picks back as `eitherCosts`, one index per asked cost.

- Book: the adversary runner (src/lib/domain/adversary-effects/run.ts) handed the whole list to the card runner, which
  takes the next pick each time it resolves an `either` (`pickEither` in card-effects/run.ts). So a step that did not run
  (an untaken optional, an option not chosen, a gated step) left its pick to the next cost, and a per-chooser (`by`)
  optional took one pick per chooser, shifting every later pick.
- `plan.fearSpent` summed every paid Fear cost, an ally chooser's too; the ally's Fear is never taken from the GM
  (`gmFearDelta` was right).

## The fix

- `askedEitherCosts(use)` (run.ts, exported) is the one list of asked `either` costs, each with its step (`null` for
  upfront). `featureAsk` builds `ask.eitherCosts` from it, so the ask and the runner enumerate the same way. The walk is
  the old one: a step before its nested lists; optional / follow-up steps, choice options, check `then` then `otherwise`,
  save `onFail` then `onSuccess`; check table rows are not asked.
- `run` resolves each `pay` / `optional` step's `either` costs to the picks at that step's own positions in the list
  (keyed by the step object), before the card runner sees the step; in Book and F5 Manual alike, so they agree. The card
  runner gets only the upfront picks (`eitherCosts.slice(0, upfront count)`).
- Every chooser of a `by` optional pays the one pick asked for that cost.
- An `either` the GM was not asked about (nested in a picked option, or in a check table row) takes its first option.
  Before, a nested one took the next pick in the list.
- `plan.fearSpent` counts only the adversary's own payments (`payerId` unset or the adversary).
- No change to the answer payload: `eitherCosts` stays one index per asked cost, in ask order.
  src/components/adversaries/tracker/actions/ask.ts is unchanged.

Outcomes for features with no `either` in a step, or with only one that always runs, are unchanged. Existing Book and
Manual tests pass as they were; the only edit there is the Muster case, which now also asserts `fearSpent` 1.

## Tests

- tests/unit/adversary-effects-either-order.test.ts (new): ask order (upfront, optional, pay); an untaken optional and an
  unchosen option with an `either` before a pay step's `either` (Book and Manual); upfront picks; a `by` optional with an
  `either` taken by the Rat and an ally, then a pay step (Book and Manual); `fearSpent` with an ally chooser. Four of these
  failed on master (the wrong pick, or `fearSpent` 2 against `gmFearDelta` -1).
- tests/unit/adversary-effects-step-fear.test.ts: the Muster case asserts `fearSpent` 1.
- These suites pass: tests/unit/adversary-effects, fear-features-manual-triggered, adversary-actions, rules-wf,
  path-move-reactions and adversary-area-features.
