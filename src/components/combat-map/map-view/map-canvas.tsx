"use client";

import { useQuery } from "convex/react";
import { useParams } from "next/navigation";
import { Component, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import {
  objectBounds,
  paintMap,
  paintMapRect,
  paintObjectsOver,
  prepareMap,
  terrainDirtyRect,
  unionRect,
  withObjects,
  type MapRect,
  type PreparedMap,
} from "@/lib/combat-map/painter";
import {
  loadClassicTextures,
  paintTexturedMap,
  prepareTextures,
  textureUrls,
  withTextures,
  type ClassicTextures,
  type TexturedPrepared,
} from "@/lib/combat-map/classic-texture-core";
import { PaintWorkerClient, canPaintOffThread } from "@/lib/combat-map/paint-worker-client";
import type { PaintObject, PaintSpec, PaintedTerrain } from "@/lib/combat-map/raster";
import type * as sprites from "@/lib/combat-map/sprites/painter";
import { renderScale } from "@/lib/combat-map/render-scale";
import { paintWalls, wallBounds, type PaintWall, type WallLook } from "@/lib/combat-map/walls-painter";
import { rootScale } from "@/lib/css-zoom";
import { prefersReducedMotion } from "@/lib/use-reduced-motion";
import { TOUCH_QUERY } from "@/lib/zoom-media.mjs";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { CombatMapLayout } from "../../../../convex/combatMaps";
import type { ImageGrid } from "./grid";
import { hasPackSetting, hasUploadedRefs, toPaintSpec, toSpritePaintSpec } from "./paint-spec";
import { needsSpriteKit, useSpriteKit, type SpriteKit } from "./sprite-kit";

/**
 * CSS pixels per square on the map (the painter's and the board's CELL); zoom scales it with CSS. The canvas's backing
 * store draws MAP_CELL x the render scale (useRenderScale) pixels per square.
 */
export const MAP_CELL = 48;

/** How long the board zoom must stay still before the canvases repaint at its render scale (not on every wheel tick). */
const ZOOM_SETTLE_MS = 150;

// ---- render scale (plan sharp-4k HD1): devicePixelRatio x the root CSS zoom x the settled board zoom.

/** The screen's device pixels per CSS pixel of the page: devicePixelRatio x the root zoom (css-zoom.ts). */
function measureDeviceScale(): number {
  return (window.devicePixelRatio || 1) * rootScale();
}

let deviceScale = 0;
const deviceListeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;

/**
 * Watches what changes the device scale: a move to a screen with another pixel density (matchMedia on the current
 * resolution, re-armed after each change), the Text size preference (html[data-text-size]) and a switch between mouse
 * and touch (the root zoom follows `pointer: coarse`).
 */
function watchDeviceScale(): () => void {
  let resolution: MediaQueryList | null = null;
  const arm = () => {
    resolution?.removeEventListener("change", changed);
    // A pixel-density query, not a width or height one, so it needs no screenQuery (tests/unit/zoom-media.test.ts).
    const query = `(resolution: ${window.devicePixelRatio || 1}dppx)`;
    resolution = window.matchMedia(query);
    resolution.addEventListener("change", changed);
  };
  function changed() {
    arm();
    const next = measureDeviceScale();
    if (next === deviceScale) return;
    deviceScale = next;
    for (const listener of deviceListeners) listener();
  }
  arm();
  const query = TOUCH_QUERY;
  const pointer = window.matchMedia(query);
  pointer.addEventListener("change", changed);
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-text-size", "style", "class"] });
  return () => {
    resolution?.removeEventListener("change", changed);
    pointer.removeEventListener("change", changed);
    observer.disconnect();
  };
}

function subscribeDeviceScale(listener: () => void): () => void {
  deviceListeners.add(listener);
  stopWatching ??= watchDeviceScale();
  return () => {
    deviceListeners.delete(listener);
    if (deviceListeners.size > 0) return;
    stopWatching?.();
    stopWatching = null;
    deviceScale = 0;
  };
}

/** Measured once and then kept until a watched change (a layout read on every render would be costly). */
function readDeviceScale(): number {
  if (deviceScale === 0) deviceScale = measureDeviceScale();
  return deviceScale;
}

/** devicePixelRatio x the root CSS zoom, live (1 on the server). */
export function useDeviceScale(): number {
  return useSyncExternalStore(subscribeDeviceScale, readDeviceScale, () => 1);
}

/**
 * The board zoom once it has been still for ZOOM_SETTLE_MS (a debounce: the state follows the zoom from a timer, never
 * during the effect). Until then the canvases keep their backing store, scaled with CSS as before.
 */
function useSettledZoom(zoom: number): number {
  const [settled, setSettled] = useState(zoom);
  useEffect(() => {
    if (settled === zoom) return;
    const timer = window.setTimeout(() => setSettled(zoom), ZOOM_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [zoom, settled]);
  return settled;
}

/**
 * The render scale k of a board canvas `width` x `height` CSS pixels big at zoom 1 (render-scale.ts): the canvas
 * draws k backing-store pixels per CSS pixel. `followZoom` false leaves the board zoom out (the fog: a blur has
 * nothing to gain from it).
 */
export function useRenderScale(width: number, height: number, zoom: number, followZoom = true): number {
  const device = useDeviceScale();
  const settled = useSettledZoom(followZoom ? zoom : 1);
  return renderScale(device, settled, width, height);
}

/** The dark the board draws past an uploaded image's edge. */
const OFF_IMAGE = "#0b1214";

/** How long the map fades in after its style changed (none with reduced motion). */
const STYLE_FADE_MS = 220;

type Painted = {
  /** Terrain inputs: a change repaints everything. */
  structure: string;
  /** Backing-store pixels per square (MAP_CELL x the render scale): a change repaints everything. */
  cell: number;
  spec: PaintSpec;
  paint: PaintedTerrain;
  prepared: PreparedMap;
  objects: Map<string, PaintObject>;
  /** The areas' textures and their loaded tiles (RB19); absent when no area of the map has a texture. */
  textures?: ClassicTextures;
  /** Their texture plan for dirty-rect repaints; null without textures. */
  textured: TexturedPrepared | null;
};

/** The Sprites style's paint state (sprite packs P6). */
type SpritePainted = {
  structure: string;
  cell: number;
  spec: sprites.SpritePaintSpec;
  paint: PaintedTerrain;
  prepared: sprites.SpritePreparedMap;
  objects: Map<string, sprites.SpritePaintObject>;
};

/**
 * A Classic full repaint on its way from the paint worker (HD5): the canvas still shows the previous picture. `key`
 * stands for the inputs it was asked for; `fade` is the style switch's fade-in, played when the picture arrives.
 */
type ClassicPending = { style: "classic-pending"; job: number; key: string; fade: boolean };

type CanvasState = { style: "classic"; painted: Painted } | ClassicPending | { style: "sprites"; painted: SpritePainted } | null;

const NO_UPLOADS: sprites.UploadedSprites = new Map();

/** Squares whose painted terrain differs between two cell maps, as one bounding rectangle, or null. */
function paintDiff(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): MapRect | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const touch = (key: string) => {
    const [x, y] = key.split(",").map(Number) as [number, number];
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const key in a) if (a[key] !== b[key]) touch(key);
  for (const key in b) if (!(key in a)) touch(key);
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Squares whose texture ref differs between two texture-cell maps (P9), as one bounding rectangle, or null. */
function refDiff(a: sprites.SpritePaintSpec["textures"], b: sprites.SpritePaintSpec["textures"]): MapRect | null {
  const key = (ref: { builtin: string } | { uploaded: string } | undefined) => (ref === undefined ? "" : "builtin" in ref ? `b:${ref.builtin}` : `u:${ref.uploaded}`);
  const left: Record<string, string> = {};
  const right: Record<string, string> = {};
  for (const k in a ?? {}) left[k] = key(a![k]);
  for (const k in b ?? {}) right[k] = key(b![k]);
  return paintDiff(left, right);
}

/** What a Classic paint compares: the terrain inputs (a change repaints everything), the spec and the objects by id. */
type ClassicInputs = Omit<Painted, "prepared" | "textured">;

/**
 * RB19: a textured area's texture as the sprite loader has it at `cell` (asking starts the load). The texture URLs and
 * which of them have loaded are terrain inputs (an arriving texture repaints the whole map, in the worker).
 */
function classicInputs(layout: CombatMapLayout, paint: PaintedTerrain, cell: number, uploaded: sprites.UploadedSprites, kit: SpriteKit | null): ClassicInputs {
  const spec = toPaintSpec(layout);
  const parts: unknown[] = [layout._id, layout.w, layout.h, layout.seed, layout.base, layout.plankV ?? false, layout.areas];
  const arts = kit?.areaTextureArts(layout.areas, uploaded) ?? null;
  const textures = kit === null || arts === null ? undefined : loadClassicTextures(arts, kit.spriteImages(), cell);
  if (textures !== undefined) parts.push(textureUrls(textures.arts), Object.keys(textures.tiles).sort());
  const structure = JSON.stringify(parts);
  const objects = new Map<string, PaintObject>(layout.objects.map(({ _id, ...o }) => [_id, o]));
  return { structure, cell, spec, paint, objects, ...(textures === undefined ? {} : { textures }) };
}

/** Whether `next` needs the whole map painted again: a change of size, seed, base, areas or render scale. */
function needsFullPaint(canvas: HTMLCanvasElement, prev: Painted, next: ClassicInputs): boolean {
  return prev.structure !== next.structure || prev.cell !== next.cell || canvas.width !== next.spec.w * next.cell;
}

/** The whole map on the main thread (no worker in this browser, or the worker failed), as before HD5. */
function paintFull(canvas: HTMLCanvasElement, next: ClassicInputs): Painted | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  canvas.width = next.spec.w * next.cell;
  canvas.height = next.spec.h * next.cell;
  if (next.textures === undefined) return { ...next, prepared: paintMap(ctx, next.spec, { cell: next.cell, paint: next.paint }), textured: null };
  return { ...next, ...paintTexturedMap(ctx, next.spec, { cell: next.cell, paint: next.paint, textures: next.textures }) };
}

/**
 * Shows the worker's picture of the whole map: the canvas takes its size (which clears the old picture) and draws it
 * 1:1 with an identity transform, so its pixels are the worker's. The bitmap is closed afterwards.
 */
function drawFull(canvas: HTMLCanvasElement, next: ClassicInputs, bitmap: ImageBitmap): Painted | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    return null;
  }
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  // The terrain rasters later dirty-rect repaints reuse (about 20 ms for a 64 x 64 map).
  const prepared = prepareMap(next.spec, next.paint);
  return { ...next, prepared, textured: prepareTextures(prepared, next.textures, next.paint) };
}

