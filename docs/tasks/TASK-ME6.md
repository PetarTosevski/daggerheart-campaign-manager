# TASK-ME6: editor shell v2

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer ME6 (bead dcm-5rhs.8, epic dcm-5rhs). Builds on ME5 (drafts,
`docs/tasks/TASK-ME5.md`). ME8 (wall tools), ME9 (terrain tools), ME10 (area edits, resize) and ME11 (furnishing) build
on it.

## What the GM gets

- **The draft.** In Edit the board, the Edit tools card and the sprite pickers read the map's draft:
  `combatMaps.get`, `combatMapWalls.list` and `combatMapStyle.spriteSources` with `draft: true`. Before the first edit
  that is the published map. In Play the GM sees the published map, as players do.
- **The draft bar**, at the top of the Edit tools card. While the map has a draft it shows "Draft: players still see
  the published map" with two buttons:
  - **Publish** copies the draft over the published map.
  - **Discard** asks first: "Throw away every change since the draft began?", then Discard changes or Keep editing.

  Both wait for the edits still in flight, then end the undo history and clear the selection. Without a draft the card
  says "Players see this map as it is. Your first edit starts a draft."
- **Undo / Redo** buttons. Each button's title names the step it would take back or redo.
- **One selection** of objects and wall runs:
  - click selects one item;
  - Shift + click, or a touch long-press (500 ms), adds an item or takes it away;
  - dragging over empty map draws a box. It picks the objects whose centre is inside it and the runs that lie inside
    it whole. With Shift, or after a long-press, the box adds to the selection;
  - dragging a selected item moves the whole selection; dragging an unselected one moves that item alone;
  - Escape, or a click on empty map with Select, drops the selection.

  A new **Select** tool (V) does this. The Objects tool does it too, except that a click on empty map places the picked
  object. A selected run shows as a gold band in the edit overlay. The runs themselves are drawn by ME7.
- **Selection bar** (buttons, for touch screens): Copy, Paste, Duplicate, Delete N (when several items are selected) and
  Deselect. One selected object still opens its object card.
- **Keyboard** (Figma / Dungeondraft conventions), only in Edit and never while typing in a field:

  | keys | action |
  |---|---|
  | Ctrl / ⌘ + Z | undo |
  | Ctrl / ⌘ + Shift + Z, Ctrl / ⌘ + Y | redo |
  | Ctrl / ⌘ + C / X / V | copy, cut, paste |
  | Ctrl / ⌘ + D | duplicate |
  | Ctrl / ⌘ + A | select all |
  | Delete, Backspace | delete the selection |
  | Escape | drop the selection |
  | V / H / B / O | Select, Move view, Terrain, Objects |

  Paste centres the copies on the pointer while it is over the map. Otherwise, and for Duplicate, the copies land one
  square right and down. The copies are then selected.
- **Tablets.** Every tool takes mouse, pen and touch. Two fingers pan (the midpoint) and pinch-zoom (the spread) in
  every tool. A second finger cancels what the first one started: a stroke, a drag or a box is dropped and never sent.
  After a pinch, the finger left down does nothing until it lifts. With Move view one finger pans; mouse and pen
  presses go on to the map board, which pans as before. The right button pans in every tool, as before.

## Undo and redo (`src/components/combat-map/editor/history.ts`)

- Every edit is an intent: one call of an edit mutation.
- A step is one undoable action and holds intents. Each step's undo intents are computed from the layout and runs on
  screen just before it (`inverseOf`). One step is one of:
  - a stroke;
  - a placed object;
  - a move of the selection;
  - a delete of the selection;
  - a paste;
  - one object-card change;
  - Undo all painting.
