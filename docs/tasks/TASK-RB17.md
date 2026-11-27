# TASK-RB17: Phone door tap

Status: Review. Bead dcm-5rhs.26. Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB17. User answer D1
(`.omc/plans/overnight-questions.md`, answers 2026-11-14): "phone doors: Doors section AND tap the door on the map".

## Behaviour

On the phone combat map a player switches a door by tapping it, as well as from the Doors section in combat actions.

- **Same switch**: both use `useDoorSwitch` (`apps/mobile/src/features/combat-map/play/use-door-switch.ts`): the doors
  `combatVision.doors` lists for the live map (object doors and doors in drawn walls; an unrevealed secret door is a wall
  and never listed), their names (`doorEntries`), and `toggle`, which sends `combatVision.toggleDoor` with the wanted
  state. The server decides reach (Melee of a character who has seen the door); the phone only reads `reach`.
- **Optimistic**: `applyDoorOpen` (doors.ts) now also patches the door object in the cached `combatMaps.live` /
  `combatMaps.get` layouts (closed = no `open` field), as the website's `patchDoor` does, besides the doors list and the
  wall runs. A painted object door therefore swings at once too, from the map and from the section.
- **Hit test** (`doorAt`, doors.ts): an object door is hit on the website's door button footprint
  (`max(0.9, r * 1.2)` squares across, centred on the object, `vision-layer.tsx`); a wall door anywhere along its run. A
  finger slop of 22 screen points at the current zoom (half a 44 pt target), at most 1 square, widens both. Of two doors
  in range the nearer wins.
- **Gestures**: the tap is read from the map's existing pan gesture (`onDragEnd` with travel under 8 points, as the map
  editor's taps). Drags and pinches pan and zoom as before; a tap that lands on no listed door does nothing. Tokens on
  the phone map take no taps (the token layer is `pointerEvents="none"`; token actions are in the dock), so nothing else
  competes for a tap.
- **Out of reach**: not switched, and a notice over the bottom of the map says "Door 2: out of reach. Move next to it."
  for 3 s (the section's chip is disabled with "out of reach"; "Move next to it" is the website's note). A failed switch
  shows the error message the same way. Offline (writes off) a tap does nothing, as the section's chips are disabled.

## GM

The website's GM can click doors on the map in Play mode (`useDoors` gives the GM every door). The phone GM's map is
`gm/gm-map.tsx`, which is outside this tracer's `owns`, so the GM's tap is **not** wired here. It is one prop away:
`useDoorTaps` lives in `live-map.tsx`; `GmLiveMap` would call it (not while the fog brush owns the drags or a preview
is shown) and pass its `handlers` and notice to `CombatMapStage`. Follow-up needed.

## Files

- `apps/mobile/src/features/combat-map/doors.ts`: `doorAt`, `doorSlop`, `DOOR_TOUCH_PT`, `DOOR_SLOP_MAX`; `applyDoorOpen`
  patches the live layout's door object.
- `apps/mobile/src/features/combat-map/play/use-door-switch.ts` (new): the shared switch.
- `apps/mobile/src/features/combat-map/play/doors-panel.tsx`: uses `useDoorSwitch`; unchanged UI.
- `apps/mobile/src/features/combat-map/live-map.tsx`: `useDoorTaps` on the player's map, the notice overlay.
- `apps/mobile/test/features/combat-play/door-tap.test.tsx` (new).

## Tests

`door-tap.test.tsx`: a tap on a reachable object door and on a wall door sends `toggleDoor` with the wanted state; a
tap on an out-of-reach door sends nothing and shows the notice; a tap away from doors, a drag across a door and an
offline tap send nothing; the Doors section on the same screen still switches; `doorAt` footprint, wall run, slop and
nearer-wins; `doorSlop`; `applyDoorOpen` swings the live layout's door object and the doors list. The phone test
harness has no optimistic store, so the optimistic update is tested on a fake store (as `combat-walls/draft.test.tsx`).

## Needs a device

- The tap rides on the pan gesture's `onEnd` (as the editor's taps). Check on iOS and Android that a stationary tap on a
  door switches it (no pan activation needed) and that a short pan still pans without switching.
- Check the notice's place and size over the map at phone width.
