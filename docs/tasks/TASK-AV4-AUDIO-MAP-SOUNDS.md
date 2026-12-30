# TASK AV4: sounds placed on a combat map

Plan `.omc/plans/audio-player-v2.yaml`, tracer AV4. Bead dcm-tpbk. Builds on AV1 (server) and AV2 (web player).

The user asked to "remove the limits of v1"; one of them was "sounds placed on the map are not built". Tooling, not a
game rule: no book page applies.

## Orchestrator's defaults (not user decisions)

- A sound is full at its centre and falls in a straight line to silence at its radius.
- A player hears with the nearest of their own PC tokens on the live map. The GM hears what the party hears: the
  nearest PC token of anyone.
- Walls do not muffle sound.
- A placed sound loops for as long as it is heard.
- Radius 6 squares when added (1 to 60), at most 12 sounds per map.

## What changed

- **Table `audioSpots`** (`convex/tables/audio.ts`): one row per placed sound. It goes with its map
  (`deleteMapChildren`), its track (`deleteTracks`, `detachAudioFile`) and its campaign (`convex/cleanup.ts`).
- **`convex/audioSpots.ts`**: `list`, `add`, `update` (one change at a time), `remove` for the GM; `heard` for every
  member. `heard` works the gain out on the server and leaves out a sound that is off, out of earshot or without a
  file, so a player's page never learns of one they cannot hear. Gains are in hundredths. The falloff itself is
  `spotGain` in `src/lib/domain/audio`.
- **Hearing** (`src/components/audio/table-player.ts`): one looping element per placed sound
  (`data-testid="spot-audio"`). It fades over 400 ms when it comes into earshot, leaves it, or changes volume as a
  token moves. There is no shared start time. The dock lists what is heard under "Near you on the map", and a player's
  dock shows while they hear one. It works on every campaign page, not only on the map.
- **The GM's side** (`src/components/combat-map/sounds/`): a "Map sounds" card in the Map tools drawer adds a track to
  the map on screen. Its marker is dragged (or moved with the arrow keys) and opens a box with volume, radius, on and
  off, and Remove. Markers show in Play only, lie under the tokens, and are hidden while the GM previews a player's
  view. Players never get them.
- `trackUrl` moved from `convex/audio.ts` to `convex/lib/audio.ts`.

## Known limits

- Publishing a draft that was resized on its left or top edge moves the tokens, not the placed sounds
  (`publishDraft` in `convex/lib/combatMapDraft.ts` is outside this tracer). A sound left outside a map that shrank
  counts as on its edge.
- Duplicating a map does not copy its sounds.
- A token standing on a marker covers it: move the token to reach the marker.
- On devices that do not let a page set an audio element's volume (iPhone and iPad browsers), a placed sound is either
  on or off; it does not get quieter with distance.
- The phone app does not play placed sounds.

## Checks

- `tests/unit/audio/spots.test.ts` (falloff, limits) and `table-player.test.ts` (one element per sound, the glide).
- `tests/convex/audio-spots.test.ts`: edits, limits and refusals; what a player and the GM hear; the deletes. The
  campaign's purge: `tests/convex/cleanup.test.ts`. Access: `tests/convex/authz/audio.entries.ts`.
- `tests/e2e/audio-spots.spec.ts`: the GM adds, drags, switches off and removes a sound; the player's page follows.
