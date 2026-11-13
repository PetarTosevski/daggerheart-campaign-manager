# TASK-ME8: wall tools (website editor)

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer ME8 (bead dcm-5rhs.12, epic dcm-5rhs). Builds on ME4 (server,
`TASK-ME4.md`), ME5 (drafts), ME6 (editor shell, history, selection, `TASK-ME6.md`) and ME7 (wall painter,
`TASK-ME7.md`). ME11 (furnishing) and ME13 (e2e) build on it.

## What the GM gets

A **🧱 Walls** tool (shortcut W) in the Edit tools card, on painted and uploaded image maps alike. It has four modes:

| mode | mouse / pen | touch |
|---|---|---|
| **Draw** | click each corner; double-click, Enter or **Done** finishes; click the first corner again to close a room; drag for one straight wall; Backspace or Ctrl / ⌘ + Z takes the last corner back; Esc cancels | tap each corner (a held finger counts too); double-tap or **Done**; tap the first corner to close; drag for one straight wall; **Undo corner**, **Cancel** |
| **Add door** / **Add window** | click a wall: a one-square opening centred there | tap a wall |
| **Edit points** | click a run to select it and mark a split point (red dot); drag a white handle of a selected run to move that corner; drag the run to move it (as Select); Shift + click adds to the selection | the same with taps; long-press adds to the selection; two fingers pan and zoom |

