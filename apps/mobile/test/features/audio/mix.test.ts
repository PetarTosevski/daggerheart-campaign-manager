import { describe, expect, test } from "@jest/globals";

import {
  aim,
  gainAt,
  hasDrifted,
  isFading,
  isShotDue,
  MUSIC,
  needsSeek,
  playingLabel,
  SILENCE,
  sweep,
  tune,
  voiceLoaded,
  volumeAt,
  type Mix,
  type NowPlaying,
} from "../../../src/features/audio/mix";
import { playing, T0, table } from "./fixtures";

/** The mix after `now` arrived and every player loaded at once. */
function heard(mix: Mix, now: NowPlaying, at: number): Mix {
  let next = tune(mix, now, at);
  for (const voice of next.voices) next = voiceLoaded(next, voice.id, at);
  return next;
}

const summary = (mix: Mix, at: number) => mix.voices.map((v) => [v.channel, v.track.trackId, v.leaving, gainAt(v, at)]);

describe("tune", () => {
  test("the music and each layer get a channel of their own; a track without a file is silence", () => {
    const now = table({ track: playing("a"), layers: [playing("rain"), playing("gone", { url: null })] });
    expect(tune(SILENCE, now, T0).voices.map((v) => v.channel)).toEqual([MUSIC, "list-rain"]);
  });

  test("a voice is silent until its player loads, then fades in over the playlist's fade", () => {
    const waiting = tune(SILENCE, table({ track: playing("a") }), T0);
    expect(gainAt(waiting.voices[0], T0 + 5000)).toBe(0);
    const mix = voiceLoaded(waiting, waiting.voices[0].id, T0 + 5000);
    expect(gainAt(mix.voices[0], T0 + 5500)).toBe(0.5);
    expect(gainAt(mix.voices[0], T0 + 6000)).toBe(1);
    expect([isFading(mix, T0 + 5999), isFading(mix, T0 + 6000)]).toEqual([true, false]);
  });

  test("a replaced track fades out from where it was while the next one fades in", () => {
    const first = heard(SILENCE, table({ track: playing("a") }), T0);
    const at = T0 + 500;
    const both = heard(first, table({ track: playing("b", { startedAt: at }) }), at);
    expect(summary(both, at)).toEqual([[MUSIC, "a", true, 0.5], [MUSIC, "b", false, 0]]);
    expect(summary(both, at + 500)).toEqual([[MUSIC, "a", true, 0.25], [MUSIC, "b", false, 0.5]]);
    expect(summary(sweep(both, at + 1000), at + 1000)).toEqual([[MUSIC, "b", false, 1]]);
  });

  test("stopping one layer fades it out and leaves the rest alone", () => {
    const mix = heard(SILENCE, table({ track: playing("a"), layers: [playing("rain"), playing("crowd")] }), T0);
    const at = T0 + 4000;
    const next = tune(mix, table({ track: playing("a"), layers: [playing("crowd")] }), at);
    expect(summary(next, at)).toEqual([[MUSIC, "a", false, 1], ["list-rain", "rain", true, 1], ["list-crowd", "crowd", false, 1]]);
  });

  test("a stopped track that is paused, not loaded or has no fade ends at once", () => {
    const paused = heard(SILENCE, table({ track: playing("a", { pausedAt: 10 }) }), T0);
    expect(tune(paused, table(), T0 + 5000).voices).toEqual([]);
    expect(tune(tune(SILENCE, table({ track: playing("a") }), T0), table(), T0 + 5000).voices).toEqual([]);
    const cut = heard(SILENCE, table({ track: playing("a", { fadeMs: 0 }) }), T0);
    expect(tune(cut, table(), T0 + 5000).voices).toEqual([]);
  });

  test("a restart or a resume keeps the player and fades in again; a pause or a volume change does not", () => {
    const mix = heard(SILENCE, table({ track: playing("a") }), T0);
    const at = T0 + 5000;
    const gain = (fields: Parameters<typeof playing>[1], from = mix) => {
      const next = tune(from, table({ track: playing("a", fields) }), at);
      expect(next.voices.map((v) => v.id)).toEqual([mix.voices[0].id]);
      return gainAt(next.voices[0], at);
    };
    expect(gain({ startedAt: at })).toBe(0);
    expect(gain({ volume: 0.2 })).toBe(1);
    expect(gain({ pausedAt: 5000 })).toBe(1);
    const paused = tune(mix, table({ track: playing("a", { pausedAt: 5000 }) }), at);
    expect(gain({ startedAt: at - 5000 }, paused)).toBe(0);
  });
});

test("the volume is this device's, times the GM's, times the fade", () => {
  const mix = heard(SILENCE, table({ track: playing("a", { volume: 0.5 }) }), T0);
  expect(volumeAt(mix.voices[0], 0.6, T0 + 500)).toBeCloseTo(0.15);
  expect(volumeAt(mix.voices[0], 0.6, T0 + 1000)).toBeCloseTo(0.3);
  expect(volumeAt(mix.voices[0], 0, T0 + 1000)).toBe(0);
});

test("aim: the shared start time gives the position; it wraps on repeat and stops at the end otherwise", () => {
  expect(aim(playing("a"), T0 + 30_000, 100)).toEqual({ play: true, position: 30 });
  expect(aim(playing("a", { repeat: true }), T0 + 230_000, 100)).toEqual({ play: true, position: 30 });
  expect(aim(playing("a"), T0 + 230_000, 100).play).toBe(false);
  expect(aim(playing("a", { durationMs: 100_000 }), T0 + 230_000, 0).play).toBe(false);
  expect(aim(playing("a"), T0 + 230_000, 0)).toEqual({ play: true, position: 230 });
  expect(aim(playing("a", { pausedAt: 12_000 }), T0 + 230_000, 100)).toEqual({ play: false, position: 12 });
});

test("a player is moved only when more than 1.5 s off, or when it stands at its end", () => {
  expect([needsSeek(10, 11.4, 100), needsSeek(10, 11.6, 100)]).toEqual([false, true]);
  expect([needsSeek(1, 0, 1), needsSeek(1, 0, 60)]).toEqual([true, false]);
});

test("around a repeating track's end the player has not drifted", () => {
  expect(hasDrifted(99.8, 0.2, 100, true)).toBe(false);
  expect(hasDrifted(99.8, 0.2, 100, false)).toBe(true);
  expect(hasDrifted(50, 40, 100, true)).toBe(true);
});

test("a one-shot plays once per nonce, and only in its first 15 seconds", () => {
  const shot = { url: "https://files.example/s", volume: 1, at: T0, nonce: 3 };
  expect(isShotDue(shot, 2, T0 + 14_999)).toBe(true);
  expect(isShotDue(shot, 3, T0)).toBe(false);
  expect(isShotDue(shot, null, T0 + 15_000)).toBe(false);
});

test("the label names the music and the layers, and says what is paused or cannot play", () => {
  expect(playingLabel(table(), new Set())).toBeNull();
  const now = table({ track: playing("a", { pausedAt: 1 }), layers: [playing("rain"), playing("crowd")] });
  expect(playingLabel(now, new Set(["crowd"]))).toBe("Track a (paused) · Track rain · Track crowd (cannot play here)");
});
