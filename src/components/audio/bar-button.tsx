"use client";

import { useEffect } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { screenQuery } from "@/lib/zoom-media.mjs";

import { setSoundDockInBar, setSoundDockOpen, useSoundDockState } from "./dock-store";

export const SOUND_BAR_LABEL = "Sound";

/**
 * The sound dock's button in the Combat Map's app bar (plan audio-player-v2 AV2): on the map the dock has no floating
 * pill (it covered a control), so this opens its panel under the bar, as the bar's Lorekeeper pill opens the
 * Lorekeeper drawer. While it is on screen it tells the dock so through the shared store (an outside store kept in
 * step with this component being mounted). It reads no query: the dock holds the sound.
 */
export function SoundBarButton() {
  const { open } = useSoundDockState();
  useEffect(() => {
    // A phone has no app bar (app-bar.css hides it at 760 px): the dock keeps its own pill there.
    const phone = typeof window.matchMedia === "function" ? window.matchMedia(screenQuery("(max-width: 760px)")) : null;
    // Told once per change, so the store can count the buttons on screen.
    let shown = false;
    const tell = () => {
      const now = phone === null || !phone.matches;
      if (now !== shown) setSoundDockInBar(now);
      shown = now;
    };
    tell();
    phone?.addEventListener("change", tell);
    return () => {
      phone?.removeEventListener("change", tell);
      if (shown) setSoundDockInBar(false);
    };
  }, []);
  return (
    <BrandButton variant="tool" icon aria-label={SOUND_BAR_LABEL} aria-expanded={open} data-testid="sound-bar-button" onClick={() => setSoundDockOpen(!open)}>
      <span aria-hidden="true">♪</span>
    </BrandButton>
  );
}
