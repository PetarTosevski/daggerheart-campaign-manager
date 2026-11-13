import { useEffect, useState } from "react";

import { paintWalls, wallBounds, type PaintWall, type WallLook } from "../../../../../src/lib/combat-map/walls-painter";
import type { MapRect } from "../../../../../src/lib/combat-map/painter";

import { SkiaMapCanvas } from "./canvas/context";
import { loadSkia, type SkImage } from "./canvas/skia-runtime";
import type { CombatMapLayout } from "./contract";
import { baseCell } from "./paint-layout";
import { paintStats } from "./paint-stats";

/**
 * Drawn walls on the phone (plan map-editor ME12): the website's wall painter (`walls-painter.ts`, ME7) run through the
 * Skia 2D adapter into one transparent image, cropped to the squares the walls cover and drawn over the terrain and
 * under the fog, exactly as the website's wall canvas. Players never get an unrevealed secret door: the server sends
 * it as a plain wall (`combatMapWalls.list`, ME4), so it is painted as one.
 */

/** Classic and uploaded image maps draw clean Classic walls; Sprites maps the Sprites look (ME7). */
export function wallLook(layout: Pick<CombatMapLayout, "source" | "style">): WallLook {
  return layout.source !== "image" && layout.style === "sprites" ? "sprites" : "classic";
}

/** The squares the walls' drawing covers, clipped to the map, or null when nothing of it is on the map. */
export function wallsRect(walls: readonly PaintWall[], w: number, h: number): MapRect | null {
  const b = wallBounds(walls);
  if (b === null) return null;
  const x0 = Math.max(0, b.x);
  const y0 = Math.max(0, b.y);
  const x1 = Math.min(w, b.x + b.w);
  const y1 = Math.min(h, b.y + b.h);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** What the wall painter reads, as text: equal keys paint the same picture. Null when there is nothing to paint. */
export function wallsKey(walls: readonly PaintWall[], look: WallLook, w: number, h: number): string | null {
  if (walls.length === 0) return null;
  return JSON.stringify([look, w, h, walls.map((r) => [r.kind, r.points, r.open ?? false, r.revealed ?? false, r.side ?? null, r.style ?? null])]);
}

/** The walls over the map: a Skia image and its rectangle in squares. */
export type WallsPicture = { image: SkImage; x: number; y: number; w: number; h: number; cell: number };

/**
 * Paints the runs once into a transparent image at the base map's pixels per square (`baseCell`, so a 64 x 64 map's
 * walls stay within the base map's 2048 px), cropped to `wallsRect`. Null when no wall is on the map.
 */
export async function paintWallsImage(walls: readonly PaintWall[], w: number, h: number, look: WallLook): Promise<WallsPicture | null> {
  const painted = await paintWallsCanvas(walls, w, h, look);
  if (painted === null) return null;
  const { canvas, rect, cell } = painted;
  return { image: canvas.snapshot(), x: rect.x, y: rect.y, w: rect.w, h: rect.h, cell };
}

/** The painting step of `paintWallsImage`, its canvas kept (tests read its pixels). */
export async function paintWallsCanvas(
  walls: readonly PaintWall[],
  w: number,
  h: number,
  look: WallLook,
): Promise<{ canvas: SkiaMapCanvas; rect: MapRect; cell: number } | null> {
  const rect = wallsRect(walls, w, h);
  if (rect === null) return null;
  const skia = await loadSkia();
  const cell = baseCell(w, h);
  const canvas = new SkiaMapCanvas(skia, rect.w * cell, rect.h * cell);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Skia surface has no 2d context");
  paintWalls(ctx as unknown as CanvasRenderingContext2D, walls, { cell, look, origin: { x: rect.x, y: rect.y } });
  paintStats.walls += 1;
  return { canvas, rect, cell };
}

/** Repaints the walls only when the painter's input changes (`wallsKey`), never for tokens, fog or gestures. */
export function useWallsPicture(walls: readonly PaintWall[], layout: Pick<CombatMapLayout, "w" | "h" | "source" | "style">): WallsPicture | null {
  const look = wallLook(layout);
  const key = wallsKey(walls, look, layout.w, layout.h);
  const [painted, setPainted] = useState<{ key: string; picture: WallsPicture | null } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    void paintWallsImage(walls, layout.w, layout.h, look).then((picture) => {
      if (!cancelled) setPainted({ key, picture });
    });
    return () => {
      cancelled = true;
    };
    // `key` stands for the walls, look and size the painter reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (key === null || painted === null) return null;
  // Keep the previous picture until the new one is ready (no flash when a door opens).
  return painted.picture;
}
