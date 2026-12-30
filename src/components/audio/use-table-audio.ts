"use client";

import { useEffect, useRef, useState } from "react";

import type { Listening } from "./listening";
import { TablePlayer, type HeardSpot, type NowPlaying, type Playing, type PlayerEvents } from "./table-player";

export type { NowPlaying, Playing };

type Handlers = {
  /** A track that does not repeat ended on this device (the GM's device moves the table on). */
  onEnded: (track: Playing) => void;
  /** This device learned a track's length in ms (the GM's device reports it once). */
  onDuration: (track: Playing, durationMs: number) => void;
};

/**
 * Plays what the table hears on this device (plan audio-player AU2, reworked in audio-player-v2 AV2). The elements
 * live in `TablePlayer` (./table-player.ts), kept in the hidden `host` element; one effect hands it `audio.nowPlaying`,
 * the placed sounds in earshot (`audioSpots.heard`, AV4) and this device's volume. No effect calls a mutation (rule 13): `onEnded` and `onDuration` run from the audio
 * elements' own events.
 *
 * `blocked`: the browser refused to start sound before the person touched the page; `enable` (from a click) starts it.
 * `failed`: this device could not load or decode the music's current track.
 */
export function useTableAudio(now: NowPlaying | undefined, spots: readonly HeardSpot[] | undefined, listening: Listening, handlers: Handlers) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<TablePlayer | null>(null);
  const latest = useRef(handlers);
  const [blocked, setBlocked] = useState(false);
  const [failedFor, setFailedFor] = useState<string | null>(null);

  useEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    if (host.current === null) return;
    const events: PlayerEvents = {
      blocked: () => setBlocked(true),
      started: () => setBlocked(false),
      ended: (track) => latest.current.onEnded(track),
      duration: (track, durationMs) => latest.current.onDuration(track, durationMs),
      failed: (trackId) => setFailedFor(trackId),
    };
    const made = new TablePlayer(host.current, events);
    player.current = made;
    return () => {
      made.dispose();
      player.current = null;
    };
  }, []);

  useEffect(() => {
    player.current?.sync(now, listening, spots);
  }, [now, spots, listening]);

  /** From a click: starts the sound the browser held back. */
  const enable = () => {
    setBlocked(false);
    player.current?.enable();
  };

  return { host, blocked, enable, failed: failedFor !== null && failedFor === (now?.track?.trackId ?? null) };
}
