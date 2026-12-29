# TASK AU2: music and sound player, web

Plan `.omc/plans/audio-player.yaml`, tracer AU2. Bead dcm-tpbk. Server: `docs/tasks/TASK-AU1-AUDIO-SERVER.md`.

## What it is

A sound dock on every campaign page (`src/components/audio/sound-dock.tsx`, mounted by the campaign layout next to
the Lorekeeper drawer): a pill bottom-left, a panel above it.

| Who | Sees |
| --- | --- |
| Player | The pill only while music plays (or the browser held a sound back). Panel: track, playlist, "My volume", Mute |
| GM / co-GM | The pill always. Panel: the same, plus Pause / Resume, Next track, Stop and the playlists |

The GM's playlists (`gm-library.tsx`, its own chunk): new playlist, mode (In order, Shuffled, Soundboard), Play, add a
link, upload files, per-track volume, repeat, move up or down, remove, delete playlist (two clicks). Upload room used
is shown.

## How it plays

- `use-table-audio.ts` keeps one `<audio>` element in step with `audio.nowPlaying`: source, position (from the shared
  start time, by this device's clock), pause, loop, and volume (GM's track volume x this device's volume, fade in).
- This device's volume and mute are in localStorage (`listening.ts`), not on the account.
- A browser that refuses to start sound before a click: the pill turns into "Turn sound on".
- When a track ends, the GM's page calls `audio.next({ fromTrackId })` from the element's `ended` event (never from an
  effect, rule 13). With no GM page open the music stops at the end of the track.
- One-shots (soundboard) play once per `nonce`, and only when fired in the last 15 s.

## Limits of this version

- Fade in only; a stopped or replaced track cuts.
- Position follows each device's clock; two devices can be a second or two apart.
- A full page load restarts the element (the music picks up at the right position after it).
- On the Combat Map the pill is a round icon bottom-left; it can sit over the left column's last control.

## Tests

- `tests/e2e/audio-player.spec.ts`: GM makes a playlist, adds a linked track and plays it; the player's open page
  shows it and loads the same file; the track's end moves the table on; pause and stop reach the player.