- **Kind, style, side.** In Draw the card picks what the next run is: Wall, Door, Window, Secret door, Low wall,
  One-way; Default, Stone, Wood, Cave, Hedge; and for one-way walls the side sight passes from (Left / Right as drawn,
  shown by ME7's amber chevrons).
- **Snap** (on by default) puts corners on square corners and edge midpoints, never a square's centre. Holding Shift
  flips it for that click. Snap also places an opening a whole number of squares along its segment (a door in a wall
  along the grid fills one square edge) and snaps dragged corners and split points.
- **Preview.** While drawing, the run so far is drawn in its kind and style (ME7's painter, faded) with a dashed
  rubber band to the pointer and a dot where the next corner would land. In Add door / window the opening under the
  pointer is highlighted, and an opening that is still being sent is drawn as it will look.
- **The selected walls' card** (any tool, when only walls are selected): kind, style and one-way side for every
  selected run; for one run also **Split here** (at the marked point), **Open / Close** for a door or a revealed
  secret door, **Reveal / Hide** for a secret door, **Done** and **Delete**.
- **Undo.** Each of these is one step of ME6's history: a drawn run, an opening, a corner move, a split, a kind /
  style / side change, a delete. Opening and closing doors and revealing secret doors are live play (ME5), take effect
  for players at once and are not undo steps.

## How the edits are sent (`wall-model.ts`)

| edit | intents (redo) | undo |
|---|---|---|
| draw a run | `addWall` (the picked kind, style, side) | `removeWall` |
| add a door / window | `splitWall` before the opening (at its start, or at an inner corner), `splitWall` after it, `updateWall` kind of the middle part. The part before keeps the run's id. A run that is the opening already is only an `updateWall` | remove every part, then `addWall` the run back whole (named as before through the history's aliases); for a kind-only change, the old kind and one-way side |
| move a corner | `moveVertex` | `moveVertex` back |
| split | `splitWall` (`at` on a segment, or an inner point) | ME6's: remove both parts, add the run back |
| kind / style / side | `updateWall` per selected run that changes | ME6's inverse |
| delete | ME6's `removeSelection` | `addWall` with every field |

The gesture handling is pure and unit-tested: the layer runs ME6's gesture machine with the Select family for Walls and
gives every effect to `reduceWallEffect` first (`wallPress` decides what a press hits). What the tool does not take
(box select, dragging a run, long-press in Edit points) falls through to the Select behaviour.

## Files

| file | what |
|---|---|
| `editor/wall-model.ts` (new) | snapping, the run being drawn, double tap, openings, split markers, vertex and kind steps, `reduceWallEffect` |
| `editor/wall-tools.tsx` (new) | `useWallEdits` (steps through the shared history; `toggleDoor` and `setRevealed` with optimistic updates on every cached wall list), `useWallTool` (the layer's press / effect / hover / key / overlay), `WallToolOptions`, `WallPanel` |
| `tests/unit/wall-model.test.ts` (new) | see Tests |

### Outside ME8's `owns` (small, additive)

| file | change |
|---|---|
| `editor/editor-state.tsx` | `"wall"` added to `EditTool`; `wall: WallToolState` and `setWall` in the editor state (shared by the card and the layer) |
| `editor/edit-tools-panel.tsx` | the 🧱 Walls entry in `TOOLS`; renders `WallToolOptions` with the tool and `WallPanel` when only walls are selected |
| `editor/editor-layer.tsx` | `useWallTool`; Walls uses the Select gesture family; effects, the press hit, hover, keys go to the wall tool first; `Overlay.extra` draws the tool's overlay; W shortcut |

`use-edit-mutations.ts`, `history.ts`, `selection.ts` and `index.tsx` are unchanged.

## Tests

`tests/unit/wall-model.test.ts` (29 tests), with a fake `combatMapWalls` server (clamping, kind fields, both split
forms, new ids) behind ME6's real history runner:

- snapping (corners, edge midpoints, never a centre, on the map; Shift flips; freeform kept to 1/1000);
- corners: repeats ignored, closing on the first corner, the 64-point cap, the run's kind / style / side, one corner is
  no run, another map's corners ignored, double tap timing and distance (wider for a finger), Undo corner and Cancel;
- for mouse, pen and touch through the gesture machine: tap corners then double-tap gives one run and one undo step
  (undo and redo); a drag draws one segment, Shift draws freely; an opening tapped into a wall gives wall / door /
  wall with the first part keeping its id, and one undo restores the run exactly (also after redo); tap selects a run
  and dragging its handle moves the corner, undone in one step;
- touch: a held finger places a corner, tapping the first corner closes the room, a second finger places nothing;
- openings at an inner corner, at the start and end of a run, a one-square one-way run (kind change undone with its
  side), freeform centring, a door in a door, a tap away from walls;
- a handle is only grabbed on a selected run (otherwise the drag goes to Select); split markers (inner corner, on a
  segment, snapped, freeform, none at an end) and a split undone in one step; kind and style of two runs in one step;
  delete undone with every field.

Checks: `pnpm lint` (no new warnings), `pnpm typecheck:web`, vitest (`--maxWorkers=2`) on `wall-model.test.ts`,
`editor-history.test.ts`, `editor-selection.test.ts`, `walls-painter.test.ts`. No e2e (ME13 owns them).

## Follow-ups

- **Server: `toggleDoor` on a draft run** patches only that row. `setRevealed` mirrors into the published run, but
  `toggleWallDoor` does not, and Publish keeps the published run's `open`. So once the map has a draft, Open / Close in
  the editor changes only the draft copy (the editor shows it, players do not, Publish drops it). Before the draft
  exists the editor holds published ids and the switch is live. Fix: mirror `toggleWallDoor` through `copyOf` as
  `setRevealed` does.
- **Server: one opening is up to three mutations** (two splits and a kind change). They run in order through the
  history, but not atomically: a `COMBAT_WALL_LIMIT` on the second split leaves the run split once (the step is
  dropped with its error). A `combatMapWalls.insertOpening({ wallId, index, from, to, kind })` would make it one intent
  and one round trip; the client shows a local preview of the opening until the step settles meanwhile.
- **Server: `join` / `setPoints`** (ME6's follow-up): undoing an opening or a split puts the run back under a new id,
  so it loses `copyOf` and Publish replaces the published run instead of rewriting it.
- **First edit's optimistic run (ME6 / ME7).** Before a map has a draft, the map canvas reads the published wall list
  (`layout.draft` is false), while `addWall`'s optimistic update writes the draft key. The first run drawn on a map
  without a draft therefore appears after the round trip; later ones appear at once.
- **ME13.** `combat-map-edit.spec.ts` lists the tool buttons exactly: it now needs "🧱 Walls" after "🌲 Objects" on
  painted maps (after "⬚ Select" on image maps, where the painter tools are hidden). Test ids: `combat-wall-tools`,
  `combat-wall-panel`.
