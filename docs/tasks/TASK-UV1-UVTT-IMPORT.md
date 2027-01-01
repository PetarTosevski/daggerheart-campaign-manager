# TASK-UV1-UVTT-IMPORT: combat maps from Universal VTT files

Plan `.omc/plans/uvtt-import.yaml`, tracer UV1. Bead dcm-p8b1. Status: Review.
User request 2026-12-29: the simplest of the gaps against other virtual tabletops; "plan it as a tracer and start
building". Tooling only: no game rule is added or changed.

## What a GM does

Combat map, Maps, "New map", "From a map file with walls (.dd2vtt, .uvtt)". The file is a Universal VTT export
(Dungeondraft and other map makers; also .df2vtt). A new map appears, made from the file's image, with the grid
lined up, the file's walls and doors on it and its lights as wall torches (UL1, UL2). A line under the Maps heading says
what came in, for example "Imported 34 walls, 6 doors and 12 wall torches."

## How it works

- `src/lib/domain/combat-map/uvtt.ts` (pure) reads the JSON: `resolution.map_size` and `pixels_per_grid`, the base64
  `image`, `line_of_sight` and `objects_line_of_sight` (walls), `portals` (doors; `closed: false` is an open door),
  `lights` (position and range). Points are moved by `map_origin`, clamped onto the map and rounded to 1/1000 square; a
  run of more than 64 points is cut into runs that share an end; a run with no length is dropped.
- The browser uploads the image through the existing map image path (`combatMaps.imageUploadUrl`, `attachImage`),
  sets the grid to the file's pixels per square (`combatMaps.setGrid`) and calls the new
  `combatMapWalls.importRuns` once with every run.
- `combatMapWalls.importRuns` (GM only) writes the published map, not a draft: the map was just made. It refuses a
  map that has a draft (`INVALID`), more runs than the map may hold (`COMBAT_WALL_LIMIT`, nothing added) and a bad
  run (`INVALID`).

## Limits

- Maps are at most 64 x 64 squares: a larger file is refused with its size in the message.
- A map holds at most 400 wall runs: every door is kept, then the longest walls; the summary says how many were left
  out.
- The image must fit 8 MB on the server. A larger one is re-encoded in the browser (WebP, then JPEG); if it still
  does not fit, the import is refused.
- Each light becomes a wall torch (`docs/tasks/TASK-UL1-UVTT-LIGHTS.md`) whose dim light reaches as far as the file's
  range and whose clear light reaches half of it (`docs/tasks/TASK-UL2-TORCH-REACH-IMAGE-OBJECTS.md`). Its colour,
  intensity and shadows are not imported.
- If the image is stored but the grid or walls fail, the image map stays and the summary says the walls were not
  imported.
- Every imported wall is the plain kind "wall" in the default style; windows, low walls and one-way walls do not
  exist in the file format.

## Tests

- `tests/unit/combat-map/uvtt.test.ts` (5): size, grid, walls, doors; origin and clamping; the 64-point cut; the
  400-run cap; refusals.
- `tests/convex/combat-map-uvtt.test.ts` (2): runs stored on the published map; refusals add nothing.
- `tests/convex/authz/combat-maps.entries.ts`: `importRuns`, GM only.
- `tests/e2e/combat-map-uvtt.spec.ts`: a file imported in the browser; a non-map file refused. Passed 2026-12-29.
- Not done: no real Dungeondraft export was tried (the test files are built by hand to the format), and the
  imported map was not looked at by eye.
