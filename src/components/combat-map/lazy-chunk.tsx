"use client";

import { useEffect, useSyncExternalStore, type ComponentType, type ReactNode } from "react";

/**
 * Code the Combat Map loads after its first load (SW6), as a small store per chunk. Plain `import()`s, not
 * `next/dynamic`: React.lazy keeps a rejected import for good, so a retry could never succeed; a new `import()` asks for
 * the chunk again (the pattern of `components/adversaries/custom/editor-opener.tsx`). Every reader of a chunk shares its
 * state, so one "Try again" brings all of them back.
 */

/**
 * `loading` covers "not asked for yet" too: a reader that needs the chunk asks for it as it mounts. `retried`: "Try
 * again" has failed as well, so asking once more is unlikely to help (`LazyRetry` then offers a reload).
 */
export type LazyState<T> = { status: "loading"; value: null } | { status: "ready"; value: T } | { status: "failed"; value: null; retried: boolean };

export type LazyChunk<T> = {
  /** Starts the load unless it is running, done or failed (then `retry` asks again). */
  start: () => void;
  /** "Try again" after a failure. */
  retry: () => void;
  get: () => LazyState<T>;
  /** When the chunk was ready (Date.now()), or null. */
  readyAt: () => number | null;
  subscribe: (listener: () => void) => () => void;
};

const LOADING = { status: "loading", value: null } as const;

/**
 * `retryDelaysMs`: quiet retries after a failure, still `loading` meanwhile (as `PartBoundary` retries a HUD part); once
 * they are used up the chunk is `failed`.
 */
export function lazyChunk<T>(load: () => Promise<T>, retryDelaysMs: readonly number[] = []): LazyChunk<T> {
  let state: LazyState<T> = LOADING;
  let running = false;
  let retried = false;
  let ready: number | null = null;
  const listeners = new Set<() => void>();

  function set(next: LazyState<T>) {
    state = next;
    for (const listener of [...listeners]) listener();
  }

  function attempt(n: number) {
    running = true;
    load().then(
      (value) => {
        running = false;
        ready = Date.now();
        set({ status: "ready", value });
      },
      (error: unknown) => {
        console.error("A part of the Combat Map failed to load", error);
        const delay = retryDelaysMs[n];
        if (delay !== undefined) {
          setTimeout(() => attempt(n + 1), delay);
          return;
        }
        running = false;
        set({ status: "failed", value: null, retried });
      },
    );
  }

  return {
    start() {
      if (!running && state.status === "loading") attempt(0);
    },
    retry() {
      if (running || state.status !== "failed") return;
      retried = true;
      set(LOADING);
      attempt(0);
    },
    get: () => state,
    readyAt: () => ready,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** A chunk's live state; loads it while `needed` (the default). */
export function useLazyChunk<T>(chunk: LazyChunk<T>, needed = true): LazyState<T> {
  const state = useSyncExternalStore<LazyState<T>>(chunk.subscribe, chunk.get, () => LOADING);
  useEffect(() => {
    if (needed) chunk.start();
  }, [chunk, needed]);
  return state;
}

/** The buttons' look where the alert shows: the page's (`BrandButton`) or the HUD's. */
type AlertButton = ComponentType<{ onClick: () => void; children: ReactNode }>;

/**
 * What a failed chunk's alert offers: "Try again", and once that has failed too also "Reload the page": after a new
 * deployment the chunk an open tab asks for no longer exists, and only a reload gets the new ones.
 */
export function LazyRetry({ chunk, Button }: { chunk: LazyChunk<unknown>; Button: AlertButton }): ReactNode {
  const state = useLazyChunk(chunk, false);
  return (
    <>
      <Button onClick={chunk.retry}>Try again</Button>
      {state.status === "failed" && state.retried ? <Button onClick={() => window.location.reload()}>Reload the page</Button> : null}
    </>
  );
}
