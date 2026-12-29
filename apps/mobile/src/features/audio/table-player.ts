import { requireOptionalNativeModule } from "expo";
import type { AudioPlayer, AudioStatus } from "expo-audio";

import type { Listening } from "./listening";
import { aim, dropVoice, hasDrifted, isFading, isShotDue, needsSeek, SILENCE, sweep, tune, voiceLoaded, volumeAt, type Mix, type NowPlaying, type Shot, type Voice } from "./mix";

/** How often volumes are set while something fades. */
const FADE_TICK_MS = 50;
/** How far (ms) iOS may land from the asked position; without it AVPlayer may land anywhere. */
const SEEK_TOLERANCE_MS = 250;
/** A playing track that fell out of step (a phone call, a slow network) is moved at most this often. */
const RESTEP_MS = 10_000;

/** One expo-audio player. `close` also silences it: `remove` alone leaves the sound running until it is collected. */
type Deck = {
  player: AudioPlayer;
  ready: boolean;
  /** The start and pause it was last put in step with. */
  inStepWith: string | null;
  /** When (ms) it was last moved. */
  movedAt: number;
  /** Reports a player that had loaded before anyone listened. Call it once the deck is registered. */
  settle: () => void;
  close: () => void;
};

export type TablePlayer = {
  /** The table's sound changed. */
  setNow: (now: NowPlaying) => void;
  /** This device's own volume; null while it is not known (silent). */
  setOwn: (own: Listening | null) => void;
  /** The app went to the background: everything stops and is released. */
  sleep: () => void;
  /** The app is in front (again): the table's sound starts where the table is by now. */
  wake: () => void;
  dispose: () => void;
};

/**
 * expo-audio, loaded when the first sound plays and not with the campaign layout: importing it throws in a build made
 * before the module was added, and that must cost the sound, not every campaign screen. The module is asked for first:
 * Metro reports an import that throws as a fatal error, which a `catch` around it never sees.
 */
function expoAudio(): typeof import("expo-audio") {
  if (requireOptionalNativeModule("ExpoAudio") === null) throw new Error("This build has no expo-audio");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("expo-audio") as typeof import("expo-audio");
}

let modeSet = false;

/**
 * Heard with the phone's silent switch on (it is a music player with its own mute), beside other apps' sound (a voice
 * call with the table must not be cut off), and not in the background.
 */
function setMode(): void {
  if (modeSet) return;
  modeSet = true;
  expoAudio()
    .setAudioModeAsync({ playsInSilentMode: true, interruptionMode: "mixWithOthers", shouldPlayInBackground: false, allowsRecording: false })
    .catch(() => {
      modeSet = false;
    });
}

type DeckEvents = {
  ready: (deck: Deck) => void;
  /** It plays, as reported about twice a second. */
  playing?: (deck: Deck, currentTime: number) => void;
  end?: () => void;
  error: () => void;
};

function openDeck(url: string, on: DeckEvents): Deck {
  setMode();
  // External playback (AirPlay video mode) ignores the player's volume, so fades and mute would not work there.
  const player = expoAudio().createAudioPlayer({ uri: url }, { allowsExternalPlayback: false });
  player.volume = 0;
  let open = true;
  const loaded = () => {
    if (!open || deck.ready) return;
    deck.ready = true;
    on.ready(deck);
  };
  const hear = (status: AudioStatus) => {
    if (!open) return;
    if (status.error) on.error();
    else if (status.didJustFinish) on.end?.();
    else if (status.isLoaded && !deck.ready) loaded();
    else if (status.playing && !status.isBuffering) on.playing?.(deck, status.currentTime);
  };
  const subscription = player.addListener("playbackStatusUpdate", hear);
  const deck: Deck = {
    player,
    ready: false,
    inStepWith: null,
    movedAt: 0,
    settle: () => {
      if (player.isLoaded) loaded();
    },
    close: () => {
      if (!open) return;
      open = false;
      subscription.remove();
      player.pause();
      player.remove();
      player.release();
    },
  };
  return deck;
}

/**
 * Plays the table's sound on this phone: one player per track sounding (the music, each layer, and a track still fading
 * out), and a short-lived one per one-shot. `mix.ts` decides; this carries it out. `onFailed` gets the ids of the
 * tracks this phone could not play; they are tried again at the table's next change.
 */