- The history is client side. It keeps 100 steps per map and starts empty on another map. Publish and Discard end it.
- What each edit's undo sends:

  | edit | undo |
  |---|---|
  | paint stroke (terrain, texture, erase, sight blockers) | a paint per old value of the touched squares: the old texture (its terrain class comes with it), the old terrain, or erase |
  | Undo all painting / clear sight | every painted square painted back |
  | place, paste | remove |
  | move | move back |
  | delete object | `addObject` again, then move, size, turn, lit, sight and light as they were |
  | object card (sight, light, size, turn, lit) | the old value |
  | wall add / delete / kind, style, side / vertex move | the inverse. `add` takes every field, so a run comes back exactly |
  | wall split | remove both parts, then add the whole run back |

- **Ids.** The history names an object or run by the id it had when the step was recorded. A row the step itself
  creates is named by a `new:<n>` handle. `aliases` maps each name to the id that now holds it. This covers three cases:
  - Undoing a delete re-creates the row under a new id, and later steps still reach it.
  - Redoing a paste gets new ids, and the selection follows them.
  - The first edit of a map makes the draft, whose copies get new ids. The executor pairs the published ids it held
    with the draft's, in copy order and kind for kind (`pairDraftIds`), so the selection and the history keep pointing
    at the same items. If the lists do not line up (another edit raced it), nothing is guessed. The server still
    resolves a published id to its copy (ME5), so only the optimistic preview of that one step is lost.
- **Steps that cannot be undone.** Deleting an object the edit mutations cannot re-create clears the history and says
  so. These are:
  - a kind the GM cannot place by hand, such as a ship hull, mast or brazier;
  - a generated shape with `len`, `span`, `points` or a Classic `variant`.
- **Refused steps.** A step the server refuses is dropped from the history, and its error shows in the card.
- **Order.** Undo and redo run one at a time, after every edit in flight has settled. So undoing a placement waits for
  the placed object's id.

## Gestures (`src/components/combat-map/editor/selection.ts`)

`reduceGesture(state, input, tool)` is a pure state machine. Its inputs are `down`, `move`, `up`, `cancel` and the
long-press `tick`, in client pixels. It answers with effects and `handled`:

- effects: stroke, click, drag, box, longpress, pan, zoom;
- `handled: false` leaves the event to the map board.

`editor-layer.tsx` turns the effects into squares and edits:

- pan scrolls the viewport;
- zoom is sent as Ctrl + wheel notches (×1.12) at the pinch centre, which `useMapZoom` already zooms on.

A press becomes a drag once it moves more than the pointer's slop: 3 px for mouse, 4 px for pen, 8 px for touch.

## Files

| file | what |
|---|---|
| `editor/history.ts` (new) | intents, inverses, the history store and runner, `pairDraftIds` |
| `editor/selection.ts` (new) | the selection model, box and wall hit test, the gesture reducer |
| `editor/draft-bar.tsx` (new) | the draft bar |
| `editor/editor-state.tsx` | Select tool, selection, clipboard, the shared history (`useEditHistory`, `useRegisterExecutor`). It stays light, because the page imports it statically (NB3) |
| `editor/use-edit-mutations.ts` | draft-key reads and optimistic updates (layout and wall list), wall mutations, the executor, draft id pairing, the step-building API |
| `editor/editor-layer.tsx` | gestures, selection overlay, box, shortcuts, pinch |
| `editor/edit-tools-panel.tsx` | draft bar, Undo / Redo, Select tool, selection bar; the object card edits through the history |
| `editor/index.tsx`, `editor/editor.css` | comments; styles for the draft bar and selection bar, the layer takes touch in Move view |

### Outside ME6's `owns`

| file | why |
|---|---|
| `src/components/combat-map/map-view/map-board.tsx` | The board decides which layout the GM sees. In Edit it reads `combatMaps.get` with `draft: true`, otherwise edits never showed. `setGrid`'s optimistic update now writes every cached `get` of the map (published and draft), because the grid bar is Edit-only and Edit shows the draft. Two small hunks; `map-canvas.tsx` untouched |
| `src/components/combat-map/editor/use-sprite-editing.ts` | One line: `spriteSources` with `draft: true`, the third draft read the brief names |

## Tests

