import { useSyncExternalStore } from "react";

/*
 * Whether the sound dock's panel is open, and whether the Combat Map's app bar holds its button (plan audio-player-v2
 * AV2). The dock (./sound-dock.tsx, mounted by the campaign layout) and the bar's button (./bar-button.tsx, inside the
 * shell's app bar) share it, as the Lorekeeper drawer and its pill do (app-bar/lorekeeper-store.ts). No imports, so
 * the shell, the app bar and the dock stay free of import cycles.
 */
export type SoundDockState = {
  open: boolean;
  /** The app bar's sound button is on screen: the dock shows no floating pill and opens under the bar. */
  inBar: boolean;
};

const START: SoundDockState = { open: false, inBar: false };

let state: SoundDockState = START;
const listeners = new Set<() => void>();

function emit(next: SoundDockState) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setSoundDockOpen(open: boolean): void {
  if (state.open !== open) emit({ ...state, open });
}

/** How many app bar sound buttons are on screen (the bar can briefly exist twice while a page streams in). */
let bars = 0;

/** An app bar's button says it came on screen (true) or left it (false); call each once per change. */
export function setSoundDockInBar(shown: boolean): void {
  bars = Math.max(0, bars + (shown ? 1 : -1));
  const inBar = bars > 0;
  if (state.inBar !== inBar) emit({ ...state, inBar });
}

export function useSoundDockState(): SoundDockState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => START,
  );
}
