# TASK-MF3: map editor follow-ups (resize shift, area caps and tools, small gaps)

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer MF3 (beads dcm-5rhs.20, dcm-5rhs.21, dcm-5rhs.23; epic dcm-5rhs).
Builds on ME3 (area ids), ME5 (drafts), ME10 (area edits, resize), MF1 (twins, restoreObject) and MF2 (Generate into the
draft).

## 1. Resize shift reaches tokens, fog and explored areas (dcm-5rhs.20)

- **Widen.** `combatMaps.draftShift: v.optional(v.object({ x, y }))` (`convex/tables/combatMaps.ts`). Only drafts carry
  it. It is the sum, in whole squares, of how far the draft's resizes moved the old map's content.
- `combatMapAreaEdit.resize` adds its `left`, `top` to the shift (`addDraftShift` in `convex/lib/combatMapDraft.ts`).
  A sum of zero is stored as absent. The editor undoes a resize with the opposite resize, so an undo takes its shift
  back off.
- `publishDraft` moves live play by the shift:
  - Tokens move by the shift, then are clamped onto the map, as before.
  - Fog marks are moved and recut with `resizeTiles`, the same rule the draft's painted layers use.
  - Explored bitmaps are moved and recut for the new size (`shiftExplored`). A row left empty, or stored for another
    size, is deleted.
  - Without a shift, nothing changes for fog: it is recut as before. Explored areas are now recut on a new size
    instead of being deleted.
- Publish and Discard delete the draft, so the shift ends with it. Generate into the draft clears it, because the new
  layout does not move anything that was on the map.

## 2. Area caps and new Areas tool edits (dcm-5rhs.21)

### Caps

The caps were 60 areas and 40 points, in two places:

- `src/lib/domain/combat-map/spec-constants.ts` (`MAX_AREAS`, `MAX_POINTS`), used by the generator's `clean`,
  `mapSpecSchema`, the Sprites layout and the keyword layout;
- `convex/lib/combatMaps.ts` (`MAX_COMBAT_AREAS`, `MAX_AREA_POINTS`), used by `assertAreaCount`, `insert` and
  `MAX_MAP_SPRITE_REFS`.

Both are now 150 areas and 64 points, and the server's constants are the spec constants (one source).

No stored validator caps a length (`combatAreaValidator.points` and `combatMapFields.areas` are plain arrays), so the
schema does not change. `COMBAT_AREA_LIMIT`'s text says 150. The `restoreObject` outline cap was already 64.

### Server (`convex/combatMapAreaEdit.ts`, GM mutations, authz entries added)

| function | args | does |
|---|---|---|
| `insertVertex` | `areaId, index, x, y` | a point at `index` of a polygon or path; INVALID for another shape, an index outside 0..n, or 64 points |
| `removeVertex` | `areaId, index` | removes a point; a polygon keeps 3 and a path keeps 2 (INVALID) |
| `setWidth` | `areaId, width \| null` | a path's or border's width, 0.25..16 squares; null drops it (the undo of a first width) |

- `insert` also refuses a polygon with fewer than 3 points and a path with fewer than 2 (INVALID).
- An area with an empty id still gets a fresh `a<n>`. That is how New area adds one.
- `resize` returns `originals` (optional): each removed draft copy with the published row it stood for (see 3).

### Editor (`area-tools.tsx`, `area-model.ts`)

- **New area.** Pick Rectangle, Ellipse or Polygon, then a terrain.
  - Rectangle and Ellipse: drag a box. The ellipse fills the box.
  - Polygon: tap each corner. Tap the first corner, press Enter or press Finish to close it. Backspace takes the last
    corner back. Esc and Cancel stop drawing.
  - The area is inserted on top of the paint order under a `new:` history name, and the server numbers it.
  - One undo step. The undo removes the area.
- **Points.** Tap a white handle of a selected polygon or path to pick that point; the picked point is drawn gold.
  - **Add point** puts a point halfway to the next one. With no point picked, it uses the longest side. The new point
    is then picked.
  - **Remove point** removes the picked point.
  - Each is one undo step. The inverses are `removeVertex` and `insertVertex`.
- **Width.** A path or border has a round width handle: beside the middle of a path's first segment, or on the
  border's inner edge.
  - Drag the handle, snapped to quarter squares, or use the − and + buttons (half a square).
  - One undo step. The inverse restores the old width, or null.