/**
 * Repaints only what changed since `prev` with C2's painter (C5's "redraw only the changed area"): an object's old and
 * new bounds, or the squares whose painted terrain changed. Small enough for the main thread.
 */
function paintChanges(canvas: HTMLCanvasElement, prev: Painted, next: ClassicInputs): Painted {
  const ctx = canvas.getContext("2d");
  if (!ctx) return prev;
  const { cell, spec, paint, objects } = next;
  const dirty: MapRect[] = [];
  for (const [id, object] of objects) {
    const old = prev.objects.get(id);
    if (old === undefined) dirty.push(objectBounds(object, cell));
    else if (JSON.stringify(old) !== JSON.stringify(object)) dirty.push(unionRect(objectBounds(old, cell), objectBounds(object, cell)));
  }
  for (const [id, old] of prev.objects) if (!objects.has(id)) dirty.push(objectBounds(old, cell));
  const cellsChanged = paintDiff(prev.paint, paint);
  if (cellsChanged !== null) dirty.push(terrainDirtyRect(cellsChanged));
  if (dirty.length === 0) return { ...prev, spec, objects };
  const prepared = cellsChanged !== null ? prepareMap(spec, paint) : withObjects(prev.prepared, spec.objects ?? []);
  const textured = cellsChanged !== null ? prepareTextures(prepared, next.textures, paint) : prev.textured;
  const opts = withTextures({ cell }, prepared, textured);
  for (const rect of dirty) paintMapRect(ctx, prepared, rect, opts);
  return { ...next, prepared, textured };
}

