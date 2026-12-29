import { useSyncExternalStore } from "react";

/*
 * This device's own volume for the table's music (plan audio-player AU2). Kept in localStorage, not on the account:
 * a phone speaker and a desktop with headphones want different levels. The GM's per-track volume is multiplied in.
 */
export type Listening = { volume: number; muted: boolean };

const KEY = "dh.sound";
const DEFAULT: Listening = { volume: 0.6, muted: false };

let state: Listening = DEFAULT;
let loaded = false;
const listeners = new Set<() => void>();

function read(): Listening {
  if (!loaded && typeof window !== "undefined") {
    loaded = true;
    try {
      const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
      if (typeof raw === "object" && raw !== null) {
        const { volume, muted } = raw as { volume?: unknown; muted?: unknown };
        if (typeof volume === "number" && Number.isFinite(volume)) state = { volume: Math.min(1, Math.max(0, volume)), muted: muted === true };
      }
    } catch {
      // Private mode or a broken value: the default stands.
    }
  }
  return state;
}

export function setListening(patch: Partial<Listening>): void {
  state = { ...read(), ...patch };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Not stored: it still applies until the tab closes.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useListening(): Listening {
  return useSyncExternalStore(subscribe, read, () => DEFAULT);
}
