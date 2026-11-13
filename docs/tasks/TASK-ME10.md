# TASK-ME10: edit generated maps (terrain areas, resize)

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer ME10 (bead dcm-5rhs.14, epic dcm-5rhs). Builds on ME3 (stable
area ids, `TASK-ME3.md`), ME5 (drafts, `TASK-ME5.md`) and ME6 (editor shell, history, selection, `TASK-ME6.md`). ME11
(furnishing) and ME13 (e2e) build on it.

## What the GM gets

- **⬠ Areas** tool (shortcut A) in the Edit tools card, on painted and generated maps (an uploaded image has no areas).
  Every area with an id is outlined faintly; the selected one in gold with white handles.

  | | mouse / pen | touch |
  |---|---|---|
  | select | click an area (the topmost under the pointer) | tap; a held finger counts too |
  | move | drag the area | drag it |
  | reshape | drag a white handle: a rectangle's corners, an ellipse's right / bottom handle (its radii), a polygon's or path's points | the same, with a larger grab radius for a finger |
  | keyboard | arrow keys move by a square (Shift: a quarter), Delete / Backspace removes, Esc deselects | |
  | pan / zoom | right button or Move view, as everywhere | two fingers |

  Moves and handles snap to quarter squares. A rectangle's corner stops half a square short of the opposite corner. A
  border (it follows the map's edge) can be repainted and deleted but not moved.
- **The selected area's card**: shape and terrain, the 14 terrains, on a Sprites map its textures and "No texture",
  **Done** and **Delete area**. A plain terrain on a textured area also drops the texture; a texture brings its terrain
  class (as the Terrain brush does), both in one undo step.
- **⤢ Resize map** (painted and generated maps): a dialog with width, height (12..64 x 10..64) and a 3 x 3 anchor
  picker (where the old map stays). It shows the change per side and, before a crop, lists what the crop removes:
  objects by name, walls, terrain areas by shape and terrain, and the number of painted squares. **Resize** or **Crop
  and resize** is one undo step.

Every edit writes the draft (ME5); players keep the published map until Publish.

## Server (`convex/combatMapAreaEdit.ts`, GM mutations)

| function | args (besides campaignId, mapId) | does |
|---|---|---|
| `move` | `areaId, dx, dy` | moves one area (a border: INVALID) |
| `moveVertex` | `areaId, index, x, y` | moves one handle (no such handle: INVALID) |
| `setTerrain` | `areaId, terrain` | the terrain only |
| `setTexture` | `areaId, texture \| null` | the texture only (Sprites maps; checked like the brush: SPRITE_UNKNOWN / SPRITE_NOT_FOUND / INVALID) |
| `remove` | `areaId` | removes one area |
| `insert` | `area, index` → `{ areaId }` | puts an area back at its paint order (undo of remove / crop); keeps its id unless taken (then a fresh `a<n>`); COMBAT_AREA_LIMIT |
| `resize` | `left, top, right, bottom` → removed counts | whole rows / columns per side (positive extends, negative crops) |

- Each area function is a single-field intent on one area id. A missing id is the new code **COMBAT_AREA_NOT_FOUND**.
  Coordinates must be finite and within 128 squares (INVALID). An area without an id (a map the ME3 migration has not
  reached) gets one on the first area edit (`withAreaIds`).
- `resize`: COMBAT_MAP_SIZE outside the bounds; INVALID for a part square or an uploaded image. Everything moves by
  (left, top): objects (and a hull's points), wall runs, areas, and the terrain, block and texture cell layers (recut
  per tile). A crop removes objects whose centre falls outside, runs with any point outside, areas with no part inside
  (a border always stays) and painted squares outside.
- The rules live in `src/components/combat-map/editor/area-model.ts` (pure), shared by the server, the optimistic
  updates and the undo history.

## Undo (`history.ts`, `area-model.ts` `areaInverse`)

A new intent `{ op: "area", call }` carries one area call. Inverses: move by the opposite delta; a handle back to where
it was; the old terrain / texture; `insert` at the old index for a remove; `remove` for an insert. A resize undoes as
the opposite resize, then repaints the cropped painted squares, re-adds the cropped objects and runs (the existing
`addObject` / `addWall` inverses, named through the history's aliases) and re-inserts the cropped areas at their old
index. A crop that removes an object the editor cannot re-create (a ship hull, a generated log) cannot be undone: the
history says so and starts again (as deleting such an object does).

## Tests

- `tests/convex/combat-map-area-edit.test.ts`: each edit changes one field of one area in the draft only; refusals
  (unknown area, border move, missing handle, out-of-reach coordinate, unknown map); textures on Sprites maps only;
  insert keeps or renumbers ids and stops at the cap; ids given to id-less areas; resize extends (everything shifted
  with the anchor, cells recut, published map unchanged until Publish) and crops (removed and counted); size, part
  square and image refusals; undo of a crop and of an extension (the editor's inverse intents run against the server)
  restore the exact layout.
- `tests/convex/combat-map-area-edit-model.test.ts`: handles, corner clamping, hit tests, intents, anchors, the resize
  plan (positions relative to the anchor unchanged, what a crop removes), tile recutting, inverses, irreversible crops,
  and that the dialog's bounds equal the server's.
- Authz matrix: `tests/convex/authz/combat-map-area-edit.entries.ts` (all seven, access `gm`).

## Outside owns (small additive wiring)

`src/components/combat-map/editor/area-model.ts` (new pure module, like ME8's `wall-model.ts`), `history.ts` (the
`area` intent, `Snapshot.areas`), `use-edit-mutations.ts` (the executor runs `area` intents), `editor-state.tsx`
(tool `area`, `areaId`), `edit-tools-panel.tsx` (tool button, card, Resize button), `editor-layer.tsx` (gestures,
keys, overlay), `src/lib/errors/combatMap.ts` and `refusals.ts` (COMBAT_AREA_NOT_FOUND),
`tests/convex/authz/combat-map-area-edit.test.ts` (the area's runner).

## Not done here

- **Tokens, fog marks and explored areas are not shifted** by a resize: they are live play, outside the draft (ME5).
  Publish clamps tokens into a smaller map, recuts fog from the top-left and starts explored areas over. After a resize
  anchored anywhere but the top-left, tokens and fog marks therefore stay at their old squares rather than moving with
  the map. Fixing it needs the draft to remember the shift and `publishDraft` to apply it (convex/lib/combatMapDraft.ts,
  ME5's); follow-up.
- No adding new areas or points (drawing shapes is ME9's terrain tools); no path / border width handle.
- e2e (mouse, touch, axe) is ME13's.