/**
 * The same for the Sprites style (sprite packs P6): the sprite painter, with the same partial repaints. Objects are
 * compared with their sprite refs; the setting, area textures, texture cells and uploaded sprites are terrain inputs.
 */
function paintSpriteLayout(
  kit: SpriteKit,
  canvas: HTMLCanvasElement,
  layout: CombatMapLayout,
  paint: PaintedTerrain,
  uploaded: sprites.UploadedSprites,
  packExtends: string | null,
  prev: SpritePainted | null,
  cell: number,
): SpritePainted | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return prev;
  const spec = toSpritePaintSpec(layout, uploaded, packExtends);
  const art = kit.spriteImages();
  // Hand-painted texture cells (P9) are not structure: like painted terrain they repaint only the squares they change.
  const structure = JSON.stringify([
    layout._id, layout.w, layout.h, layout.seed, layout.base, layout.plankV ?? false, layout.areas, spec.setting,
    [...uploaded.values()].map((u) => [u._id, u.url]),
  ]);
  const objects = new Map<string, sprites.SpritePaintObject>((spec.objects ?? []).map((o) => [o.id, o]));
  if (prev === null || prev.structure !== structure || prev.cell !== cell || canvas.width !== layout.w * cell) {
    canvas.width = layout.w * cell;
    canvas.height = layout.h * cell;
    const prepared = kit.paintMap(ctx, spec, { cell, paint, art });
    return { structure, cell, spec, paint, prepared, objects };
  }
  const bounds = (o: sprites.SpritePaintObject) => kit.objectBounds(o, spec, cell);
  const dirty: MapRect[] = [];
  for (const [id, object] of objects) {
    const old = prev.objects.get(id);
    if (old === undefined) dirty.push(bounds(object));
    else if (JSON.stringify(old) !== JSON.stringify(object)) dirty.push(unionRect(bounds(old), bounds(object)));
  }
  for (const [id, old] of prev.objects) if (!objects.has(id)) dirty.push(bounds(old));
  const terrainChanged = paintDiff(prev.paint, paint);
  const texturesChanged = refDiff(prev.spec.textures, spec.textures);
  const cellsChanged = terrainChanged && texturesChanged ? unionRect(terrainChanged, texturesChanged) : (terrainChanged ?? texturesChanged);
  if (cellsChanged !== null) dirty.push(terrainDirtyRect(cellsChanged));
  if (dirty.length === 0) return { ...prev, spec, objects };
  const prepared = cellsChanged !== null ? kit.prepareMap(spec, paint) : kit.withObjects(prev.prepared, spec.objects ?? []);
  for (const rect of dirty) kit.paintMapRect(ctx, prepared, rect, { cell, art });
  return { structure, cell, spec, paint, prepared, objects };
}

