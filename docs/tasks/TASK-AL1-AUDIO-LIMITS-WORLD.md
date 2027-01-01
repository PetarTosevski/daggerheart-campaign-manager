# TASK AL1: audio upload limits, and the world map's playlist when combat ends

Plan `.omc/plans/answers-0101.yaml`, tracer AL1. Bead dcm-tpbk. Before it: `docs/tasks/TASK-AU1-AUDIO-SERVER.md`,
`docs/tasks/TASK-AU3-AUDIO-LINKS.md`. Tooling, not a game rule: no book page applies.

Status: limits built; the world playlist's automatic start is blocked (see "Open").

## Decisions (user, 2027-01-01)

| Topic | Decision |
| --- | --- |
| Upload limits | 100 MB per file, 2 GB per campaign (were 20 MB and 300 MB, an orchestrator default) |
| World map's playlist | "When the GM ends a live combat map, the world map's playlist starts by itself; the Play button stays too" |

## Limits

`MAX_AUDIO_FILE_BYTES` and `MAX_AUDIO_CAMPAIGN_BYTES` (`src/lib/domain/audio`). Every text that names them (the sound
dock, the two server refusals) is made from the constants by `audioSize`, which shows GB from 1 GB on.

- The size check after upload, the delete of a refused file and the rate limit (`uploadUrl`, 20 an hour) are unchanged.
- The campaign's total is still the sum over its tracks: a bounded read (at most 501 rows, `MAX_TRACKS` + 1).
- An uploaded file that is never added is removed by the daily orphan sweep, as before.

### Can 100 MB go through the upload path?

| Step | At 100 MB |
| --- | --- |
| Browser | One POST with the `File` as its body; the page never reads the file into memory. A track's length comes from the `<audio>` element |
| Convex upload URL | No size limit, but the POST times out after 2 minutes (docs.convex.dev/file-storage/upload-files): 100 MB needs about 7 Mbit/s up |
| `addFileTrack` | Reads only the file's metadata |
| Byte check (`convex/lib/files.ts` `checkUploadBytes`) | `ctx.storage.get` of the whole file in the Convex runtime, whose documented limit is 64 MiB of memory. Worked on the local backend at 1, 20, 50, 60, 64, 70 and 100 MB (files of fake audio were all removed). Not tried on a cloud deployment |

If the byte check fails in the cloud, the track stays and plays, but a large file that is not audio is not removed. The
fix is to read only the first 12 bytes (a `Range` request to the file's URL), in `convex/lib/files.ts`.

## World map's playlist

Built: `startPlaceMusic(ctx, campaignId, target)` in `convex/lib/audio.ts`, the former `startMapMusic` of
`convex/combatMaps.ts` for any place. `combatMaps.setLive` uses it, with the same behaviour as before; with `"world"` it
starts the world map's playlist under the same guards.

### Open

No mutation ends a live combat map. `combatMaps.setLive` swaps one live map for another, and deleting the live map makes
the oldest remaining one live. So nothing calls `startPlaceMusic(…, "world")` yet. What ends combat in the app is
`encounters.end` ("End encounter"); `combatScenes.end` and `scenes.end` ("End scene") end a scene, which may have had no
combat. All three are outside this tracer's files. To decide: which of them starts the playlist.

| Case | Behaviour, from the existing rules |
| --- | --- |
| Live map switched for another | `setLive` only looks at the new map's playlist; the world's never starts in between |
| Other music plays when combat ends | The world's playlist replaces it, as a map's does; a layered one starts beside it |
| The world's playlist already plays (also paused) | Not restarted, not resumed |
| No link, empty playlist, soundboard, full set of layers | Nothing changes |
| The live map is deleted | No music starts, as in AU3 |
| Undo | Setting a map live is neither logged nor undoable, and nor is its music. Undoing a scene end would leave the music as it is |

## Tests

- `tests/unit/audio/domain.test.ts`: the limits' texts; a file at the limit.
- `tests/convex/audio.test.ts`: files of 100 MB accepted, a larger one refused and deleted; a campaign filled to exactly
  2 GB refuses the next and deletes it. A refusal is a returned `{ ok: false, code: "INVALID" }`, not a throw (CF16).
- `tests/convex/audio-links.test.ts`: `startPlaceMusic` for the world: replaces, no restart, and each guard.
- `tests/e2e/audio-player.spec.ts`: the dock's text with the new numbers.