- The tool state for drawing and the picked point is a small store in `area-tools.tsx`. The panel and the map layer
  share it, and `editor-state.tsx` does not change.
- Terrain tools (ME9) still store drawn paths, rivers and polygons as painted squares. dcm-5rhs.19 decides that.

## 3. Small gaps (dcm-5rhs.23)

| gap | fix |
|---|---|
| Undo of a deleted wall run lost `copyOf` | `combatMapWalls.add` takes optional `original` (same rule as `restoreObject`: a published run of this map, not already copied). `combatMapWalls.remove` now returns `{ original }`: the copy's `copyOf`, or null. |
| `restoreObject` got no `original` when the delete happened after the draft existed | `combatMapEdit.removeObject` returns `{ original }`. The executor records it (`recordOriginal`, kept in the history's aliases under `original:<name>`, with the value marked so `resolveId` never follows it). The undo sends it (`originalOf`). Resize's `originals` are recorded the same way, so undoing a crop re-creates the cropped copies as copies. |
| `toggleLight` (live) was not mirrored to the draft | It switches the light and its twin (`objectTwin`, same kind and sprite) together, as `toggleDoor` does. |
| `wall-tools.tsx` drew a second pending-opening preview | Removed. `insertOpening`'s optimistic update already shows the opening. |
| The editor's history outlived Generate into the draft | Generate into the draft stamps `generatedAt` on the draft (widened, optional), and `combatMapDraft.status` returns it. `DraftBar` compares `draftEpoch(status)` (`draftId:generatedAt`), so a new generation ends the history the way Publish does. |
| The keyword layout was sparse on Huge maps | Counts scale by `fallbackDensity(w, h)`, the map's area over 30 x 20 (never below 1). This covers scattered objects (and their attempts), swamp pools, dungeon rooms (at most 16) and cave chambers (by its square root). Maps up to 30 x 20 are unchanged for a seed. |

## Tests

- `tests/convex/combat-map-draft.test.ts` ("MF3 follow-ups") covers:
  - bottom-right resize then Publish: tokens, fog and explored areas move;
  - an undo takes the shift back off;
  - a crop from the left clamps tokens and drops a cropped fog mark;
  - Discard ends the shift;
  - `shiftExplored`;
  - wall `remove` and `add` with `original`, and Publish rewriting the run in place;
  - `removeObject` returning `original`, and the restore keeping the id;
  - `toggleLight` switching the draft twin.
- `tests/convex/combat-map-area-edit.test.ts` (MF3) covers:
  - insertVertex, removeVertex and setWidth, with their refusals;
  - the 64-point cap;
  - a new area being numbered;
  - a 2-point polygon refused;
  - the 150-area cap;
  - resize `originals`.
- `tests/convex/combat-map-area-edit-model.test.ts` covers vertex and width rules, handles, `vertexInsertion`,
  `areaFromBox`, `areaFromPoints`, and the inverses of every new call.
- `tests/convex/combat-map-generate-draft.test.ts`: Generate into the draft stamps `generatedAt` (`draftEnded` is
  true) and clears the shift.
- `tests/unit/editor-history.test.ts`: `draftEpoch`, `recordOriginal` and `originalOf`.
- `tests/unit/fallback-layout-density.test.ts` (new): density, a medium map unchanged, Huge maps fuller in four kinds of
  scene.
- `tests/unit/combat-map-spec.test.ts` and `tests/unit/combat-map-painter.test.ts`: the caps are 150 and 64; the stale
  44-wide clamp is now 64.
- Authz: `tests/convex/authz/combat-map-area-edit.entries.ts` adds the three new functions (gm) and gives the setup a
  path.

## Defaults taken (not specified by the user)

- The width bounds are 0.25..16 squares. The buttons step by 0.5 and the handle snaps to a quarter.
- A drawn new area goes on top of the paint order. The tool leaves drawing mode after each new area and selects it.
- Add point with nothing picked splits the longest side.
- Explored areas are recut on a new size instead of being deleted, so a plain bottom or right crop now keeps what is
  still inside.
- The density reference is the board's 30 x 20 map. Dungeon rooms stop at 16.

## Left over

- `docs/data-model.md` (orchestrator) should list `combatMaps.draftShift` and `combatMaps.generatedAt`.
- The history reset after Generate into the draft relies on `DraftBar` being mounted (it is, in Edit, beside the
  Scene card). A reload starts a new history anyway.