/** Repaints what the arrived images change: the whole map for a texture, else the objects drawn with them. */
function repaintArrived(kit: SpriteKit, canvas: HTMLCanvasElement, painted: SpritePainted, urls: ReadonlySet<string>) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const art = kit.spriteImages();
  const { cell } = painted;
  const used = kit.mapUrls(painted.prepared, cell);
  if ([...urls].some((url) => used.textures.has(url))) {
    kit.paintMapRect(ctx, painted.prepared, { x: 0, y: 0, w: painted.prepared.w, h: painted.prepared.h }, { cell, art });
    return;
  }
  for (const url of urls) for (const rect of used.objects.get(url) ?? []) kit.paintMapRect(ctx, painted.prepared, rect, { cell, art });
}

/**
 * Draws an uploaded image, the map's objects on it (UL2: with the Classic painter, as a painted map draws them) and its
 * square grid on top (the board: image scaled so one grid square = one map square) at `cell` pixels per square; the grid
 * lines stay one 48 px pixel wide at any render scale.
 */
function paintImage(canvas: HTMLCanvasElement, layout: CombatMapLayout, image: HTMLImageElement | null, grid: ImageGrid, cell: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { w, h } = layout;
  canvas.width = w * cell;
  canvas.height = h * cell;
  ctx.fillStyle = OFF_IMAGE;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (image) {
    const k = cell / grid.cell;
    ctx.drawImage(image, -grid.offsetX * k, -grid.offsetY * k, image.naturalWidth * k, image.naturalHeight * k);
  }
  paintObjectsOver(ctx, toPaintSpec(layout), { cell });
  const line = cell / MAP_CELL;
  ctx.strokeStyle = "rgba(0,0,0,0.3)";
  ctx.lineWidth = line;
  ctx.beginPath();
  for (let x = 0; x <= w; x++) {
    ctx.moveTo(x * cell + line / 2, 0);
    ctx.lineTo(x * cell + line / 2, canvas.height);
  }
  for (let y = 0; y <= h; y++) {
    ctx.moveTo(0, y * cell + line / 2);
    ctx.lineTo(canvas.width, y * cell + line / 2);
  }
  ctx.stroke();
}

