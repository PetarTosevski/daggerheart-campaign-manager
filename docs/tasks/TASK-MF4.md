# TASK-MF4: terrain shapes as layout areas

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer MF4 (bead dcm-5rhs.19, epic dcm-5rhs). Builds on ME9
(terrain tools, `TASK-ME9.md`), ME10 (area edits, `TASK-ME10.md`) and MF3 (`insert` of new areas, `setWidth`,
`TASK-MF3.md`).

## What changes for the GM

With the **Terrain** tool and a plain terrain (no texture), a finished **Polygon** or **Line** (and its presets
**Path** and **River**) is now stored as a layout area instead of painted squares. The Areas tool can then select it,
move it, reshape its points, change its width (a line) and change its terrain. The card says so under the shape hint:
"It becomes a terrain area: reshape it later with ⬠ Areas."

| shape | stored as |
|---|---|
| Polygon | one `poly` area with the clicked corners |
| Line, Path | one `path` area with the clicked points, `width` = the Width buttons (1-5) |
| River (a water line 3 or more wide) | a water `path` area, then a deep-water `path` area two squares narrower on the same points, painted above it |
| Brush, Fill, Rectangle | painted squares, as before |
| any shape with Erase terrain, Block sight or Clear sight | painted squares, as before |
| any shape with a texture picked (Sprites) | painted squares (texture), as before |

The areas cover exactly the squares the preview shows. Polygons and lines already used the generator's area rules
(`raster.ts` `areaHits`) for their squares.

## One step

`useEditMutations().addAreas(areas, label, erase)` records one history step:

- one `{ op: "area", call: { fn: "insert", area: { ...area, id: "new:<n>" }, index } }` per area, put on top of the
  paint order. The server numbers each area, and the history aliases the `new:` name to that id, as New area (MF3)
  does.
- When painted squares lie under the shape, an `eraseTerrain` paint of exactly those squares. Painted squares are drawn
  over every area (`rasterize` paints them last), so without this the new area would stay hidden under them. A shape
  over no painted square is a single intent.

The step's name is Polygon, Path, River or Line. Undo runs the inverses: the erased squares are repainted with their
old terrain and texture, and each area is removed (`combatMapAreaEdit.remove`). Redo inserts them again under the same
ids.

Movement and vision still read one terrain per square. The areas resolve through `rasterize` like any generated area.
The unit and Convex tests check the river's squares (water and deep water are both difficult), the polygon's squares
and the erased paint.

## Files

| file | change |
|---|---|
| `editor/edit-model.ts` | `shapeAreas` (polygon / line / river channel as areas), `RIVER_CHANNEL_MIN_WIDTH`, `paintedAmong` |
| `editor/terrain-tools.tsx` | `commitShape` (areas for a plain terrain, painted squares otherwise), `TerrainEdits`, the card's note |
| `tests/unit/terrain-tools-areas.test.ts` (new) | shapes to areas, river channel, covered squares = preview, movement, what each tool sends, one undo step with redo |
| `tests/convex/combat-map-area-edit-shapes.test.ts` (new) | the step against the server: ids, deep channel, erased paint, movement, draft only, undo; a polygon edited by the Areas tool |

### Outside MF4's `owns` (small, additive)

| file | change |
|---|---|
| `editor/use-edit-mutations.ts` | `addAreas(areas, label, erase)`: the one-step recorder above |

## Defaulted questions

- **Rectangle and Fill stay painted squares.** A rectangle could be a `rect` area, but painted squares keep the
  rectangle a predictable square-for-square tool. Fill follows the squares of a region and has no area shape.
- **Textured shapes stay painted squares.** An area can carry a texture, but the uploaded texture's terrain class is
  not at hand in the terrain tools. The texture brush's rule (terrain class plus texture layer) stays in one place.
- **The painted squares under a new area are erased in the same step.** Otherwise they would hide the area. Undo puts
  them back.
- **River channel.** A water line 3 or more wide gets a deep-water channel `width - 2` squares wide (3 → 1, 4 → 2,
  5 → 3) as a second area in the same step. Water lines 1-2 wide and other terrains get none. The channel is its own
  area: moving the river with the Areas tool moves one of the two, so the GM moves the other too. The generator's
  rivers (`fallback-layout.ts`) still have no channel.
- **A shape that covers no square centre** sends nothing, as ME9 did.

## Left over

- Moving or reshaping a river with its channel as one (an area group) is not done.
- e2e for drawing a path and then editing it with the Areas tool (ME13).
