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
 */

export type NowPlaying = FunctionReturnType<typeof api.audio.nowPlaying>;
export type Playing = NonNullable<NowPlaying["track"]>;

/** A one-shot older than this is not played (a page opened after the sound was fired). */
const SHOT_FRESH_MS = 15_000;
/** An element is moved only when it is further than this from where the table is, so small drifts do not stutter. */
const DRIFT_SECONDS = 1.5;
/** How often a fade changes the volume. */
const FADE_STEP_MS = 50;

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

const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** One playing element of a channel. */
type Voice = {
  el: HTMLAudioElement;
  track: Playing;
  /** `performance.now()` at the (re)start the fade in counts from. */
  fadeFrom: number;
  /** The volume when no fade is running: this device's own times the GM's for the track. */
  target: number;
  timer: number | null;
  off: () => void;
};

/** Fades an element out and removes it. */
function fadeOut(voice: Voice): void {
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

/** One channel: the music, or one layer. It holds at most one current element; outgoing ones fade out on their own. */
class Channel {
  private voice: Voice | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly testId: string,
    private readonly events: PlayerEvents,
  ) {}

  sync(track: Playing | null, own: number): void {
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
    }
    voice.track = track;
    voice.target = clamp(own * track.volume);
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

  private open(track: Playing, url: string): Voice {
    const el = new Audio();
    el.preload = "auto";
    el.dataset.testid = this.testId;
    el.dataset.track = track.trackId;
    el.volume = 0;
    const voice: Voice = { el, track, fadeFrom: performance.now(), target: 0, timer: null, off: () => undefined };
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
  private place(voice: Voice): void {
    const { el, track } = voice;
    if (el.readyState < 1) return;
    const position = trackPosition(track, Date.now(), track.repeat, el.duration);
    if (Math.abs(el.currentTime - position) > DRIFT_SECONDS) el.currentTime = position;
    if (track.pausedAt !== undefined) el.pause();
    else if (el.paused && !el.ended) this.start(voice);
  }

  private start(voice: Voice): void {
    voice.el.play().then(
      () => this.events.started(),
      (error: unknown) => {
        // NotAllowedError: no click on this page yet. AbortError: a newer track replaced this one; nothing to say.
        if (error instanceof DOMException && error.name === "NotAllowedError") this.events.blocked();
      },
    );
  }

  private fadeIn(voice: Voice): void {
    const apply = () => {
      const ms = voice.track.fadeMs;
      const part = ms <= 0 ? 1 : Math.min(1, (performance.now() - voice.fadeFrom) / ms);
      voice.el.volume = clamp(voice.target * part);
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
  private readonly music: Channel;
  private readonly layers = new Map<string, Channel>();
  private lastShot: number | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly events: PlayerEvents,
  ) {
    this.music = new Channel(host, "table-audio", events);
  }

  sync(now: NowPlaying | undefined, listening: Listening): void {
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

  /** From a click: starts every sound the browser held back. */
  enable(): void {
    this.music.enable();
    for (const channel of this.layers.values()) channel.enable();
  }

  dispose(): void {
    this.music.dispose();
    for (const channel of this.layers.values()) channel.dispose();
    this.layers.clear();
  }
}