/** A short fade-in after the style changed, so the switch reads as one change; skipped with reduced motion (device or account). */
function fadeIn(el: HTMLCanvasElement) {
  if (typeof el.animate !== "function") return;
  if (prefersReducedMotion()) return;
  el.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: STYLE_FADE_MS, easing: "ease-out" });
}

type MapCanvasProps = {
  layout: CombatMapLayout;
  paint: PaintedTerrain;
  image: HTMLImageElement | null;
  grid: ImageGrid | null;
  zoom: number;
  pad: number;
  /**
   * The drawn walls (ME7). Absent: read with `combatMapWalls.list`, from the map's draft when `wallsDraft` is true
   * (default: when `layout` is the draft's, ME5 `draft: true`). Given: drawn as they are, no read (an editor's preview).
   */
  walls?: readonly PaintWall[];
  wallsDraft?: boolean;
};

/**
 * The map itself: C2's painted layout (Classic) or the sprite painter's (Sprites, sprite packs P6), or the uploaded
 * image with the objects and its grid (`grid` may be a drag preview). Positioned at the stage's pad and scaled by `zoom` with CSS;
 * the canvas draws MAP_CELL x the render scale pixels per square (sharp on a HiDPI screen and zoomed in, HD1). A Sprites map that uses uploaded sprites reads their URLs from
 * `combatMapStyle.spriteSources`; if that read fails, the map still draws (those objects Classic).
 */
export function MapCanvas(props: MapCanvasProps) {
  const isImage = props.layout.source === "image";
  const sprite = !isImage && props.layout.style === "sprites";
  // dcm-bxp.86: a pack-setting map reads the sources for the pack's `extends` too. RB19: a Classic map reads them for
  // an uploaded area texture.
  if (!isImage && (hasUploadedRefs(props.layout) || (sprite && hasPackSetting(props.layout)))) {
    return (
      <SourcesBoundary resetKey={props.layout._id} fallback={<CanvasView {...props} uploaded={NO_UPLOADS} />}>
        <WithSources {...props} />
      </SourcesBoundary>
    );
  }
  return <CanvasView {...props} uploaded={NO_UPLOADS} />;
}

/** The uploaded sprites a Sprites map references (GM: labelled rows, player: only those on the live map; D10). */
function WithSources(props: MapCanvasProps) {
  const { campaignId } = useParams<{ campaignId: Id<"campaigns"> }>();
  const sources = useQuery(api.combatMapStyle.spriteSources, { campaignId, mapId: props.layout._id });
  const uploaded = useMemo<sprites.UploadedSprites>(() => (sources ? new Map(sources.sprites.map((s) => [s._id, s])) : NO_UPLOADS), [sources]);
  return <CanvasView {...props} uploaded={uploaded} packExtends={sources?.extends ?? null} />;
}

/** Keeps a failed `spriteSources` read (a map that just stopped being live) from blanking the board. */
class SourcesBoundary extends Component<{ children: ReactNode; fallback: ReactNode; resetKey: string }, { failed: string | null }> {
  state = { failed: null as string | null };

  static getDerivedStateFromError() {
    return { failed: "" };
  }

  static getDerivedStateFromProps(props: { resetKey: string }, state: { failed: string | null }) {
    if (state.failed === "") return { failed: props.resetKey };
    return state.failed !== null && state.failed !== props.resetKey ? { failed: null } : null;
  }

  render() {
    return this.state.failed !== null ? this.props.fallback : this.props.children;
  }
}

