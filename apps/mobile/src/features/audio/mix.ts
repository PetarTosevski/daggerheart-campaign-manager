import type { FunctionReturnType } from "convex/server";

import { trackPosition } from "../../../../../src/lib/domain/audio";
import type { api } from "../../convex";

/*
 * What each channel of the table's sound should be doing on this phone (plan audio-player-v2 AV3): pure, so it is
 * tested without a player. `table-player.ts` carries it out with expo-audio. The same behaviour as the website's
 * `src/components/audio/use-table-audio.ts`.
 */

export type NowPlaying = FunctionReturnType<typeof api.audio.nowPlaying>;
export type Playing = NonNullable<NowPlaying["track"]>;
export type Shot = NonNullable<NowPlaying["shot"]>;

/** A one-shot older than this is not played (the app was opened after the sound was fired). */
export const SHOT_FRESH_MS = 15_000;
/** A player is moved only when it is further than this from where the table is, so small drifts do not stutter. */
export const DRIFT_SECONDS = 1.5;
/** Closer to its end than this, a player counts as finished: it must be moved to play again. */
const END_SECONDS = 0.1;

type Fade = { from: number; to: 0 | 1; at: number; ms: number };

/** One track sounding (or about to) on a channel. A channel has two while one track fades into the next. */
export type Voice = {
  id: number;
  /** "music", or the playlist's id for a layer. */
  channel: string;
  track: Playing;
  /** Null until its player has loaded: silent, and the fade in has not begun. */
  fade: Fade | null;
  /** Stopped or replaced: it fades out where it is, and `sweep` removes it. */
  leaving: boolean;
};

export type Mix = { voices: readonly Voice[]; nextId: number };

export const SILENCE: Mix = { voices: [], nextId: 1 };

export const MUSIC = "music";

const fadeDone = (fade: Fade, at: number) => at - fade.at >= fade.ms;

/** The voice's part of its full volume (0 to 1) at `at` (ms). */
export function gainAt(voice: Voice, at: number): number {
  const { fade } = voice;
  if (fade === null) return 0;
  if (fadeDone(fade, at)) return fade.to;
  return fade.from + (fade.to - fade.from) * Math.max(0, (at - fade.at) / fade.ms);
}

/** The volume its player gets: this device's own volume, times the GM's for the track, times the fade. */
export function volumeAt(voice: Voice, own: number, at: number): number {
  return Math.min(1, Math.max(0, own * voice.track.volume * gainAt(voice, at)));
}

/** What the table plays, by channel. A track whose file is gone (`url` null) is silence. */
function channelsOf(now: NowPlaying): Map<string, Playing> {
  const channels = new Map<string, Playing>();
  if (now.track !== null && now.track.url !== null) channels.set(MUSIC, now.track);
  for (const layer of now.layers) if (layer.url !== null) channels.set(layer.playlistId, layer);
  return channels;
}

/** The voice on its way out, or null when there is nothing to fade (not loaded, paused, already silent, no fade). */
function leave(voice: Voice, at: number): Voice | null {
  const from = gainAt(voice, at);
  if (voice.track.pausedAt !== undefined || from <= 0 || voice.track.fadeMs <= 0) return null;
  return { ...voice, leaving: true, fade: { from, to: 0, at, ms: voice.track.fadeMs } };
}

/** The same track with the table's newest word on it. A new start (or a resume) fades in again; a pause is immediate. */
function follow(voice: Voice, track: Playing, at: number): Voice {
  const started = track.pausedAt === undefined && (track.startedAt !== voice.track.startedAt || voice.track.pausedAt !== undefined);
  return { ...voice, track, fade: started && voice.fade !== null ? { from: 0, to: 1, at, ms: track.fadeMs } : voice.fade };
}

/** The mix after the table's sound changed to `now`: tracks that stopped or were replaced leave, new ones come in. */
export function tune(mix: Mix, now: NowPlaying, at: number): Mix {
  const wanted = channelsOf(now);
  const voices: Voice[] = [];
  for (const voice of mix.voices) {
    const track = wanted.get(voice.channel);
    if (voice.leaving) voices.push(voice);
    else if (track?.trackId === voice.track.trackId) {
      wanted.delete(voice.channel);
      voices.push(follow(voice, track, at));
    } else {
      const last = leave(voice, at);
      if (last !== null) voices.push(last);
    }
  }
  let nextId = mix.nextId;
  for (const [channel, track] of wanted) voices.push({ id: nextId++, channel, track, fade: null, leaving: false });
  return { voices, nextId };
}

/** The voice's player has loaded: its fade in begins now, not while it was still downloading. */
export function voiceLoaded(mix: Mix, id: number, at: number): Mix {
  return { ...mix, voices: mix.voices.map((v) => (v.id === id && v.fade === null ? { ...v, fade: { from: 0, to: 1, at, ms: v.track.fadeMs } } : v)) };
}

export function dropVoice(mix: Mix, id: number): Mix {
  return { ...mix, voices: mix.voices.filter((v) => v.id !== id) };
}

/** Without the voices whose fade out is over. */
export function sweep(mix: Mix, at: number): Mix {
  const voices = mix.voices.filter((v) => !(v.leaving && (v.fade === null || fadeDone(v.fade, at))));
  return voices.length === mix.voices.length ? mix : { ...mix, voices };
}

/** Whether any volume is still changing. */
export function isFading(mix: Mix, at: number): boolean {
  return mix.voices.some((v) => v.fade !== null && !fadeDone(v.fade, at));
}

/**
 * Whether the track sounds now and at which second. `play` is false while paused and once a track that does not repeat
 * is over (the table has not moved on yet). `duration` in seconds, 0 when the player does not know it.
 */
export function aim(track: Playing, now: number, duration: number): { play: boolean; position: number } {
  const length = duration > 0 ? duration : (track.durationMs ?? 0) / 1000;
  const position = trackPosition(track, now, track.repeat, length);
  const over = !track.repeat && length > 0 && position >= length;
  return { play: track.pausedAt === undefined && !over, position };
}

/** Whether a player at `current` seconds has to be moved to `position` before it plays on. */
export function needsSeek(current: number, position: number, duration: number): boolean {
  return Math.abs(current - position) > DRIFT_SECONDS || (duration > 0 && current >= duration - END_SECONDS && position < current);
}

/** Whether a player that is playing has fallen out of step. Around a repeating track's end the two are not far apart. */
export function hasDrifted(current: number, position: number, duration: number, repeat: boolean): boolean {
  const apart = Math.abs(current - position);
  return (repeat && duration > 0 ? Math.min(apart, Math.abs(duration - apart)) : apart) > DRIFT_SECONDS;
}

/** Whether a one-shot is new to this device and recent enough to play. */
export function isShotDue(shot: Shot, lastNonce: number | null, now: number): boolean {
  return shot.nonce !== lastNonce && now - shot.at < SHOT_FRESH_MS;
}

/** What the control says plays: the music's name, then the layers'. Null when nothing does. */
export function playingLabel(now: NowPlaying, failed: ReadonlySet<string>): string | null {
  const tracks = [...(now.track === null ? [] : [now.track]), ...now.layers];
  if (tracks.length === 0) return null;
  return tracks
    .map((t) => (t.url === null || failed.has(t.trackId) ? `${t.name} (cannot play here)` : t.pausedAt === undefined ? t.name : `${t.name} (paused)`))
    .join(" · ");
}
