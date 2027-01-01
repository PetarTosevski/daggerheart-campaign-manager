# TASK-UL1: Universal VTT lights become wall torches

Plan `.omc/plans/answers-0101.yaml`, tracer UL1 (wave 1). Bead dcm-p8b1. Status: Review.
User decision 2027-01-01 (multiple choice): "Wall torch object: each file light becomes one of the app's existing light
objects (a wall torch) at that position, with the file's range. A torch is drawn on top of the map image."
Follows `docs/tasks/TASK-UV1-UVTT-IMPORT.md`, whose lines saying lights are not imported no longer hold.

## Open: the torch is not drawn on an image map

The user expects the torch on top of the map image, and it is **not shown yet**. An imported map is an image map, and
the app draws no objects on those: `paintImage` in `src/components/combat-map/map-view/map-canvas.tsx` paints the image
and the grid only (drawn walls have their own canvas). The torch is stored and lights the map at night, but nobody sees
its picture. Found by the e2e spec: a screenshot of the imported map shows no torch.

Both files it needs are outside this tracer: `src/lib/combat-map/painter.ts` has to offer painting the objects without
the terrain (today `paintMapRect` does both, and `paintObject` is private), and `map-canvas.tsx` has to call it after the
image, repainting when an object changes. The editor also hides its Objects tool on an image map
(`src/components/combat-map/editor/editor-state.tsx`, `edit-tools-panel.tsx`), so a GM cannot add a torch there by hand;
by the code, its Select tool can still pick one.

## Open: the file's range is not applied

An imported torch has the app's standard wall torch reach, **clear to 6 squares (Close), dim to 12 (Far)**, whatever
the file says. The app has no radius per light:

- A light's reach is fixed by its kind: `MAP_LIGHT_REACH` and `mapLightReach` in `src/lib/domain/combat-map/light.ts`
  (wall torch 6/12, campfire 12/24, faint glow 1/3).
- An object's `r` is the size of its drawing (0.3 to 4 squares). Vision does not use it as a light radius.
- An object's `light` field picks one of those presets, and for sprite objects only.

The file's `range` is one number in squares: the format says "All positions and sizes are in the unit of 'Squares'"
(https://arkenforge.com/universal-vtt-files/). `parseUvtt` reads it (`UvttLight.range`) and the import does not send
it. A light with range 4 therefore lights more here than in the file, one with range 20 less.

To apply it, the user has to decide how one range becomes the app's two bands (clear and dim), and the limits. Then:

- `convex/lib/validators/combatMaps.ts` (`combatObjectFields`): a new optional reach field; the `combatMapObjects` table
  takes it from there. Optional, so no migration.
- `src/lib/domain/combat-map/light.ts`: `LightSubject` and `mapLightReach` read it before the kind's reach; the object
  shape the vision engine takes carries it.
- `convex/lib/combatVision.ts`, `visionObjectsWith`: passes it from the stored object to the engine.
- `convex/combatMaps.ts` (`objectViewValidator` and the layout read) and `restoreObject` in `convex/combatMapEdit.ts`
  list their fields one by one, so each needs it. Draft copy and publish (`convex/lib/combatMapDraft.ts`) copy every
  field and need nothing.
- `combatMapWalls.importRuns` takes `range` with each light. An editor control for it would be separate work.

## What a GM sees

After an import: "Imported 34 walls, 6 doors and 12 wall torches." Without lights: "Imported 34 walls and 6 doors."
Added when they apply: "3 lights were left out: a map holds at most 300 objects." and "1 light in the file had no usable
position."

## How it works

- `parseUvtt` moves each light by `map_origin`, clamps it onto the map and rounds it to 1/1000 square, as wall points.
  It keeps the first 300 in the file's order and counts the rest, and counts lights without a position.
- `combatMapWalls.importRuns` takes an optional `lights` list next to `runs` and writes both in one mutation, on the
  published map. Each light is a `walltorch` of the editor's size (0.6), lit, not snapped to half squares as a click is.
- The server enforces the object cap (`MAX_COMBAT_OBJECTS`, 300): it adds torches while there is room and returns
  `torches`. Lights over the cap never fail the import.

## Not imported

A light's range (above), colour, intensity and shadows. The file's ambient light (`environment`) is not read.

## Tests

- `tests/unit/combat-map/uvtt.test.ts`: origin, clamping, rounding, range, unusable lights, the 300 cap.
- `tests/convex/combat-map-uvtt.test.ts`: torches stored on the published map; the cap; a bad position adds nothing; at
  night, on an image map, an imported torch gives the same view as a hand-placed one.
- `tests/e2e/combat-map-uvtt.spec.ts`: the message and the stored torch.
- Not done: nothing checks that the torch is visible (it is not, see above), and no real Dungeondraft export was tried; every test file is made by hand to the format.
