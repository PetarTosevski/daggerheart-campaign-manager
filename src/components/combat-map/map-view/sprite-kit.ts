"use client";

import { useState } from "react";

import type { CombatMapLayout } from "../../../../convex/combatMaps";
import { lazyChunk, useLazyChunk, type LazyState } from "../lazy-chunk";

/**
 * The sprite kit's loader (SW6; the kit itself is sprite-kit-parts.ts). A Classic map without sprites never needs the
 * built-in packs, so they load with the first map that does. The board holds such a map back until the kit is there
 * (`useSpriteReady`), so nothing on it (canvas, light switches, difficult terrain) is ever drawn without its art.
 */

export type SpriteKit = typeof import("./sprite-kit-parts");

export const spriteKit = lazyChunk<SpriteKit>(() => import("./sprite-kit-parts"));

/** Whether anything on the layout reads the packs: the Sprites style, an object's own sprite, an area's texture. */
export function needsSpriteKit(layout: Pick<CombatMapLayout, "source" | "style" | "objects" | "areas"> | null | undefined): boolean {
  if (!layout) return false;
  return (layout.source !== "image" && layout.style === "sprites") || layout.objects.some((o) => o.sprite !== undefined) || layout.areas.some((a) => a.texture !== undefined);
}

/** The kit, loaded while `needed`. */
export function useSpriteKit(needed: boolean): LazyState<SpriteKit> {
  return useLazyChunk(spriteKit, needed);
}

/**
 * The layout to show: `layout` itself once the kit it needs is there. Until then the last one of the same map (it became
 * a Sprites map, or got its first texture, while on screen: the picture stays up) or undefined, the board's "Loading the
 * map…". If the kit fails the layout is shown anyway, drawn Classic, with an alert and "Try again" on the board.
 */
export function useSpriteReady(layout: CombatMapLayout | null | undefined): { layout: CombatMapLayout | null | undefined; sprites: LazyState<SpriteKit>["status"] } {
  const needed = needsSpriteKit(layout);
  const { status } = useSpriteKit(needed);
  const waiting = needed && status === "loading";
  const [shown, setShown] = useState(waiting ? undefined : layout);
  // Kept during render (no effect, CL7), and only until the kit is loaded: from then on nothing ever waits.
  if (!waiting && status !== "ready" && shown !== layout) setShown(layout);
  if (!waiting) return { layout, sprites: needed ? status : "ready" };
  return { layout: shown && layout && shown._id === layout._id ? shown : undefined, sprites: status };
}
