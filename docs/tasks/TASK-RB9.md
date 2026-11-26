# TASK-RB9: Map editor walls (double tap, opening tools, corner handles)

Status: Review. Plan: `.omc/plans/ready-batch-1126.yaml`, tracer RB9. Bead: dcm-5rhs.24. User answers B1, B6 and B7
(`.omc/plans/overnight-questions.md`, "Answers 2026-11-14").

## Problem

The Walls tool's defaults from dcm-5rhs.12 that the user changed:

- B1: a double tap finished a run within 400 ms. Answer: 300 ms (12 px, 24 px for touch, kept).
- B6: only Add door and Add window cut an opening into a run; a secret door, low wall or one-way segment needed a run
  of its own or a kind change. Answer: an opening tool for every kind: door, window, secret door, low wall, one-way.
- B7: corner handles showed (and could be grabbed) only on selected runs. Answer: on every run while the Walls tool
  is active.

## What changed

- `src/components/combat-map/editor/wall-model.ts`
  - `DOUBLE_TAP_MS` is 300.
  - `OpeningKind` (every `WallKind` but `wall`) and `OPENING_KINDS`; `WallMode` is `draw`, an opening kind or `edit`
    (`isOpeningMode`). `openingStep` / `openingPreview` take any opening kind; the undo label is `Add <kind>` ("Add
    door", "Add window", "Add secret door", "Add low wall", "Add one-way"). `reduceWallEffect` answers taps in every
    opening mode the way it did for door / window.
  - `cornerHandles(walls)`: every point of every run (not a run still being saved, which cannot be edited yet).
  - `wallPress` in Edit points grabs a handle of any run: a selected run's handle first (as before), else the
    nearest handle within the pick tolerance of any other run. A drag away from a handle is still left to Select
    (it moves the run).
- `src/components/combat-map/editor/wall-tools.tsx`: the Wall tool group lists Draw, Add door, Add window, Add secret
  door, Add low wall, Add one-way, Edit points, each with its help line; the opening preview has a colour per kind;
  the overlay draws the corner handles of every run in every mode of the Walls tool (the drag ghost and the split
  marker stay Edit points only).
- `src/components/combat-map/editor/editor-layer.tsx`: the choice of tool overlay is the exported pure
  `toolOverlay(tool, draws)`; only the Walls tool draws the wall overlay, so the handles show only while Walls is the
  tool. Behaviour unchanged.
- `editor.css`: no change needed (the mode group already wraps).

Server: `convex/combatMapWalls.ts` `insertOpening` already takes `kind: wallKindValidator` (every kind) and gives the
opening `kindFields(kind, {})` (closed, hidden, left side) and the run's style, so no server change was needed.

## Tests

- `tests/unit/wall-model.test.ts`: `DOUBLE_TAP_MS` is 300; `isDoubleTap` at 300 / 301 / 350 ms; through the gesture
  machine, a second tap 290 ms later finishes the run and 350 ms later does not (mouse, pen, touch). Every opening
  kind cut into a run (each pointer): one `insertOpening`, the run's style, the part before keeps the id, one undo
  restores it; the preview span; no opening in a run of that kind; the step labels. Handles: `cornerHandles` lists
  every point of every run and skips optimistic runs; a handle of an unselected run is grabbed and moved in one
  step (each pointer) while a drag off a handle is still Select's; a selected run's handle wins at a shared corner,
  else the nearest; no grab outside Edit points.
- `tests/unit/map-editor-wall-handles.test.tsx`: `useWallTool`'s overlay, drawn to a recording context, fills a
  handle at every corner of every run with nothing selected in every mode (Draw, each opening tool, Edit points) and
  with another run selected; `toolOverlay` returns the wall overlay only for the Walls tool.

## Open

- A one-way opening is cut with the server's default open side (left). The Draw tool's side picker is not shown for
  the opening tools; the GM selects the new segment to flip its side. Not specified in B6.
- The e2e spec `tests/e2e/map-editor-walls.spec.ts` (outside owns) still covers Add door only; the new tools have
  unit coverage.
