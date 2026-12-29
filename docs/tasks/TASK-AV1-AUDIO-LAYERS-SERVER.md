# TASK AV1: music and sound player, second pass, server

Plan `.omc/plans/audio-player-v2.yaml`, tracer AV1. Bead dcm-tpbk. Builds on AU1 (`TASK-AU1-AUDIO-SERVER.md`).

## What it adds

- **Layers.** A playlist can be marked `layered` (`audio.updatePlaylist`, change `{ layered }`). A layered playlist
  plays on its own channel beside the music: one `audioLayers` row per playing layer, at most `MAX_LAYERS` (4) per
  campaign. Playlists that are not layered share the one music channel (`audioPlayback`) as before. Changing
  `layered` stops what the playlist plays.
- **Stop.** `audio.stop` takes an optional `playlistId`: with it, what plays from that playlist stops (the music when
  it is that playlist's, or its layer); without it, the music and every layer stop. Pause and resume act on the music.
- **Track lengths.** `audioTracks.durationMs` is reported by a GM's device (`audio.setDuration`, called from the audio
  element's `loadedmetadata` event) the first time it loads a track, and again only when it differs by more than a
  second.
- **The server's end-of-track timer.** Starting or resuming a track with a known length that does not repeat schedules
  `internal.audio.advance` for its end (`lib/audio:scheduleAdvance`). It moves the channel on to the next track with no
  GM page open. It does nothing when the track was paused, skipped, stopped or restarted since: it acts only for the
  same track with the same `startedAt`. Twelve hours after a GM last acted on a channel (`AUTO_ADVANCE_MS`) the timer
  stops the channel instead, so a forgotten playlist does not schedule functions for ever.
- **`audio.next`** takes an optional `fromStartedAt` and then acts only for that start. Two GM tabs reporting the same
  end no longer restart a one-track playlist twice.
- **`audio.nowPlaying`** returns `layers` (same shape as `track`), and each playing track carries `playlistId` and,
  when known, `durationMs`.
- A linked combat map's playlist does not restart when it already plays as a layer, and a layer past the cap does not
  fail Set live (`combatMaps.startMapMusic`).

## Not done here

- The web dock still plays only the music and does not report lengths: AV2.
- Clocks: listeners place a track by their own device clock against the server's `startedAt`, as in AU1.

## Checks

- `tests/convex/audio-layers.test.ts` (layers, the timer with fake timers, the stale-start guard), `tests/convex/audio.test.ts`,
  `tests/convex/audio-links.test.ts`, `tests/unit/audio/domain.test.ts`.
- `tests/convex/authz/audio.entries.ts` lists `audio.setDuration`. The purge (`convex/cleanup.ts`), the owner's export
  (`convex/adminExport.ts`) and the schema guard list `audioLayers`.
