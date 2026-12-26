# TASK-SW9: the browser tests that still failed

Status: Review. Plan: `.omc/plans/solid-website.yaml`, tracer SW9.

| Test | Cause | Evidence and result |
|---|---|---|
| `level-up.spec.ts:78`, `lane4-vitality-level-up.spec.ts:53` | **App bug**, since 40b5d28bd2 (RD4, 2026-12-11) | Below. Fixed in `level-up-draft.tsx`. Specs unchanged. |
| `signup.spec.ts:74`, `:123` | Fixed by 3e57f451 | The whole file passes three times in a row. |
| `session-features-sheet.spec.ts:89` | Slowness | Passes unchanged on the throttled laptop (20.5 s of its 30 s) and on GitHub Actions. |
| `sprite-generate.spec.ts:32` | Slowness | It ran out of its 30 s (31.0 s; the 390 px twin took 29.6 s). Passes unchanged here (22.9 s) and on GitHub Actions. |
| `sprite-packs-flow.spec.ts:90` | Slowness | Passes unchanged at both sizes here and on GitHub Actions. |
| `combat-map-hidpi.spec.ts:215` | Slowness | On the laptop, throttled to roughly an eighth of its speed, one worker paint took 37 s; the test allows 30 s. Passes on GitHub Actions. |

## The level-up focus bug

Since RD4, sheet pages two and three load when their tab first opens. The guided level-up moved the focus once, right
after changing the page, when the new page was still "Loading page…". The heading did not exist yet, so the focus went
to the page tab and stayed there: a screen reader or keyboard user was not taken to the next step, and the step was not
scrolled into view.

`focusTarget` now waits for the step's section when it is not there yet (a MutationObserver, stopped when the section
arrives, when another step is opened, or when the sheet closes). The heading then takes the focus, unless the player has
moved the focus meanwhile.
