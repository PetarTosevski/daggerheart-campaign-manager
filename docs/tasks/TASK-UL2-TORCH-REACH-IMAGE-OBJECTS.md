# TASK-UL2: a torch's own reach, and objects on image maps

Plan `.omc/plans/answers-0101.yaml`, tracer UL2. Bead dcm-p8b1. Status: Review.
User decisions 2027-01-02 (multiple choice): "Range is the dim edge: a file range of 8 gives clear light to 4 squares
and dim light to 8, keeping the app's 1:2 ratio" and "Draw objects, and allow adding". Closes both open points of
`docs/tasks/TASK-UL1-UVTT-LIGHTS.md`.

## Still open (files outside this tracer)

All of these were closed on 2027-01-02 (dcm-p8b1.1, dcm-p8b1.2, dcm-p8b1.3); kept as the record of what was missing.

- **Copy, paste and duplicate drop the reach.** A pasted imported torch gets the standard 6 / 12. The editor re-creates a
  copy from `ObjectSpec` (`specOf`, `src/components/combat-map/editor/history.ts`), which does not list `dimReach`, through
  `addObject`. Needs: `dimReach` in `ObjectSpec` and `specOf`, sent by `use-edit-mutations.ts`, and an optional
  `dimReach` argument on `combatMapEdit.addObject` (checked with `cleanDimReach`).
- **The O shortcut does not pick Objects on an image map**: `editor-layer.tsx` has `key === "o" && !isImage`. The button
  works; its tooltip leaves "(O)" out there (`edit-tools-panel.tsx`), which goes when the shortcut is fixed.
- **Sight outlines** (red: blocks sight, blue: cover) are not drawn around objects on an image map while editing:
  `drawOverlay` in `editor-layer.tsx` skips them. The selected object's card still names its sight setting.
- **`tests/e2e/combat-map-edit.spec.ts`**, "an uploaded image offers the sight tools only", lists an image map's tools
  without "🌲 Objects" and fails until that entry is added after "⬚ Select".
- **The phone app** (`apps/mobile/src/features/combat-map`) draws no objects on an image map (`paintKey` in
  `paint-layout.ts` is null there) and hides its Objects tool (`edit/editor-state.tsx`, `edit/edit-tools.tsx`). Its object
  card (`edit/object-panel.tsx`) calls `mapLightReach` without `dimReach`, so it names 6 / 12 for an imported torch.

## A light's own reach

- `combatMapObjects.dimReach` (optional number, `combatObjectFields`): the light's dim edge in squares. Clear light is half
  of it and is never stored. Absent = the reach of the object's kind or sprite, as before. Widen only, no migration.
- `mapLightReach` (`src/lib/domain/combat-map/light.ts`) reads it for every caller. It applies to objects that give light;
  it never makes a light of anything else.
- Bound: above 0 and at most `DIM_REACH_MAX`, 64 squares, the longest side a map can have. This is a technical bound, not
  a game rule. `importRuns` cuts a longer range to 64. A missing, zero, negative or non-finite range stores no field, so the
  torch has the standard 6 / 12. `restoreObject` refuses a value outside the bound (`INVALID`).
- As for every light, the engine adds half a square to both edges (`LIGHT_SLACK`).
- Set only by the import. The editor has no control for it; a torch placed by hand has the standard reach. The selected
  object's card names the real reach ("At night: clear to 4 squares, dim to 8.").
- The glow drawn around a torch is decoration sized by the object's `r`, on every map. It never showed the reach.
- Torches imported before this tracer have no `dimReach` and keep 6 / 12; importing the file again applies its ranges.

### Where an object is copied or rebuilt

| Place | Carries `dimReach` |
| --- | --- |
| `combatMaps.ts` `objectViewValidator`, `layoutOf` (GM, players, draft) | yes, added |
| `combatMapEdit.ts` `restoreObject` (undo of a delete) | yes, added |
| `lib/combatVision.ts` `visionObjectsWith` | yes, added |
| `lib/combatMapDraft.ts` `ensureDraft`, `publishDraft` | yes, copies every field |
| `combatMaps.ts` `duplicate` | yes, copies every field |
| `combatMapAreaEdit.ts` resize; move, size, turn, light switch | yes, they patch single fields |
| Editor `history.ts` `restoredOf`, optimistic updates in `use-edit-mutations.ts` | yes, they spread the object |
| `map-view/paint-spec.ts` | yes, spreads it; the painter does not read it |
| Editor `history.ts` `specOf` (copy, paste, duplicate) | **no**, see above |
| `lib/combatMovement.ts`, `map-view/movement-overlay.tsx`, `actions/adversary/sight.ts` | no, they read no light |
| `combatMapGenerate.ts`, `combatMapFurnish.ts` | not needed, they make new objects |

## Objects on image maps

`paintImage` (`map-canvas.tsx`) draws the image, then the objects, then the grid, the order of a painted map; walls, areas,
tokens and fog stay above. `paintObjectsOver` (`painter.ts`) uses the same drawing as a painted map (`paintObjects`, which
`paintMapRect` now calls too). The whole canvas is redrawn when the layout changes, as before. Terrain and the vignette are
not drawn.

Works on an image map:

- Objects tool: add any Classic kind, select, drag, turn, resize, delete, undo; also with Select.
- Light switches, doors, sight, cover and movement blocking: the server and the player's view never depended on the map's
  source, so nothing changed there.

Stays off on an image map, on purpose:

- Terrain, Erase terrain, Areas and Resize. Erase terrain used to stay picked when the GM switched from a painted map to an
  image map; it now falls back to Move view like the others.
- Furnish: the server refuses an image map (`combatMapFurnish`). Generate replaces the map, as before.
- Sprites: an image map has no style, so a sprite object pasted there is drawn as its Classic kind.
- Map list thumbnails show the image only. New tokens are placed on any square, without looking at objects.

## For `docs/data-model.md` (orchestrator)

`combatMapObjects`, after `lit?`: "`dimReach?` (lights; UL2: the light's own dim edge in squares, clear light is half of it,
above 0 and at most 64; absent = the reach of its kind or sprite; written by `combatMapWalls.importRuns`)".

## Tests

- Unit: `uvtt.test.ts` (range 0 and below read as none), `lane-m-light.test.ts` (half, fallback, bound),
  `combat-map-painter.test.ts` (the objects drawn over an image are the calls a painted map makes).
- Convex: `combat-map-uvtt.test.ts` (stored reach, fallback, bound; draft, edit, delete and restore, Publish, map copy),
  `combat-vision.test.ts` (range 8: 4 clear, 5 to 8 dim, 9 dark; placed by hand: 6 clear, 12 dim, 13 dark).
- E2e: `combat-map-uvtt.spec.ts` (the torch on the board for the GM and a player, and put out; add, drag, turn and delete
  a campfire; delete the torch and undo).
- Not done: no real Dungeondraft export was tried; every test file is made by hand to the format.
