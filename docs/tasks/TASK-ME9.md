# TASK-ME9: terrain tools

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer ME9 (bead dcm-5rhs.13, epic dcm-5rhs). Builds on ME6 (editor
shell, history, gestures, `docs/tasks/TASK-ME6.md`).

## What the GM gets

The paint tools (Terrain, Block sight, Erase terrain, Clear sight) get a **Shape** row in the Edit tools card:

| shape | how | notes |
|---|---|---|
| Brush | drag | tip Square (n x n, the board's brush), Round (radius n) or Soft (radius n, ragged rim); size 1-5 |
| Fill | click a square | Terrain only: every 4-connected square of the same terrain (and, on a Sprites map, the same painted texture) |
| Rectangle | drag corner to corner | the squares between the two corners |
| Polygon | click each corner | finish: click the first corner, double-click / double-tap the last one, Done, or Enter |
| Line | click each point | width = size (1-5); finish: double-click / double-tap, Done, or Enter. Presets Path (path, 2 wide) and River (water, 3 wide) |

While a polygon or line is drawn the card shows its point count with Done, Undo point and Cancel; on a keyboard Enter
finishes, Backspace / Delete takes the last point back and Escape drops it. Points snap to half squares (corners, edge
midpoints, centres), at most 64 (an area's cap, ME3). Changing the tool or the shape drops a half-drawn shape.

Mouse, pen and touch work the same: the tools act on the gesture reducer's stroke effects (ME6), so a second finger
cancels a stroke or rectangle and adds no point, and two fingers still pan and zoom.

### Brush footprints (`edit-model.ts` `brushSquares`)

- Square: n x n squares around the square under the pointer (unchanged for 1-3).
- Round: every square whose centre is within n - 0.5 of the pointer square's centre: radius 1 = 1 square, 2 = 3 x 3,
  3 = 21 squares, 5 = a disc 9 across.
- Soft: a solid core within n - 1, then a rim out to n + 0.5 where a square is taken with a chance falling from 1 to
  0 (a fixed noise of the square and a per-stroke seed).
- A drag stamps the brush every half square along the pointer's path (`brushSegment`), so a fast stroke has no gaps.

## One intent, one undo step

Every brush stroke, fill and shape ends as the squares it covers, sent as **one** `combatMapEdit.paintCells` intent
through `useEditMutations().paint` / `paintTexture` (now with an optional step label: Fill, Rectangle, Polygon, Path,
River, Line). The history (ME6) records it as one step whose undo paints back the old values of those squares. Strokes
are capped by the server at 64 x 64 = every square, so no shape is ever cut.

Movement and vision still read one terrain per square: shapes are painted squares, nothing else. Polygons and lines use
the generator's own area rules (`raster.ts` `areaHits`, "poly" and "path"), so the squares they paint are the squares
the same shape stored as a layout area would cover.

## Terrain edges blend (`src/lib/combat-map/painter.ts`)

- **Classic.** Along a boundary between two soft terrains (grass, dirt, sand, snow, water, lava, ...) an edge pixel
  mixes its colour with what four taps see (a cross 0.18 square around the noisy-displaced point, jittered per pixel),
  each tap a fifth. Walls and void keep their bevel; crisp terrains (wood, and stone on a walled map) keep their hard
  edge. The farthest a tap looks (0.38 + 0.18 + 0.09 = 0.65 square) stays inside the 0.75 square edge band, so nothing
  outside the band changes and the blend has no seam. `PaintOptions.blendEdges` (default true) turns it off.
- **Sprites.** The texture compositor already feathers every texture and class edge (0.35 square, `sprites/terrain.ts`,
  unchanged); the Classic pixels it keeps for untextured terrains now blend too, through the Classic painter.
- Per-pixel deterministic, so a dirty-rect repaint is still identical to the full paint (test), the paint worker (HD5)
  and the main thread paint the same pixels, and the phone gets the same picture.
- **Cost.** Only edge pixels pay. Worst case, a map where every pixel is an edge pixel (1-square patches): +24 % on the
  terrain pass (454 -> 562 ms for 768 x 768 px, fastest of 5, unit test bound 1.6 x). The full Classic repaint runs in
  the Web Worker (dcm-ggk3.5), so this adds nothing to the main thread; main-thread dirty-rect repaints of a stroke are
  a few squares.

## Files

| file | what |
|---|---|
| `editor/edit-model.ts` | brushes 1-5 and kinds, `brushSegment`, shapes (`rectSquares`, `polygonSquares`, `lineSquares`, `shapeTap`, `shapePoint`), fill (`fillKeys`, `fillRegion`), `PaintMode` |
| `editor/terrain-tools.tsx` (new) | the panel options (`TerrainToolOptions`), the layer hook (`useTerrainStroke`: strokes, previews, keys), `commitPaint` |
| `src/lib/combat-map/painter.ts` | Classic edge blending, `blendEdges` option |
| `tests/unit/terrain-tools.test.ts` | brush footprints, gap-free drags, shapes = raster areas, tap rules, fill regions, one intent / one undo step and redo, one terrain per square |
| `tests/unit/painter-blend.test.ts` | blend only inside the edge band, colours between the two terrains, walls / void / wood unchanged, dirty rect = full paint, cost bound |

### Outside ME9's `owns` (small, additive)

| file | change |
|---|---|
| `editor/editor-state.tsx` | `paintMode` + `setPaintMode` in the editor state; `setTool` drops a half-drawn shape |
| `editor/editor-layer.tsx` | the stroke effect goes to `useTerrainStroke`; its stroke drawing helpers moved there; the overlay effect also draws a pending shape; shape keys before the other shortcuts |
| `editor/edit-tools-panel.tsx` | the brush row is `TerrainToolOptions` (Undo all painting kept) |
| `editor/use-edit-mutations.ts` | `paint` / `paintTexture` take an optional step label |

## Follow-ups

- **Paths, rivers and polygons as areas.** The plan counts drawn paths, rivers and polygons as areas (ME3). No server
  intent creates a layout area yet (ME10 owns `convex/combatMapAreaEdit.ts`), so ME9 paints their squares. When ME10
  adds an area-create intent, the tool can send `{ shape: "path" | "poly", points, width, terrain }` instead; the
  points (`editor.paintMode.points`, half-square snapped, <= 64) and the covered squares already match that area.
- Fills ignore drawn wall runs (ME8): a fill stops only at another terrain.
- A rubber-band segment from the last point to the pointer while drawing a polygon or line (not done).
- ME13: e2e for the shapes (mouse and touch) and the step labels.
