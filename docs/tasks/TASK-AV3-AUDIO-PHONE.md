# TASK AV3: the table's music on the phone

Plan `.omc/plans/audio-player-v2.yaml`, tracer AV3. Bead dcm-tpbk. Builds on AV1 (`TASK-AV1-AUDIO-LAYERS-SERVER.md`).
Status: Review. Covered by jest with a fake player; **no sound has been heard on a real device or simulator** (list below).

## What it adds

Every campaign member hears the table's music, its layers and the GM's one-shot sounds in the phone app, and sets
their own volume and mute. Playlists, play, pause, skip and stop stay on the website.

- `expo-audio` 58.0.10 (the version expo 58.0.20 lists in `bundledNativeModules.json`; approved by the user
  2026-12-29). It is a native module: **phones need a new development, preview and store build.** An older build shows
  the track as "(cannot play here)" and keeps working, because the module is loaded only when a sound first plays.
- Paths below are under `apps/mobile/`.
- `src/features/audio/mix.ts`: pure. What each channel should be doing (music, one channel per layered playlist),
  fades, position, one-shot rules, the label.
- `src/features/audio/table-player.ts`: carries it out with one expo-audio player per sounding track.
- `src/features/audio/use-table-player.ts`, `table-sound.tsx`: the hook and the row above the tab bar.
- `src/features/audio/listening.ts`: this phone's volume and mute, kept with expo-secure-store under `dh.sound`.
- Mounted once in `app/campaign/[campaignId]/_layout.tsx`, outside the Stack, so music survives moving between screens.

## Behaviour

- As on the website: position from the shared start time by the phone's own clock, moved only when more than 1.5 s off,
  loop for a repeating track, volume = own volume x the GM's track volume, fade in at a start or resume, pause at once,
  a one-shot once per `nonce` and only within 15 s.
- New: a stopped or replaced track fades out over its own playlist's fade while the next one fades in.
- The fade in starts when the file has loaded, not while it downloads.
- A track that is playing but fell out of step (a phone call, a slow network) is moved back, at most every 10 s.
- The row shows only while a track or layer plays: names, Mute, volume down and up in steps of 10%. It takes 44 pt of
  height above the tab bar and covers nothing. A failed query shows one line with Try again in its place.

## Decisions (not specified by the user)

- **Silent switch:** music plays with it on (`playsInSilentMode: true`). The app has its own mute.
- **Background:** no. Sound stops and the players are released when the app goes to the background (also while the
  camera or photo picker covers it on Android); in front again it starts where the table is by then. The iOS
  background audio mode and the Android media service are not added.
- **Other apps:** mixes with them (`mixWithOthers`), so a voice call with the table is not cut off. The person's own
  music app is therefore not paused either.
- **No microphone:** the config plugin's defaults ask for it; they are turned off. `expo config --type introspect`
  shows no `NSMicrophoneUsageDescription` and no `UIBackgroundModes`, and `RECORD_AUDIO` marked for removal.
- Default volume 60%, as on the website. Nothing sounds until the stored volume has been read.
- Muted tracks keep streaming silently, so unmute is in step at once.
- Headphones unplugged: the system pauses the sound. Mute and unmute, reopening the app, or the next track starts it.
- `QueryBoundary` got an optional `fallback`, so a failed player costs one line and not the full error screen.

## Known limits

- iOS has no decoder for some formats the website accepts (Ogg Vorbis, WebM): expected to show "(cannot play here)".
- The phone does not report track lengths: only the GM's web page does (AV2).
- A track past its end stays silent until the server or the GM's page moves the table on.

## Not tried on a device

- [ ] Any sound at all, on iOS and on Android: an uploaded file (Convex storage addresses have no file extension) and
      a linked one.
- [ ] A phone and the website side by side: within about 1.5 s of each other, also after joining in the middle.
- [ ] Fades and a crossfade sound smooth (volume is set every 50 ms from JavaScript); music with four layers.
- [ ] A repeating layer loops without an audible gap.
- [ ] Silent switch on (iOS), ringer off (Android): the music is heard.
- [ ] Home button, lock screen, notification shade, phone call, headphones unplugged: as described above.
- [ ] Beside a voice call and beside another music app.
- [ ] Ogg, WebM and FLAC on iOS.
- [ ] The row on a small phone (320 pt wide), with large text, and with VoiceOver and TalkBack.
- [ ] App Store review: expo-audio contains recording code though the app never records. If Apple asks for a microphone
      text, set `microphonePermission` in `app.config.ts`.

## Checks

`pnpm --filter @dualityheart/mobile run check`; tests in `apps/mobile/test/features/audio/` and `test/app-config.test.ts`.
