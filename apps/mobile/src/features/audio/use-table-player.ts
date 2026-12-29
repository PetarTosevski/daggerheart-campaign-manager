import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import type { Listening } from "./listening";
import type { NowPlaying } from "./mix";
import { createTablePlayer, type TablePlayer } from "./table-player";

const NONE: ReadonlySet<string> = new Set();

/**
 * Keeps this phone's players in step with `audio.nowPlaying` and this device's own volume while mounted, and stops them
 * while the app is in the background. The players are an outside system: no effect here calls a mutation (rule 13).
 * Returns the ids of the tracks this phone could not play.
 */
export function useTablePlayer(now: NowPlaying | undefined, own: Listening | null): ReadonlySet<string> {
  const [failed, setFailed] = useState(NONE);
  const player = useRef<TablePlayer | null>(null);

  // First, so the effects below find the player on mount.
  useEffect(() => {
    const created = createTablePlayer(setFailed);
    player.current = created;
    if (AppState.currentState === "background") created.sleep();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") created.sleep();
      else if (state === "active") created.wake();
    });
    return () => {
      subscription.remove();
      created.dispose();
      player.current = null;
    };
  }, []);

  useEffect(() => {
    player.current?.setOwn(own);
  }, [own]);

  useEffect(() => {
    if (now !== undefined) player.current?.setNow(now);
  }, [now]);

  return failed;
}
