# TASK-RB3-ZOOM-SPECS: the last phone and tablet specs run as touch screens

Plan `.omc/plans/ready-batch-1228.yaml`, tracer RB3. Bead dcm-jkxa (root zoom 0.8, dcm-1i3z).
Status: Review.

## Rule

User decisions 2026-11-12: breakpoints follow an 80% browser zoom on mouse screens; touch screens keep zoom 1 and
the breakpoints as written. A spec that opens a phone or tablet size without touch runs a narrow desktop window at
0.8, which is not what a phone shows.

## What changed

- `tests/e2e/a11y-combat-hand.spec.ts`, first test: the tablet (1024 x 768) and phone (390 x 844) parts run under
  `emulateTouch` (the 1440 part stays a mouse screen).
- `tests/e2e/hud-spotlight.spec.ts`, "an adversary's portrait and full name ...": the phone part runs under
  `emulateTouch`.
- `tests/e2e/hud-queue.spec.ts`: nothing to change. Its only tablet part (the Areas test) already runs as touch;
  the first test is 1440 only.
- `hud-spotlight`'s dock test keeps 1440, 1280 and 1024 as mouse screens: it is about laptop widths (dcm-ft1k).

## Still open on dcm-jkxa

- About 18 specs check a touch floor in a desktop window with `TOUCH_FLOOR_ON_SCREEN` (44 x 0.8). They pass and
  measure a mouse screen on purpose or by default; moving each to touch needs a look at what it means to test.
- Question 8 of "Ready batch 2026-11-26" in `.omc/plans/overnight-questions.md` is unanswered: small buttons are
  34 px on mouse screens 881 to 1100 px wide; GLASS-G6 fails on it.

## Run

2026-12-28, worktree servers on ports 3184 / 3480: `hud-spotlight.spec.ts` and `a11y-combat-hand.spec.ts`,
7 passed (6 specs and the read-only project's one).
