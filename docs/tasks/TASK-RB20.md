# TASK-RB20: Phone GM door tap

Status: Review. Bead dcm-kl31. Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB20 (follow-up of RB17,
`docs/tasks/TASK-RB17.md`).

## Behaviour

On the phone combat map the GM switches a door by tapping it, as the website's GM clicks a door on the map in Play.

- **Same tap as the player's**: `GmLiveMap` (`apps/mobile/src/features/combat-map/gm/gm-map.tsx`) calls RB17's
  `useDoorTaps` (now exported from `live-map.tsx`) and passes its handlers and its notice (`DoorNotice`, also exported)
  to `CombatMapStage`. Hit test, tap distance, finger slop, the optimistic swing and the error notice are RB17's.
- **Reach**: the GM toggles any door regardless of reach, as on the website. Nothing GM-specific is needed on the phone:
  `combatVision.doors` lists every door on the map to the GM (owner) with `reach: true`, and `combatVision.toggleDoor`
  skips the seen and reach checks for the GM (`convex/combatVision.ts`). The website's `useDoors` gives the GM every
  door in Play mode only; the phone's `GmLiveMap` is the Play map (the editor is its own map, `edit/edit-map.tsx`).
  An unrevealed secret door is a wall and is never listed, not even to the GM (ME4), so a tap on it does nothing.
- **Not while** the fog brush takes the drags (a brush tool on, no preview): the drag paints as before, a tap paints a
  stroke. **Not while** a PC preview is chosen (from the moment the GM picks the PC, also while it loads): the preview
  is the player's picture, so a tap does nothing there. In both cases `useDoorTaps(…, enabled = false)` gives no
  handlers; the doors query stays subscribed, so taps work again at once when the brush is off or the preview ends.
- Drags and pinches pan and zoom as before.

## Files

- `apps/mobile/src/features/combat-map/live-map.tsx`: `useDoorTaps` exported, with an `enabled` flag; the notice
  overlay is `DoorNotice` (exported); the `GmLiveMap` re-export is gone (it would make an import cycle with gm-map).
- `apps/mobile/src/features/combat-map/board.tsx`: imports `GmLiveMap` from `gm/gm-map` directly.
- `apps/mobile/src/features/combat-map/gm/gm-map.tsx`: the door taps when not brushing and not previewing; the notice.
- `apps/mobile/test/features/combat-gm/door-tap.test.tsx` (new).

## Tests

`combat-gm/door-tap.test.tsx`: the GM's taps on an open object door, a far object door and a wall door send
`toggleDoor` with the wanted state, no notice; a drag across a door switches nothing and pans the map (the door then
answers at its moved place, not its old one); with the fog brush on a tap paints fog and switches nothing; while a PC
preview shows taps switch nothing. A mutation check (dropping the preview guard) fails the preview test.

## Needs a device

As RB17: a stationary tap on a door switches it on iOS and Android; a short pan pans without switching.
