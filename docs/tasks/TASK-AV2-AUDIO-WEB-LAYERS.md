# TASK AV2: music and sound player, second pass, web

Plan `.omc/plans/audio-player-v2.yaml`, tracer AV2. Bead dcm-tpbk. Builds on AU2 (`TASK-AU2-AUDIO-WEB.md`) and AV1.

## What changed

- **The player is plain code now** (`src/components/audio/table-player.ts`, class `TablePlayer`): one channel for the
  music, one per playing layer, short-lived elements for one-shots. The hook `useTableAudio` only creates it, hands it
  `audio.nowPlaying` and this device's volume from one effect, and passes two events on. The `<audio>` elements live in
  a hidden host element in the dock (`data-testid="table-audio"` for the music, `"layer-audio"` for a layer).
- **Fade out and crossfade.** A track that stops or is replaced fades out over its playlist's fade and is then removed,
  while the next one fades in beside it. A pause is immediate. With a fade of 0 the cut is immediate, as before.
- **Layers.** Each playing layer has its own element. The dock lists them under "Also playing"; the GM can stop each,
  stop the music alone, or stop everything. A playlist's "Plays alongside the music" switch makes it a layer
  (shown at once, rule 12; the server's answer takes over).
- **Track lengths.** When the GM's device loads a track whose length the server does not know, it reports it
  (`audio.setDuration`) from the element's `loadedmetadata` event. The server then moves the table on by itself
  (AV1). The GM's device still calls `audio.next` at a track's end, now with the start time, as the fallback.
  Neither call is made from an effect (rule 13).
- **The pill on the Combat Map.** The floating pill covered a control there. The map's app bar now has a sound button
  (`bar-button.tsx`, next to the Lorekeeper pill); with it on screen the dock shows no pill and opens under the bar.
  A small store (`dock-store.ts`) holds open or closed and whether the bar's button is on screen, as the Lorekeeper
  drawer's store does. On a phone (no app bar) and with the bar hidden for full screen, the round pill stays. The
  "Turn sound on" pill still shows everywhere, because the person must see it.

## Not done here

- Fades use the element's volume in 50 ms steps, not the Web Audio API.
- The phone HUD (under 760 px) keeps the round pill bottom-left; it was not moved.
- Listeners place a track by their own device clock, as in AU2.

## Checks

- `tests/unit/audio/table-player.test.ts`: fade in, crossfade, stop with and without a fade, pause, one element per
  layer, the length and end events.
- `tests/e2e/audio-player.spec.ts` (v1 flow, plus the reported length) and `tests/e2e/audio-layers.spec.ts` (a layer
  beside the music on a player's page, its stop, stop everything; the Combat Map's bar button and the phone's pill).
