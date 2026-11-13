# TASK-ME7: walls on the map (website)

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer ME7 (bead dcm-5rhs.9, epic dcm-5rhs). Builds on ME1 (geometry,
`TASK-ME1.md`), ME4 (`combatMapWalls`, `TASK-ME4.md`), ME5 (drafts, `TASK-ME5.md`) and the sharp-4k render scale (HD1,
HD5, HD6). ME8 (wall tools) and ME12 (phone) build on it.

## What works

- **Painter** (`src/lib/combat-map/walls-painter.ts`, pure): `paintWalls(ctx, walls, { cell, look, origin })` draws
  wall runs (ME1 `WallRun` plus ME4's `style`) into any `PaintContext` (page or OffscreenCanvas), vector only, with an
  identity transform at `cell` px per square. `wallBounds(walls)` gives the squares the drawing covers (points plus
  `WALL_MARGIN` 0.5, and an open door's swung leaf), snapped out to whole squares. Unknown kinds and runs without two
  distinct finite points are skipped. Every length is a share of the cell or `x pixelScale(cell)`, so a cell of 96
  (k = 2) makes exactly the k = 1 calls with every length doubled; cells of 48 and below keep the fixed widths (phone,
  thumbnails).
- **Map canvas** (`map-canvas.tsx`): the walls get their own transparent canvas (`data-testid="combat-map-walls"`)
  right after the map canvas, so it sits above the terrain and under the areas, tokens and fog. It is cropped to
  `wallBounds` clipped to the map and drawn at the map canvas's render scale (`data-scale`). Without walls there is no
  extra canvas at all. The terrain paint is untouched: the HD5 worker repaint, the dirty-rect repaints and the
  pixel-equality test do not know about walls, and a wall edit repaints only the wall canvas.
- **Data source**: by default the canvas reads `combatMapWalls.list({ campaignId, mapId: layout._id, draft })`, inside
  an error boundary (a failed read draws no walls). `draft` defaults to `layout.draft === true`, so the GM's editor
  that shows the draft layout (ME5 `combatMaps.get({ draft: true })`, wired by ME6) shows the draft's walls with no
  change here. Two new optional `MapCanvas` props let a caller choose: `wallsDraft` (force the draft or the published
  runs) and `walls` (draw these runs, no read: for an editor's live preview or optimistic state, ME8).
- **Looks**: Classic and uploaded image maps use `look: "classic"`, Sprites maps `look: "sprites"`.

## How each kind looks

| kind | drawing |
|---|---|
| `wall` | a band 0.2 square wide with a 1.6 px dark outline, round caps and joins, in its style |
| `door` | per segment: a plank leaf (the door object's colours) and two jambs (style colour, else the door object's stone). Closed: the leaf fills the opening. Open: the leaf is swung 90 degrees about the run's first point, to the left as drawn, with a faint dashed swing arc |
| `window` | the band (butt ends) with pale-blue glass in its middle half and a mullion at every point and segment middle; Sprites adds a glint |
| `secret` (GM, not revealed) | the band drawn dashed (0.3 / 0.14 square) with a solid violet line along it |
| `secret` (revealed) | a door, call for call |
| `secret` (player, not revealed) | ME4 sends it as `kind: "wall"`, so it is drawn exactly as a wall |
| `low` | the band at 55 % width with a row of capstones every quarter square |
| `oneway` | the band with a pale strip along its open side and amber chevrons on that side pointing at the wall (ME1: open side left as drawn, or right with `side: "right"`) |

Styles: default dark rock (the painted wall square's colour), `stone` dressed light stone with joints (bricks in
Sprites), `wood` planks (seam lines, board ends in Sprites), `cave` a row of rock blobs (highlights in Sprites),
`hedge` a row of leafy blobs (leaf arcs in Sprites). Classic: flat ink with the Classic objects' hard 3 x 4 px drop
shadow. Sprites: a soft shadow along the sprites' light direction (`SHADOW_DIR`, as `sprites/shadows.ts`, drawn with
the shape far off the canvas so only its shadow lands), a bevel highlight on smooth bands, and more surface detail.

Review sheets (every kind, each look, k = 1 and 2, on a flat stone floor with the grid):
`docs/tasks/ME7/walls-{classic,sprites}-k{1,2}.png`. They were rendered in headless Chromium (Playwright, already a
dev dependency) from the painter bundled with the repo's esbuild; the script was a one-off and is not committed.

## Design choices (the plan leaves them open)

1. **A separate wall canvas, not walls in the terrain bitmap.** Keeps HD5's worker and dirty-rect logic as they are,
   repaints only the walls on a wall edit, and the crop to `wallBounds` keeps the extra backing store small.
2. Band 0.2 square; low wall 55 %; door leaf 62 % and jambs 115 % of the band.
3. An open door swings to the left as drawn (the same side convention as one-way walls), hinged at the first point.
4. Secret door for the GM: dashed band plus a violet centre line (violet is not used elsewhere on the map art).
5. One-way: chevrons point at the wall from the open side ("sight passes from here").
6. Uploaded image maps use the Classic look (clean ink over a picture).
7. Stone walls are lighter than the stone floor so they stand out on one.

## Tests

`tests/unit/walls-painter.test.ts` (recording context; jsdom has no canvas):

- **Acceptance, the visual snapshot**: for 13 cases (wall in each of 5 styles, door closed and open, window, GM secret
  door, revealed secret door, low wall, one-way left and right) the call log is pinned as a digest in Classic and
  Sprites at k = 1 and k = 2, and the k = 2 log is the k = 1 log with every length doubled (arc angles kept). Classic
  and Sprites differ for every kind.
- A player's unrevealed secret door is drawn exactly as a wall; the GM's is dashed with the violet line; a revealed
  one is a door, open or closed.
- A closed leaf lies along the run, an open one is swung north of an eastward run with its swing arc.
- One-way chevrons lie on the open side (left by default, right with `side: "right"`).
- Window glass, a narrower low wall, the style colours, an unknown style = default.
- Unknown kinds and degenerate runs are skipped; save/restore are balanced; `origin` shifts the picture; cells
  below 48 keep the fixed widths; `wallBounds` (margin, open door, empty).

Checks: eslint on the three changed files, `pnpm typecheck:web`, vitest (`--maxWorkers=2`) on
`walls-painter.test.ts` and `combat-map-paint-worker.test.ts`. No e2e was run (shared host load); the map canvas adds
an element only when the map has walls.

## Follow-ups

- ME6 needs no change for the draft: a draft layout reads the draft's walls. ME8 can pass `walls` for a preview.
- ME12 (phone) can reuse `paintWalls` if its canvas has the 2D-context API; otherwise port the table above.
- Fog: walls under unexplored fog are hidden by the fog layer as the terrain is. The wall canvas is not part of the
  HD5 pixel-equality e2e (it reads `combat-map-canvas` only).
- Optional e2e for ME13: a map with one run of each kind shows `combat-map-walls` with the map's `data-scale`.
