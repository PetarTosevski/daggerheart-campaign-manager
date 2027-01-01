# TASK AU1: music and sound player, server

Plan `.omc/plans/audio-player.yaml`, tracer AU1. Bead dcm-tpbk. Tooling, not a game rule: no book page applies.

## What the user asked (2026-12-29)

A music and sound player, following Foundry's choices. Playlists attach to both the combat map and the world map.
Upload limits: no preference then ("IDK"); set on 2027-01-01. Phone app: yes, later.

## Decisions

| Topic | Decision | Source |
| --- | --- | --- |
| Who controls | The GM and co-GMs. Players read what plays (`audio.nowPlaying`) and nothing else | Foundry; user "follow Foundry" |
| Playlists | Up to 20 per campaign; mode sequential, shuffle or soundboard; fade 0 to 10 s | Foundry |
| Tracks | Up to 500 per campaign; name, volume (0 to 1), repeat, order | Foundry |
| Sources | Uploaded file, or a direct https link the server never fetches | Foundry |
| Upload limits | 100 MB per file, 2 GB per campaign; MP3, OGG, WAV, FLAC, M4A, WebM | user, 2027-01-01 (AL1) |
| Sync | One `audioPlayback` row per campaign holds the track and its start time; each device works out the position | design |
| Next track | `audio.next({ fromTrackId })` acts only while that track still plays, so two GM tabs never skip twice | design |
| Place links | `audioLinks`: "world" or a combat map id, one playlist each. AU3 and AL2 make them start music | user: "attach to both" |

Not built here: sounds placed on the map, layered playback, streaming services.

## Upload path (rule 10)

`audio.uploadUrl` (GM, rate limit `uploadUrl`) issues the URL. `audio.addFileTrack` takes only an unclaimed file, checks
the recorded type and size and the campaign's room, deletes a refused file and answers `{ ok: false }`, else claims it
(`files.kind = "audio"`). The byte check (`lib/files:checkUploadBytes`) reads the first 12 bytes and no more (AL2); a file that is not an audio
container is removed with its track, the music stops if it was playing, and the uploader gets a notice.

## Deletes

Removing a track or playlist deletes the uploaded files and stops music that came from them. The campaign purge
(`convex/cleanup.ts`) covers the four tables; uploaded audio goes with the campaign's `files`.

## Tests

- `tests/unit/audio/domain.test.ts`: type allowlist, byte sniffing, link cleaning, names, next track, position.
- `tests/convex/audio.test.ts`: playlists and tracks, uploads (type, size, campaign room, byte check), play/pause/resume/stop,
  next once per track, shuffle and soundboard, deletes, links, purge.
- `tests/convex/authz/audio.entries.ts`: every public function for anonymous, outsider, player, co-GM and GM.
