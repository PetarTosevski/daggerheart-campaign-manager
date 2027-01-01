# TASK-ZT1: Feature specs check phone and tablet sizes as touch screens

Status: Review. Plan: `.omc/plans/zoom-touch-specs.yaml`, tracer ZT1 (wave 1). Bead: dcm-jkxa.
User request 2027-01-01: move the specs that still check phone or tablet sizes in a desktop window to touch emulation.

## Why

A mouse screen has root zoom 0.8 and breakpoints scaled by 0.8; a touch screen has zoom 1 and the breakpoints as
written. A spec that only set a 390 px viewport tested a narrow desktop window, which no phone user sees.

## What changed

Specs only; no app code. Each part below calls `emulateTouch(page)` (`tests/e2e/zoom.ts`) before the phone or tablet
`setViewportSize`, and its touch-target checks compare with 44 instead of `TOUCH_FLOOR_ON_SCREEN`.

| Spec (`tests/e2e/`) | Part that is now a touch screen |
| --- | --- |
| `countdown-rolls` | The Tick countdowns dialog at 390; touch is off again before the return to 1440. |
| `countdowns-chase` | The double-zero card at 390 (screenshot and no sideways scroll; it has no 44 px check there); touch is off again before the return to 1440. |
| `encounter-actions`, `encounter-builder`, `encounter-tracker` | The 390 px test. |
| `hud-spotlight` | An added 1024x768 touch round in the GM's-turn notices test, player and GM; its 1440, 1280 and 1024 mouse rounds stay (below). The other phone and tablet parts were touch already. |
| `notes-entries`, `notes-mentions`, `notes-pages`, `notes-shell`, `notes-threads` | The 390 px test. |
| `sessions-live` | The phone part at the end. |
| `sprite-edit`, `sprite-style` | The 390 px test. |

No other pixel assertion needed a change. The notices' limits in `hud-spotlight` (at most 40 px under the banners, at
most 80 px high) hold unchanged at zoom 1.

## One deliberate exception: 1024 as a mouse window

The notices test in `hud-spotlight` covers 1440 mouse, 1280 mouse, 1024 mouse and 1024 touch for the player, and 1440
mouse, 1024 mouse and 1024 touch for the GM. The 1024 mouse round stays from `docs/tasks/TASK-RB3-ZOOM-SPECS.md`: the
test is about laptop widths (dcm-ft1k), and a narrow laptop window is a real case. The touch round is added for tablets
(dcm-jkxa). The plan's acceptance line "no owned spec sets a viewport of width 1180 or less without touch" has this one
exception (orchestrator decision, 2027-01-01).

## Checks that keep `TOUCH_FLOOR_ON_SCREEN`

These run in the desktop-size window (Playwright's Desktop Chrome, 1280x720, or 1440x900), a mouse screen at zoom 0.8:

- `countdowns-modes`: the Armed button. The spec sets no viewport; file unchanged.
- `domain-deck`: the Take button. The spec sets no viewport; file unchanged.
- `countdowns-chase`: the Armed and Caught! buttons, before the phone part.
- `hud-spotlight`: the spotlight disc in the 1440 round.

## Findings: controls under 44 px on a touch screen

None. Every control these specs check is at least 44 px high at zoom 1. Controls they do not check were not measured.

## Verification

- A temporary probe (removed) read the page at the touch checks of the newly converted parts: root zoom 1,
  `(pointer: coarse)` true and the phone or tablet width each time; zoom 0.8 and a fine pointer in the 1440 and 1280
  rounds of the notices test. It ran before the 1024 mouse round was restored.
- Results of the owned specs, lint, typecheck and `tracer:guard`: see the tracer report.