function CanvasView({
  layout,
  paint,
  image,
  grid,
  zoom,
  pad,
  uploaded,
  packExtends = null,
  walls,
  wallsDraft,
}: MapCanvasProps & { uploaded: sprites.UploadedSprites; packExtends?: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const state = useRef<CanvasState>(null);
  const isImage = layout.source === "image";
  // SW6: the board shows a map that needs the kit only once it is there; null here = it failed to load (drawn Classic).
  const kit = useSpriteKit(needsSpriteKit(layout)).value;
  const style = !isImage && layout.style === "sprites" && kit !== null ? "sprites" : "classic";
  const gridKey = grid ? `${grid.cell},${grid.offsetX},${grid.offsetY}` : "";
  // A change of render scale (zoom settled, another screen, Text size) is a full repaint, like a structure change.
  const cell = MAP_CELL * useRenderScale(layout.w * MAP_CELL, layout.h * MAP_CELL, zoom);

  // The paint worker (HD5), started on the first Classic full repaint; null where the browser has no OffscreenCanvas
  // or module Worker (the main thread paints, as before). Declared before the paint effect so it runs first.
  const paintWorker = useRef<PaintWorkerClient | null>(null);
  useEffect(() => {
    const client = canPaintOffThread() ? new PaintWorkerClient() : null;
    paintWorker.current = client;
    return () => {
      client?.dispose();
      paintWorker.current = null;
      // A picture that was on its way is lost with the worker: the next paint asks again.
      if (state.current?.style === "classic-pending") state.current = null;
    };
  }, []);

  /**
   * Classic: the whole map (first paint, structure or render scale changed) is painted by the worker while the old
   * picture stays on screen, CSS-scaled; a newer full repaint supersedes it, and any change while one is on its way
   * asks for a new one (the canvas does not show the state a dirty-rect repaint would start from). Small changes are
   * repainted on the main thread.
   */
  function paintClassic(el: HTMLCanvasElement, prev: CanvasState) {
    const next = classicInputs(layout, paint, cell, uploaded, kit);
    const shown = prev?.style === "classic" ? prev.painted : null;
    if (shown !== null && !needsFullPaint(el, shown, next)) {
      state.current = { style: "classic", painted: paintChanges(el, shown, next) };
      return;
    }
    const fade = prev?.style === "sprites" || (prev?.style === "classic-pending" && prev.fade);
    const finish = (painted: Painted | null) => {
      state.current = painted ? { style: "classic", painted } : null;
      if (fade) fadeIn(el);
    };
    const client = paintWorker.current;
    if (client === null) {
      finish(paintFull(el, next));
      return;
    }
    const key = JSON.stringify([next.structure, cell, next.spec.objects, paint]);
    if (prev?.style === "classic-pending" && prev.key === key && client.isPending(prev.job)) return;
    const pending: ClassicPending = { style: "classic-pending", job: 0, key, fade };
    state.current = pending;
    pending.job = client.request(
      { spec: next.spec, paint, cell, ...(next.textures === undefined ? {} : { textures: next.textures }) },
      {
        onBitmap: (bitmap) => {
          // Only the newest request's picture, onto the canvas it was asked for.
          if (state.current !== pending || canvas.current !== el) bitmap.close();
          else finish(drawFull(el, next, bitmap));
        },
        onFail: () => {
          if (state.current === pending && canvas.current === el) finish(paintFull(el, next));
        },
      },
    );
  }

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const prev = state.current;
    if (isImage) {
      state.current = null;
      paintImage(el, layout, image, grid ?? { cell: MAP_CELL, offsetX: 0, offsetY: 0 }, cell);
    } else if (style === "sprites" && kit !== null) {
      const painted = paintSpriteLayout(kit, el, layout, paint, uploaded, packExtends, prev?.style === "sprites" ? prev.painted : null, cell);
      state.current = painted ? { style, painted } : null;
    } else {
      paintClassic(el, prev);
      return;
    }
    paintWorker.current?.cancel();
    if (prev !== null && !isImage && prev.style !== style) fadeIn(el);
    // gridKey stands for `grid` (a new object on every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, paint, image, isImage, gridKey, style, uploaded, packExtends, cell, kit]);

  // Sprites: repaint what an image changes once it has loaded (batched per frame); until then it draws Classic.
  useEffect(() => {
    if (style !== "sprites" || kit === null) return;
    let arrived = new Set<string>();
    let frame = 0;
    const unsubscribe = kit.spriteImages().subscribe((url) => {
      arrived.add(url);
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const urls = arrived;
        arrived = new Set();
        const el = canvas.current;
        const current = state.current;
        if (el && current?.style === "sprites") repaintArrived(kit, el, current.painted, urls);
      });
    });
    return () => {
      unsubscribe();
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [style, kit]);

  // Classic (RB19): a textured area's texture that arrives repaints the whole map (its loaded tiles are terrain inputs).
  const classicUrls = useMemo(() => {
    if (style !== "classic" || isImage || kit === null) return "";
    const arts = kit.areaTextureArts(layout.areas, uploaded);
    return arts === null ? "" : textureUrls(arts).join("\n");
  }, [style, isImage, layout.areas, uploaded, kit]);
  useEffect(() => {
    if (classicUrls === "" || kit === null) return;
    const wanted = new Set(classicUrls.split("\n"));
    let frame = 0;
    const unsubscribe = kit.spriteImages().subscribe((url) => {
      if (!wanted.has(url) || frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const el = canvas.current;
        if (el) paintClassic(el, state.current);
      });
    });
    return () => {
      unsubscribe();
      if (frame !== 0) cancelAnimationFrame(frame);
    };
    // paintClassic reads layout, paint, cell and uploaded: a change of any of them re-subscribes with the fresh one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classicUrls, layout, paint, cell, uploaded, kit]);

  const step = MAP_CELL * zoom;
  const walled: WallsCanvasProps = { layout, zoom, pad, cell, look: style === "sprites" ? "sprites" : "classic" };
  return (
    <>
      <canvas
        ref={canvas}
        className="cm-canvas"
        data-testid="combat-map-canvas"
        data-style={style}
        data-scale={cell / MAP_CELL}
        aria-hidden="true"
        style={{ left: pad * step, top: pad * step, width: layout.w * step, height: layout.h * step }}
      />
      {walls !== undefined ? (
        <WallsCanvas {...walled} walls={walls} />
      ) : (
        <SourcesBoundary resetKey={`${layout._id}:${String(wallsDraft ?? layout.draft === true)}`} fallback={null}>
          <QueriedWalls {...walled} draft={wallsDraft ?? layout.draft === true} />
        </SourcesBoundary>
      )}
    </>
  );
}

// ---- drawn walls (plan map-editor ME7): their own canvas over the map, so the terrain's paint (the HD5 worker, the
// dirty-rect repaints) never has to know about them, and a wall edit repaints only the walls.

type WallsCanvasProps = { layout: CombatMapLayout; zoom: number; pad: number; cell: number; look: WallLook };

const NO_WALLS: readonly PaintWall[] = [];

/** The map's wall runs from the server: the published map's, or (GM editor) its draft's. A failed read draws none. */
function QueriedWalls({ draft, ...props }: WallsCanvasProps & { draft: boolean }) {
  const { campaignId } = useParams<{ campaignId: Id<"campaigns"> }>();
  const data = useQuery(api.combatMapWalls.list, { campaignId, mapId: props.layout._id, ...(draft ? { draft: true } : {}) });
  return <WallsCanvas {...props} walls={data?.walls ?? NO_WALLS} />;
}

/**
 * The walls on a transparent canvas cropped to the squares they cover (wallBounds, clipped to the map), at the map's
 * render scale; nothing at all without walls. Above the map canvas, under the areas, tokens and fog.
 */
function WallsCanvas({ layout, zoom, pad, cell, look, walls }: WallsCanvasProps & { walls: readonly PaintWall[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useMemo(() => {
    const b = wallBounds(walls);
    if (b === null) return null;
    const x = Math.max(0, b.x);
    const y = Math.max(0, b.y);
    const w = Math.min(layout.w, b.x + b.w) - x;
    const h = Math.min(layout.h, b.y + b.h) - y;
    return w > 0 && h > 0 ? { x, y, w, h } : null;
  }, [walls, layout.w, layout.h]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || box === null) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    // Setting the size clears the canvas, also when it is unchanged.
    el.width = box.w * cell;
    el.height = box.h * cell;
    paintWalls(ctx, walls, { cell, look, origin: { x: box.x, y: box.y } });
  }, [walls, box, cell, look]);

  if (box === null) return null;
  const step = MAP_CELL * zoom;
  return (
    <canvas
      ref={canvas}
      className="cm-canvas"
      data-testid="combat-map-walls"
      data-scale={cell / MAP_CELL}
      aria-hidden="true"
      style={{ left: (pad + box.x) * step, top: (pad + box.y) * step, width: box.w * step, height: box.h * step, pointerEvents: "none" }}
    />
  );
}
