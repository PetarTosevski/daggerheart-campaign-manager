import type { FunctionReturnType } from "convex/server";

import { trackPosition } from "@/lib/domain/audio";

import type { api } from "../../../convex/_generated/api";
import type { Listening } from "./listening";

/*
 * Plays what the table hears on this device (plan audio-player-v2 AV2; docs/tasks/TASK-AV2-AUDIO-WEB-LAYERS.md). Plain
 * code, no React: `<audio>` elements are an outside system, and a track that is fading out must outlive the render
 * that replaced it. `TablePlayer.sync` is given `audio.nowPlaying` and this device's volume and brings the elements
 * in step: one channel for the music, one per playing layer, and short-lived elements for one-shots.
 *
 * A channel's track that stops or is replaced fades out over its playlist's fade while the next one fades in (a
 * crossfade); a pause is immediate. Each element is placed by the shared start time and this device's clock.
 *
 * Sounds placed on the live combat map (AV4) are a third input, `audioSpots.heard`: one channel per placed sound, which
 * loops from wherever it started on this device (no shared start time) and glides to its new volume as a token moves.
 */

export type NowPlaying = FunctionReturnType<typeof api.audio.nowPlaying>;
export type Playing = NonNullable<NowPlaying["track"]>;
export type HeardSpot = FunctionReturnType<typeof api.audioSpots.heard>[number];

/** What a channel needs of a track. Without `startedAt` the track runs freely from where this device started it. */
type Sound = Pick<Playing, "trackId" | "url" | "volume" | "repeat" | "fadeMs" | "pausedAt"> & { startedAt?: number };

/** A one-shot older than this is not played (a page opened after the sound was fired). */
const SHOT_FRESH_MS = 15_000;
/** An element is moved only when it is further than this from where the table is, so small drifts do not stutter. */
const DRIFT_SECONDS = 1.5;
/** How often a fade changes the volume. */
const FADE_STEP_MS = 50;
/** The fade of a sound placed on the map, coming into earshot, leaving it or changing its volume. */
export const SPOT_FADE_MS = 400;

export type PlayerEvents = {
  /** The browser refused to start sound before the person touched the page. */
  blocked: () => void;
  /** A track started on this device (sound is allowed). */
  started: () => void;
  /** A track that does not repeat reached its end on this device. */
  ended: (track: Playing) => void;
  /** This device learned a track's length (seconds to ms done here). */
  duration: (track: Playing, durationMs: number) => void;
  /** This device could not load or decode a track. */
  failed: (trackId: string) => void;
};

/** What a channel reports of its own track. */
type ChannelEvents<T extends Sound> = Pick<PlayerEvents, "blocked" | "started" | "failed"> & {
  ended: (track: T) => void;
  duration: (track: T, durationMs: number) => void;
};

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** One playing element of a channel. */
type Voice<T extends Sound> = {
  el: HTMLAudioElement;
  track: T;
  /** `performance.now()` at the (re)start the fade in counts from. */
  fadeFrom: number;
  /** The volume the running fade counts from. */
  from: number;
  /** The volume when no fade is running: this device's own times the GM's for the track. */
  target: number;
  timer: number | null;
  off: () => void;
};

/** Fades an element out and removes it. */
function fadeOut(voice: Voice<Sound>): void {
  const { el } = voice;
  if (voice.timer !== null) window.clearInterval(voice.timer);
  voice.off();
  const from = el.volume;
  const ms = voice.track.fadeMs;
  const done = () => {
    el.pause();
    el.removeAttribute("src");
    el.load();
    el.remove();
  };
  if (ms <= 0 || from <= 0 || el.paused) {
    done();
    return;
  }
  el.dataset.fading = "out";
  const start = performance.now();
  const timer = window.setInterval(() => {
    const part = (performance.now() - start) / ms;
    if (part >= 1) {
      window.clearInterval(timer);
      done();
    } else el.volume = clamp(from * (1 - part));
  }, FADE_STEP_MS);
}

/**
 * One channel: the music, one layer or one placed sound. It holds at most one current element; outgoing ones fade out on
 * their own. `glide`: a new volume is reached over the track's fade instead of at once.
 */
