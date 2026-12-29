"use client";

import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState } from "react";

import { trackPosition } from "@/lib/domain/audio";

import { api } from "../../../convex/_generated/api";
import type { Listening } from "./listening";

export type NowPlaying = FunctionReturnType<typeof api.audio.nowPlaying>;

/** A one-shot older than this is not played (a page opened after the sound was fired). */
const SHOT_FRESH_MS = 15_000;
/** The element is moved only when it is further than this from where the table is, so small drifts do not stutter. */
const DRIFT_SECONDS = 1.5;

type Track = NonNullable<NowPlaying["track"]>;

/**
 * Plays what the table hears on this device (plan audio-player AU2). The `<audio>` element (give it `element`) is an outside system the
 * effects keep in step with `audio.nowPlaying`: its source, its position (from the shared start time, by this device's
 * clock), pause, loop and volume (the GM's track volume times this device's own, with a fade in). No effect calls a
 * mutation (rule 13): moving on to the next track is the element's `ended` event, handled by the dock.
 *
 * `blocked`: the browser refused to start sound before the person touched the page; `enable` (from a click) starts it.
 * `failedFor`: the track id this device could not load or decode.
 */
export function useTableAudio(now: NowPlaying | undefined, listening: Listening) {
  const element = useRef<HTMLAudioElement>(null);
  const [blocked, setBlocked] = useState(false);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const fadeFrom = useRef(0);
  const lastShot = useRef<number | null>(null);

  const track: Track | null = now?.track ?? null;
  const id = track?.trackId ?? null;
  const url = track?.url ?? null;
  const startedAt = track?.startedAt ?? 0;
  const pausedAt = track?.pausedAt;
  const repeat = track?.repeat ?? false;

  useEffect(() => {
    const el = element.current;
    if (el === null) return;
    if (id === null || url === null) {
      el.pause();
      if (el.dataset.track !== undefined) {
        delete el.dataset.track;
        el.removeAttribute("src");
        el.load();
      }
      return;
    }
    const key = `${id}:${startedAt}`;
    if (el.dataset.track !== id) {
      el.dataset.track = id;
      el.src = url;
    }
    if (el.dataset.started !== key) {
      el.dataset.started = key;
      fadeFrom.current = performance.now();
    }
    el.loop = repeat;
    const seek = () => {
      const position = trackPosition({ startedAt, pausedAt }, Date.now(), repeat, el.duration);
      if (Math.abs(el.currentTime - position) > DRIFT_SECONDS) el.currentTime = position;
    };
    const start = () => {
      seek();
      if (pausedAt !== undefined) {
        el.pause();
        return;
      }
      el.play().then(
        () => setBlocked(false),
        (error: unknown) => {
          // NotAllowedError: no click on this page yet. AbortError: a newer track replaced this one; nothing to say.
          if (error instanceof DOMException && error.name === "NotAllowedError") setBlocked(true);
        },
      );
    };
    if (el.readyState >= 1) {
      start();
      return;
    }
    el.addEventListener("loadedmetadata", start, { once: true });
    return () => el.removeEventListener("loadedmetadata", start);
  }, [id, url, startedAt, pausedAt, repeat]);

  const target = listening.muted ? 0 : listening.volume * (track?.volume ?? 1);
  const fadeMs = track?.fadeMs ?? 0;
  useEffect(() => {
    const el = element.current;
    if (el === null) return;
    const apply = () => {
      const part = fadeMs <= 0 ? 1 : Math.min(1, (performance.now() - fadeFrom.current) / fadeMs);
      el.volume = Math.min(1, Math.max(0, target * part));
      return part >= 1;
    };
    if (apply()) return;
    const timer = window.setInterval(() => {
      if (apply()) window.clearInterval(timer);
    }, 50);
    return () => window.clearInterval(timer);
  }, [target, fadeMs, id, startedAt]);

  const shot = now?.shot ?? null;
  const shotNonce = shot?.nonce ?? null;
  const shotUrl = shot?.url ?? null;
  const shotAt = shot?.at ?? 0;
  const shotVolume = listening.muted ? 0 : listening.volume * (shot?.volume ?? 1);
  useEffect(() => {
    if (shotNonce === null || shotUrl === null || lastShot.current === shotNonce) return;
    lastShot.current = shotNonce;
    if (Date.now() - shotAt > SHOT_FRESH_MS) return;
    const sound = new Audio(shotUrl);
    sound.volume = Math.min(1, Math.max(0, shotVolume));
    sound.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "NotAllowedError") setBlocked(true);
    });
    // Only a new one-shot plays; a volume change must not replay the last one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shotNonce, shotUrl, shotAt]);

  /** From a click: starts the sound the browser held back. */
  const enable = () => {
    const el = element.current;
    if (el === null) return;
    setBlocked(false);
    if (id !== null && pausedAt === undefined) el.play().catch(() => setBlocked(true));
  };

  return { element, blocked, enable, failed: failedFor !== null && failedFor === id, markFailed: () => setFailedFor(id) };
}