- `tests/unit/editor-history.test.ts`: a fake server with the mutations' rules (snapping, defaults, textures writing
  their terrain class, new ids on insert). Undo after each of the following restores the exact previous state, and
  redo reapplies it:
  - paint: terrain over plain, painted and textured squares; a texture stroke; erase; sight blockers;
  - Undo all painting;
  - place;
  - move;
  - delete (size, turn, sight, light and lit switch come back);
  - paste of objects and a wall run (one step);
  - each wall edit: delete, kind change, vertex move and split.

  It also covers:
  - an earlier step reaching a deleted-and-restored object;
  - the 100-step cap;
  - redo dropped by a new edit;
  - the irreversible delete;
  - a refused step being dropped;
  - undo waiting for the edit in flight;
  - a new map's empty history;
  - `pairDraftIds` and `resolveId`.
- `tests/unit/editor-selection.test.ts` covers the selection model: click, Shift, drag set, box (objects by centre,
  runs whole, hull skipped), select all, aliases, the wall hit test. It runs the gesture reducer with mouse, pen and
  touch for every tool:
  - stroke;
  - tap and Shift + tap;
  - slop;
  - drag;
  - box;
  - place.

  Touch alone:
  - a second finger cancels a stroke, drag or box, then pans and zooms;
  - the rest after a pinch;
  - a two-finger tap;
  - long-press;
  - long-press then box;
  - one-finger pan with Move view.

  Left to the board: Move view with mouse and pen, the right and middle buttons, pointer cancel.

## Follow-ups

- **`combatMapWalls.join` (or `setPoints`).** No mutation joins two runs, so undoing a split removes both parts and
  adds the whole run back under a new id. The history follows it, but the run loses its `copyOf`. Publish then deletes
  the published run and inserts a new one, so a door's id changes for players. A `setPoints` on the first part plus
  `remove` of the second would keep the id.
- **`combatMapEdit.restoreObject`.** `addObject` only takes a placeable kind or a sprite at half squares. So:
  - undoing the delete of a generated object (hull, mast, brazier, shapes with `len` / `span` / `points`, Classic
    variants) is impossible, and that delete clears the history;
  - a restored object off the quarter-square grid lands on it;
  - a door object comes back closed.

  A GM mutation that inserts an object from its full fields would make every delete undoable.
- **`combatVision.setObjectLight` is not draft-aware.** It patches whatever row the id names. Before the draft exists,
  a light change writes the published object directly and creates no draft. After that, the editor holds draft ids, so
  it writes the draft. It should use `editObject` like the other object edits (ME5's list).
- **ME7 (`map-canvas.tsx`).** In Edit the walls the canvas draws should come from
  `combatMapWalls.list({ mapId, draft: true })`. The editor's optimistic wall updates write that key, and
  `use-edit-mutations.ts` exports `draftKey(campaignId, mapId)` for it.
- **ME8.**
  - Wall tools record their edits through `useEditMutations` (or `useEditHistory().perform` with `stepOf`), so each
    stroke is one step.
  - `selection.ts` already has `wallAt` and box selection of runs, and the overlay draws selected runs.
  - Opening a door from the editor should use the published id (ME5 follow-up).
- **ME13.** `tests/e2e/combat-map-edit.spec.ts` lists the tool buttons exactly, so it now needs "⬚ Select" after
  "✋ Move view". Its checks of the GM's Play view (and of what players see) need a Publish first: edits go to the
  draft. Its server reads use `combatMaps.get` without `draft`, so they read the published map; they need
  `draft: true` or a Publish first. The check that the layer has `pointer-events: none` with Move view no longer
  holds: the layer takes touch now, and mouse presses still reach the board. Run on this branch (worktree ports), the
  spec passes every UI step (paint, place tree and crate, select, sight) and fails exactly at those three assertions.
- **History across tabs.** If another tab publishes or discards, or a generated map replaces the draft, this tab's
  history still names the old draft's rows. Undo then fails with a code, and the step is dropped. The history could
  watch `combatMapDraft.status.draftId` and end itself when it changes.
- **Generate on a map with an open draft** is bead dcm-5rhs.7 (not ME6).