class Channel<T extends Sound> {
  private voice: Voice<T> | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly testId: string,
    private readonly events: ChannelEvents<T>,
    private readonly glide = false,
  ) {}

  sync(track: T | null, own: number): void {
    const url = track?.url ?? null;
    if (track === null || url === null) {
      if (this.voice !== null) fadeOut(this.voice);
      this.voice = null;
      return;
    }
    let voice = this.voice;
    if (voice !== null && voice.track.trackId !== track.trackId) {
      fadeOut(voice);
      voice = null;
    }
    if (voice === null) {
      voice = this.open(track, url);
      this.voice = voice;
    } else if (voice.track.startedAt !== track.startedAt) {
      // The same track from a new start (played again, or resumed): it fades in again.
      voice.fadeFrom = performance.now();
      voice.from = 0;
    }
    const target = clamp(own * track.volume);
    if (this.glide && target !== voice.target) {
      voice.fadeFrom = performance.now();
      voice.from = voice.el.volume;
    }
    voice.track = track;
    voice.target = target;
    voice.el.loop = track.repeat;
    this.place(voice);
    this.fadeIn(voice);
  }

  /** From a click: starts the sound the browser held back. */
  enable(): void {
    const voice = this.voice;
    if (voice !== null && voice.track.pausedAt === undefined) this.start(voice);
  }

  dispose(): void {
    if (this.voice === null) return;
    const voice = this.voice;
    this.voice = null;
    if (voice.timer !== null) window.clearInterval(voice.timer);
    voice.off();
    voice.el.pause();
    voice.el.remove();
  }

  private open(track: T, url: string): Voice<T> {
    const el = new Audio();
    el.preload = "auto";
    el.dataset.testid = this.testId;
    el.dataset.track = track.trackId;
    el.volume = 0;
    const voice: Voice<T> = { el, track, fadeFrom: performance.now(), from: 0, target: 0, timer: null, off: () => undefined };
    const onMeta = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) this.events.duration(voice.track, el.duration * 1000);
      this.place(voice);
    };
    const onEnded = () => {
      if (!voice.track.repeat) this.events.ended(voice.track);
    };
    const onError = () => this.events.failed(voice.track.trackId);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("ended", onEnded);
    el.addEventListener("error", onError);
    voice.off = () => {
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("error", onError);
    };
    el.src = url;
    this.host.append(el);
    return voice;
  }

  /** Puts the element where the table is and plays or pauses it. Before its metadata is loaded it waits for that. */
  private place(voice: Voice<T>): void {
    const { el, track } = voice;
    if (el.readyState < 1) return;
    if (track.startedAt !== undefined) {
      const position = trackPosition({ startedAt: track.startedAt, pausedAt: track.pausedAt }, Date.now(), track.repeat, el.duration);
      if (Math.abs(el.currentTime - position) > DRIFT_SECONDS) el.currentTime = position;
    }
    if (track.pausedAt !== undefined) el.pause();
    else if (el.paused && !el.ended) this.start(voice);
  }

  private start(voice: Voice<T>): void {
    voice.el.play().then(
      () => this.events.started(),
      (error: unknown) => {
        // NotAllowedError: no click on this page yet. AbortError: a newer track replaced this one; nothing to say.
        if (error instanceof DOMException && error.name === "NotAllowedError") this.events.blocked();
      },
    );
  }

  private fadeIn(voice: Voice<T>): void {
    const apply = () => {
      const ms = voice.track.fadeMs;
      const part = ms <= 0 ? 1 : Math.min(1, (performance.now() - voice.fadeFrom) / ms);
      voice.el.volume = clamp(voice.from + (voice.target - voice.from) * part);
      return part >= 1;
    };
    if (voice.timer !== null) window.clearInterval(voice.timer);
    voice.timer = null;
    if (apply()) return;
    voice.timer = window.setInterval(() => {
      if (!apply()) return;
      if (voice.timer !== null) window.clearInterval(voice.timer);
      voice.timer = null;
    }, FADE_STEP_MS);
  }
}

/** Everything the table hears on this device. `host` is a hidden element the `<audio>` elements are kept in. */
export class TablePlayer {
  private readonly music: Channel<Playing>;
  private readonly layers = new Map<string, Channel<Playing>>();
  private readonly spots = new Map<string, Channel<Sound>>();
  private lastShot: number | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly events: PlayerEvents,
  ) {
    this.music = new Channel(host, "table-audio", events);
  }

  sync(now: NowPlaying | undefined, listening: Listening, heard: readonly HeardSpot[] = []): void {
    const own = listening.muted ? 0 : listening.volume;
    this.music.sync(now?.track ?? null, own);

    const playing = new Map((now?.layers ?? []).map((layer) => [layer.playlistId as string, layer]));
    for (const [playlistId, channel] of this.layers) {
      if (playing.has(playlistId)) continue;
      channel.sync(null, own);
      this.layers.delete(playlistId);
    }
    for (const [playlistId, layer] of playing) {
      let channel = this.layers.get(playlistId);
      if (channel === undefined) {
        channel = new Channel(this.host, "layer-audio", this.events);
        this.layers.set(playlistId, channel);
      }
      channel.sync(layer, own);
    }
    this.syncSpots(heard, own);

    const shot = now?.shot ?? null;
    if (shot !== null && shot.nonce !== this.lastShot) {
      this.lastShot = shot.nonce;
      if (Date.now() - shot.at <= SHOT_FRESH_MS) {
        const sound = new Audio(shot.url);
        sound.volume = clamp(own * shot.volume);
        sound.play().catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "NotAllowedError") this.events.blocked();
        });
      }
    }
  }

  /** The sounds placed on the live map that this listener hears (AV4). */
  private syncSpots(heard: readonly HeardSpot[], own: number): void {
    const near = new Map(heard.map((spot) => [spot.spotId as string, spot]));
    for (const [spotId, channel] of this.spots) {
      if (near.has(spotId)) continue;
      channel.sync(null, own);
      this.spots.delete(spotId);
    }
    for (const [spotId, spot] of near) {
      let channel = this.spots.get(spotId);
      if (channel === undefined) {
        const { blocked, started } = this.events;
        // Its length and end move nothing on, and the dock's "can't be played" line is about the music.
        const events: ChannelEvents<Sound> = { blocked, started, ended: () => undefined, duration: () => undefined, failed: () => undefined };
        channel = new Channel<Sound>(this.host, "spot-audio", events, true);
        this.spots.set(spotId, channel);
      }
      channel.sync({ trackId: spot.trackId, url: spot.url, volume: spot.gain, repeat: true, fadeMs: SPOT_FADE_MS }, own);
    }
  }

  /** From a click: starts every sound the browser held back. */
  enable(): void {
    this.music.enable();
    for (const channel of [...this.layers.values(), ...this.spots.values()]) channel.enable();
  }

  dispose(): void {
    this.music.dispose();
    for (const channel of [...this.layers.values(), ...this.spots.values()]) channel.dispose();
    this.layers.clear();
    this.spots.clear();
  }
}
