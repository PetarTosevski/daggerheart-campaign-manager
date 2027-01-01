# TASK-ZH1-ZOOM-HELPERS: the GLASS specs share their touch-screen helpers

Plan `.omc/plans/answers-0101.yaml`, tracer ZH1. Bead dcm-jkxa.1 (follows `TASK-ZT2-GLASS-TOUCH.md`).
Status: Review.

## What changed

`tests/e2e/zoom.ts` has five new exports; the existing ones are unchanged:

- `TOUCH_MAX_WIDTH` (1180): the widest viewport that counts as a touch screen. It was a bare number in two places of
  every spec.
- `isTouch(page)`, `setScreen(page, viewport)`, `touchFloor(page)` and `capture(target, options)`, moved from the specs.
  What each does is in its comment there and in `TASK-ZT2-GLASS-TOUCH.md`.

`tests/e2e/visual/GLASS-G2`, `G3`, `G4`, `G5`, `G6`, `G7`, `G9`, `G10` and `G13` import them and have no copy of their
own.

`GLASS-G4.spec.ts` no longer leaves `#doom-1a1`, `#doom-1a2` and `#doom-1a3` out of its axe scans (`CARDS_AXE` is
gone): DT1 (`TASK-DT1-DOOM-CHECKBOXES.md`) fixed their spacing. Both scans cover every tracker card.

## Differences between the nine copies

None. The block from `isTouch` to `touchFloor`, comments included, was byte for byte the same in all nine files, so the
move changes no behaviour.

## For docs/testing.md

To add to "Accessibility and tablet specs" (the file is not this tracer's):

> A spec that checks several sizes in one page sets each with `setScreen(page, viewport)` from `tests/e2e/zoom.ts`:
> widths up to 1180 px (`TOUCH_MAX_WIDTH`) become touch screens at zoom 1, wider ones stay mouse screens at 0.8, and
> `touchFloor(page)` gives the 44 px floor in screen pixels for the current size. Take its screenshots with
> `capture(target, options)`, not `screenshot()`: Chromium drops touch emulation before it paints a `fullPage` shot or
> an element taller than the window, so a plain shot shows the mouse layout.

## Run

2027-01-02, worktree servers on 3129 / 3370, `E2E_VISUAL=1`, `E2E_REUSE_SERVERS=1`, each spec alone with `--no-deps`,
each passing on its first run: G2 2 passed, G3 1, G4 6, G5 1, G6 3, G7 1, G9 1, G10 1, G13 1 (17 tests). G4's Horizon
test passes its axe scans with "Occurred" hovered and with it focused, nothing left out. Two specs that use only
`emulateTouch` from `zoom.ts`: `hud-tablet` 5 passed, `notes-shell` 4. `pnpm lint:web` and `pnpm typecheck:web` pass.
