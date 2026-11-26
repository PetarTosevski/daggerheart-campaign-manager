# TASK-RB12: Map editor terrain (fill stops at walls, River channel, shape preview)

Status: Review (editor-layer wiring open, see below). Plan: `.omc/plans/ready-batch-1126.yaml`, tracer RB12. Bead:
dcm-5rhs.25. User answers C3, C4 and C6 (`.omc/plans/overnight-questions.md`, "Answers 2026-11-14").

## Problem

The terrain tools' defaults from dcm-5rhs.13 that the user changed:

- C3: the fill bucket stopped only at a different terrain / texture. Answer: it stops at drawn walls too.
- C4: the River preset was water width 3 with no deep-water channel. Answer: it gets the deep channel.
- C6: no rubber band while drawing a polygon / line. Answer: the full shape preview (filled polygon, full-width
  path / river) follows the pointer.

## What changed

- `src/components/combat-map/editor/edit-model.ts`
  - `fillRegion(keys, x, y, w, h, walls?)`: with wall runs, a step from a square to a neighbour is not taken when the
    line between the two centres crosses a run that blocks movement (`prepareWalls` / `traceStep`, the one crossing
    rule of `src/lib/domain/combat-map/walls.ts`). A blocked neighbour is not marked seen, so the fill still reaches
    it round the end of a wall that does not close the region.
  - `previewShapePoints(points, pointer)`: the points with the pointer's snapped point as the next one (not with
    nothing drawn, no pointer, the pointer on the last point, or MAX_SHAPE_POINTS reached).
- `src/components/combat-map/editor/terrain-tools.tsx`
  - `useTerrainStroke` takes `walls?: readonly WallRun[]` and passes them to the fill.
  - It returns `hover(p | null)`: the pointer (squares) with no button down, or null when it leaves the map. While a
    polygon or line is being drawn, the preview (`drawPending`) is the whole shape through the pointer: the filled
    polygon's squares, the full-width line's squares and, for a water line 3+ wide, the deep channel in a darker
    overlay (the same `shapeAreas` rule the finished shape uses). It repaints only when the snapped point changes.
    A press-and-drag ("add" stroke effects) moves the preview too, so touch gets it without hover.
  - `LINE_PRESETS` is exported; River's width is `RIVER_CHANNEL_MIN_WIDTH`.
- C4 needed no new rule: MF4 (dcm-5rhs.19, K3) already stores a water line 3+ wide as the water path plus a deep path
  two squares narrower (`shapeAreas`), and the River preset (water, width 3, `setTerrain` drops a picked texture) goes
  through it. The preset is now tied to that constant and covered by a test.
- `area-model.ts`: no change needed.

### Reading of the wall kinds for the fill (defaulted, C3)

The answer names walls and closed doors/windows. The other kinds follow movement (`wallEffect` `move`, walls.ts):

| Kind | Fill |
| --- | --- |
| wall | stops |
| door, closed (or no `open`) | stops |
| door, open | passes |
| window | stops (windows have no open state in the app; movement is always blocked) |
| secret door, unrevealed | stops (a wall) |
| secret door, revealed | as a door: stops closed, passes open |
| one-way | stops (blocks movement both ways) |
| low wall | passes (movement only finds it difficult) |

## Open: editor-layer wiring (outside this tracer's owns)

`src/components/combat-map/editor/editor-layer.tsx` creates `useTerrainStroke` and owns the pointer handlers. Two
lines there turn the new behaviour on in the app:

1. pass the map's walls to the hook: `useTerrainStroke({ ..., cells, walls, spritesActive: ... })` (the layer already
   loads `walls` from `api.combatMapWalls.list`);
2. hover preview: in `onPointerMove`'s idle branch,
   `if (tool === "wall") wallTool.hover(...); else if (isPaintTool(tool)) terrain.hover(p);` and an
   `onPointerLeave={() => terrain.hover(null)}` on the layer div.

Until then the fill ignores walls in the app and the preview follows the pointer only during a press-and-drag.

## Tests

`tests/unit/map-editor-terrain.test.tsx`: the fill stops at a wall run, a closed door and a window, passes an open
door, follows the reading above for secret / one-way / low, goes round an unclosed wall, still stops at a terrain
edge; the River preset sends a water line and a deep channel (Path none); `previewShapePoints`; the hook's preview
for a polygon (hover and press-and-drag), a path line and a river (with the channel) follows the pointer.