export function createTablePlayer(onFailed: (trackIds: ReadonlySet<string>) => void): TablePlayer {
  const decks = new Map<number, Deck>();
  const shots = new Map<Deck, Shot>();
  let mix: Mix = SILENCE;
  let now: NowPlaying | null = null;
  let own: Listening | null = null;
  let asleep = false;
  let lastShot: number | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let failed: ReadonlySet<string> = new Set();

  const ownVolume = () => (own === null || own.muted ? 0 : own.volume);

  function setFailed(trackId: string, value: boolean) {
    if (failed.has(trackId) === value) return;
    const next = new Set(failed);
    if (value) next.add(trackId);
    else next.delete(trackId);
    failed = next;
    onFailed(next);
  }

  function closeDeck(id: number) {
    const deck = decks.get(id);
    decks.delete(id);
    deck?.close();
  }

  function fail(voice: Voice) {
    mix = dropVoice(mix, voice.id);
    closeDeck(voice.id);
    setFailed(voice.track.trackId, true);
  }

  /** Sets every volume, ends the fades that are over, and keeps a timer only while something fades. */
  function level() {
    const at = Date.now();
    mix = sweep(mix, at);
    const kept = new Set(mix.voices.map((v) => v.id));
    for (const id of [...decks.keys()]) if (!kept.has(id)) closeDeck(id);
    for (const voice of mix.voices) {
      const deck = decks.get(voice.id);
      if (deck) deck.player.volume = volumeAt(voice, ownVolume(), at);
    }
    for (const [deck, shot] of shots) deck.player.volume = Math.min(1, Math.max(0, ownVolume() * shot.volume));
    const fading = isFading(mix, at);
    if (fading && timer === null) timer = setInterval(level, FADE_TICK_MS);
    else if (!fading && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  /** Puts a loaded player where the table is. Without `force`, only when the track started, paused or resumed since. */
  function step(voice: Voice, force: boolean) {
    const deck = decks.get(voice.id);
    if (deck === undefined || !deck.ready || voice.leaving) return;
    const { player } = deck;
    const { track } = voice;
    if (player.loop !== track.repeat) player.loop = track.repeat;
    const start = `${track.startedAt}:${track.pausedAt ?? ""}`;
    if (!force && deck.inStepWith === start) return;
    deck.inStepWith = start;
    const { play, position } = aim(track, Date.now(), player.duration);
    if (!play) player.pause();
    if ((play || track.pausedAt !== undefined) && needsSeek(player.currentTime, position, player.duration)) {
      move(deck, position);
    }
    if (play) player.play();
  }

  function move(deck: Deck, position: number) {
    deck.movedAt = Date.now();
    // Rejects when the player was released meanwhile; there is nothing left to move then.
    deck.player.seekTo(position, SEEK_TOLERANCE_MS, SEEK_TOLERANCE_MS).catch(() => undefined);
  }

  function openVoice(voice: Voice) {
    if (voice.track.url === null) return;
    const { id } = voice;
    const current = () => mix.voices.find((v) => v.id === id);
    try {
      const deck = openDeck(voice.track.url, {
        ready: () => {
          mix = voiceLoaded(mix, id, Date.now());
          setFailed(voice.track.trackId, false);
          level();
          const loaded = current();
          if (loaded) step(loaded, true);
        },
        playing: (playing, currentTime) => {
          const heard = current();
          if (heard === undefined || heard.leaving || Date.now() - playing.movedAt < RESTEP_MS) return;
          const { duration } = playing.player;
          const { play, position } = aim(heard.track, Date.now(), duration);
          if (play && hasDrifted(currentTime, position, duration, heard.track.repeat)) move(playing, position);
        },
        error: () => {
          const broken = current();
          if (broken) fail(broken);
        },
      });
      decks.set(id, deck);
      deck.settle();
    } catch {
      fail(voice);
    }
  }

  function apply(force: boolean) {
    if (now === null || asleep) return;
    mix = tune(mix, now, Date.now());
    level();
    for (const voice of mix.voices) if (!voice.leaving && !decks.has(voice.id)) openVoice(voice);
    for (const voice of mix.voices) step(voice, force);
  }

  function playShot(shot: Shot) {
    try {
      const done = () => {
        shots.delete(deck);
        deck.close();
      };
      const deck = openDeck(shot.url, { ready: ({ player }) => player.play(), end: done, error: done });
      shots.set(deck, shot);
      level();
      deck.settle();
    } catch {
      // A sound effect this phone cannot play is only missed.
    }
  }

  function silence() {
    mix = { ...mix, voices: [] };
    level();
    for (const deck of shots.keys()) deck.close();
    shots.clear();
  }

  return {
    setNow(next) {
      now = next;
      apply(false);
      const { shot } = next;
      if (shot === null) return;
      if (!asleep && isShotDue(shot, lastShot, Date.now())) playShot(shot);
      lastShot = shot.nonce;
    },
    setOwn(next) {
      const unmuted = own?.muted === true && next?.muted === false;
      own = next;
      level();
      // The system may have stopped the sound (headphones unplugged): mute and unmute starts it again.
      if (unmuted) apply(true);
    },
    sleep() {
      asleep = true;
      silence();
    },
    wake() {
      // Also called after a notification or the control centre covered the app: nothing had stopped then.
      if (!asleep) return;
      asleep = false;
      apply(true);
    },
    dispose() {
      asleep = true;
      silence();
    },
  };
}
