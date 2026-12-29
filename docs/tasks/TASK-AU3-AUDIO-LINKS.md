# TASK AU3: music attached to places

Plan `.omc/plans/audio-player.yaml`, tracer AU3. Bead dcm-tpbk. Server tables: `docs/tasks/TASK-AU1-AUDIO-SERVER.md`.

User (2026-12-29): "It can attach to both the combat & world map."

| Place | How the GM attaches | When it plays |
| --- | --- | --- |
| A combat map | "♪" picker on the map's row in the Maps panel | When the GM presses Set live on that map (`combatMaps.setLive`) |
| The world map | "♪" picker in the world map's toolbar | When the GM presses the Play button next to it |

ORCHESTRATOR READING: the app has no moment at which the table "switches to the world map", so the world map's
playlist does not start by itself. To confirm with the user.

Rules of `setLive`:

- No playlist attached: the music is left alone (it is not stopped).
- The attached playlist is the one already playing: it is not restarted.
- Empty playlist or soundboard: nothing starts.
- Another playlist is playing: the map's playlist replaces it.

A map picked as live because the live one was deleted does not start music. Deleting a map deletes its link; the
playlist stays. A soundboard cannot be picked as a place's music. The picker shows only when the campaign has a playlist.

## Tests

- `tests/convex/audio-links.test.ts`: the four rules above and the link going with a deleted map.
