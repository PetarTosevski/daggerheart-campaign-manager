import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";

import { clampVolume } from "../../../../../src/lib/domain/audio";

/*
 * This phone's own volume for the table's sound, multiplied with the GM's volume for each track. Kept on the device,
 * not on the account, as on the website (`src/components/audio/listening.ts`): a phone speaker and headphones want
 * different levels. expo-secure-store is the one store the app has for values kept on the device.
 */
export type Listening = { volume: number; muted: boolean };

export const LISTENING_KEY = "dh.sound";
export const DEFAULT_LISTENING: Listening = { volume: 0.6, muted: false };
/** One press of the volume buttons. */
export const VOLUME_STEP = 0.1;

/** Null until the stored value has been read: nothing sounds before then, so a muted phone never blares. */
let state: Listening | null = null;
let reading = false;
const listeners = new Set<() => void>();

function publish(next: Listening): void {
  state = next;
  for (const listener of listeners) listener();
}

/** A stored value as settings; anything unreadable is the default. */
export function parseListening(raw: string | null): Listening {
  if (raw === null) return DEFAULT_LISTENING;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_LISTENING;
  }
  if (typeof value !== "object" || value === null) return DEFAULT_LISTENING;
  const { volume, muted } = value as { volume?: unknown; muted?: unknown };
  return { volume: typeof volume === "number" ? clampVolume(volume) : DEFAULT_LISTENING.volume, muted: muted === true };
}

async function load(): Promise<void> {
  let stored = DEFAULT_LISTENING;
  try {
    stored = parseListening(await SecureStore.getItemAsync(LISTENING_KEY));
  } catch {
    // The store cannot be read: the default stands.
  }
  // A press while it was being read wins.
  if (state === null) publish(stored);
}

export function setListening(patch: Partial<Listening>): void {
  const next = { ...(state ?? DEFAULT_LISTENING), ...patch };
  publish(next);
  // Not stored: it still applies until the app closes.
  SecureStore.setItemAsync(LISTENING_KEY, JSON.stringify(next)).catch(() => undefined);
}

/** The volume after one press up (1) or down (-1), on whole steps. */
export function stepVolume(volume: number, direction: 1 | -1): number {
  return clampVolume(Math.round(volume / VOLUME_STEP + direction) * VOLUME_STEP);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!reading) {
    reading = true;
    void load();
  }
  return () => {
    listeners.delete(listener);
  };
}

/** Null while the stored value is being read. */
export function useListening(): Listening | null {
  return useSyncExternalStore(subscribe, () => state);
}
