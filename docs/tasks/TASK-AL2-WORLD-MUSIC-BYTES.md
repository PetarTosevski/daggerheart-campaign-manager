# TASK AL2: world music when a scene ends, and a byte check that reads 12 bytes

Plan `.omc/plans/answers-0101.yaml`, tracer AL2. Bead dcm-tpbk. Before it: `docs/tasks/TASK-AL1-AUDIO-LIMITS-WORLD.md`,
whose two open points this closes. Tooling, not a game rule.

## Decisions (user, 2027-01-01)

| Topic | Decision |
| --- | --- |
| World map's playlist | "End encounter and End scene: any scene ending brings the world map's playlist back, whether or not there was a fight" |
| Large uploads | "Keep 100 MB / 2 GB, fix the check: change the type check to read only the file's first bytes so large files are still verified" |

## World music

`endScene` (`convex/combatScenes.ts`) calls `startPlaceMusic(ctx, campaignId, "world")`. The three ways a GM ends a scene
all run it: `encounters.end`, `combatScenes.end` (Combat Map, Encounter tab) and `scenes.end` (dashboard).

| Case | Behaviour |
| --- | --- |
| End scene with no effects, limits or areas to end | The playlist starts. The app keeps no "scene is running" state, so `ended: 0` means only that no sheet changed, as after a scene with no fight |
| End encounter on one that is not running | Refused (`ENCOUNTER_NOT_RUNNING`); no music |
| A retry with the same idempotency key | The stored result; the music is not started again |
| A new End scene while other music plays | The world's playlist replaces it |
| No link, empty playlist, soundboard, full layers, already playing or paused | Nothing changes (`startPlaceMusic`, as AL1 left it) |
| The session ends (`sessions.end`) | No music: it uses `endSceneAreas`, not `endScene` |
| Undo of the scene end | The sheets come back; the music stays, as for a map set live |

## Byte check

`checkUploadBytes` (`convex/lib/files.ts`) reads the longest prefix any kind needs: 12 bytes, for images and audio alike.

| Kind | Read |
| --- | --- |
| Audio (up to 100 MB) | `ctx.storage.getUrl`, then `fetch` with `Range: bytes=0-11`. The body is read as a stream until 12 bytes are there, then cancelled and the request aborted, so an answer that ignores Range is cut off too. No 2xx answer: read as an image is, because the check runs once and is not retried |
| Images (at most 8 MB) | The first chunk of `ctx.storage.get(id).stream()`, then cancel. No request, so nothing new can fail |

What is refused, deleted, retyped and noticed is unchanged. One whole read is left and is a copy, not a check: a
photo-import photo of another type is stored again under the right type (at most 3.5 MB, `PHOTO_MAX_BYTES`). The action
stays in the default runtime, which has `fetch` and streams.

### What is known about Range

| Source | Finding |
| --- | --- |
| docs.convex.dev (serve-files) | Says nothing about Range |
| Convex backend source, `crates/local_backend/src/storage.rs` `storage_get` (read 2027-01-02) | One range is served with 206, `Content-Range` and only those bytes; the S3 storage is asked for that range |
| Local backend | 206, `bytes 0-11/104857600`, 12 bytes. Through the real upload path: an audio file of 100 MB kept; HTML sent as audio at 100 MB, 65 MB and 2 KB removed; a 5-byte ID3 file kept; an empty map image removed. No fallback was logged |
| A cloud deployment | Not tried |

In the same source, `ctx.storage.get` in an action returns a Blob over a stream: JavaScript holds only the chunks it
reads, but the backend sends the action the whole file. So the old check did not hold a whole file in JavaScript
either, which fits AL1 seeing 100 MB work locally. The Range request spares the transfer as well.

## Tests

- `tests/convex/audio-links.test.ts`: each way to end a scene starts the playlist; each guard; retry; an encounter that is
  not running; session end; undo.
- `tests/convex/lane-u-upload-bytes.test.ts`: every upload path as before; 12 bytes asked for and no Blob read on a track
  recorded as 100 MB; Range ignored; bytes in pieces; the URL failing; an image's first chunk; an empty file; a retyped
  photo.
- `tests/e2e/audio-player.spec.ts`: the GM presses End scene on the dashboard; both pages play the world's playlist.

convex-test serves no storage URLs. `tests/convex/audio.test.ts` and `tests/convex/audio-spots.test.ts` run the audio check
without stubbing `fetch`: they send a real request to its made-up host (`some-deployment.convex.cloud`, answered 400) and
pass through the fallback. A stub there would take the network out.
