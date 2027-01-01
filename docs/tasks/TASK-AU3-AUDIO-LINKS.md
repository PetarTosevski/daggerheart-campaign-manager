# TASK AU3: music attached to places

Plan `.omc/plans/audio-player.yaml`, tracer AU3. Bead dcm-tpbk. Server tables: `docs/tasks/TASK-AU1-AUDIO-SERVER.md`.

User (2026-12-29): "It can attach to both the combat & world map."

| Place | How the GM attaches | When it plays |
| --- | --- | --- |
| A combat map | "♪" picker on the map's row in the Maps panel | When the GM presses Set live on that map (`combatMaps.setLive`) |
| The world map | "♪" picker in the world map's toolbar | When the GM ends an encounter or a scene, or presses the Play button next to it |

User (2027-01-01): any scene ending brings the world map's playlist back, whether or not there was a fight. Built in
`docs/tasks/TASK-AL2-WORLD-MUSIC-BYTES.md`; before that the world's playlist started only with its Play button.

Rules of `setLive`, and of a scene's end for the world map:

- No playlist attached: the music is left alone (it is not stopped).
- The attached playlist is the one already playing: it is not restarted.
- Empty playlist, soundboard, or a layer when the most layers already play: nothing starts.
- Another playlist is playing: the place's playlist replaces it.

A map picked as live because the live one was deleted does not start music. Deleting a map deletes its link; the
playlist stays. A soundboard cannot be picked as a place's music. The picker shows only when the campaign has a playlist.

## Tests

- `tests/convex/audio-links.test.ts`: the rules above, for a map and for a scene's end, and the link going with a deleted map.
