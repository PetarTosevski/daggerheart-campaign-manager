// Sharp world maps on large screens (plan world-map-hd, WM2). WM1 upscaled the built-in world maps offline
// (map-hd.generated.json: Witherwild 4x, the rest 2x). The World Map draws a map as a CSS background stretched to the
// map's CSS width, so the large file is worth its 7-11 MB only when the map is drawn wider, in device pixels, than the
// 1x file is: map CSS width x devicePixelRatio x the root CSS zoom > the 1x width (a 4K TV, the map zoomed in, a 2x
// screen). Phones and laptops at fit load exactly the 1x file, as before. Uploaded custom maps never use it.

import { useEffect, useState, useSyncExternalStore } from "react";

import { rootScale } from "../css-zoom";
import { TOUCH_QUERY } from "../zoom-media.mjs";
import generated from "./map-hd.generated.json";

/** A large copy of a built-in world map: its public path and pixel size. */
export type HdMap = { path: string; width: number; height: number };

const HD_MAPS: Record<string, HdMap> = generated;

/** How long the drawn width must stay still before the pick looks at it again (not on every wheel tick). */
export const HD_SETTLE_MS = 150;

/** The large file listed for `frameId`, if WM1 made one. */
export function hdMapFor(frameId: string): HdMap | null {
  return HD_MAPS[frameId] ?? null;
}

const positive = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

/**
 * The large file to draw for `frameId`, or null for the 1x one: only for a built-in map (`custom` false) whose drawn
 * width in device pixels (`drawnWidth` CSS px x `devicePixelRatio` x `rootZoom`) is greater than the 1x file's width
 * (`baseWidth`), and only when the large file is wider than the 1x one. Bad inputs (NaN, 0, negative) never pick it.
 */
export function pickHdMap({
  frameId,
  custom,
  baseWidth,
  drawnWidth,
  devicePixelRatio,
  rootZoom,
}: {
  frameId: string;
  custom: boolean;
  baseWidth: number;
  drawnWidth: number;
  devicePixelRatio: number;
  rootZoom: number;
}): HdMap | null {
  if (custom) return null;
  const hd = hdMapFor(frameId);
  const base = positive(baseWidth);
  if (!hd || base === 0 || hd.width <= base) return null;
  const device = positive(drawnWidth) * positive(devicePixelRatio) * positive(rootZoom);
  return device > base ? hd : null;
}

// ---- the browser side: device scale, settled width, preloading.

/** devicePixelRatio x the root CSS zoom (css-zoom.ts). */
function measureDeviceScale(): number {
  return (window.devicePixelRatio || 1) * rootScale();
}

let deviceScale = 0;
const deviceListeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;

/**
 * Watches what changes the device scale, as the Combat Map's render scale does (map-canvas.tsx): a move to a screen
 * with another pixel density (matchMedia on the current resolution, re-armed after each change), the Text size
 * preference (html[data-text-size]) and a switch between mouse and touch (the root zoom follows `pointer: coarse`).
 */
function watchDeviceScale(): () => void {
  let resolution: MediaQueryList | null = null;
  const arm = () => {
    resolution?.removeEventListener("change", changed);
    // A pixel-density query, not a width or height one, so it needs no screenQuery (tests/unit/zoom-media.test.ts).
    resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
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
  const pointer = window.matchMedia(TOUCH_QUERY);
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
  if (typeof window.matchMedia === "function") stopWatching ??= watchDeviceScale();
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

/** `value` once it has been still for HD_SETTLE_MS (a debounce: the state follows from a timer, never in the effect). */
function useSettled(value: number): number {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (settled === value) return;
    const timer = window.setTimeout(() => setSettled(value), HD_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [value, settled]);
  return settled;
}

// Large files fetched and decoded in this page, kept for its life: once a map has switched to its large file it stays
// on it (no switching back and forth when zooming out), and a second visit draws it at once.
const decoded = new Set<string>();
const loading = new Set<string>();
const decodedListeners = new Set<() => void>();

/** Fetches and decodes `path` once; the World Map swaps to it only when it is ready, so the 1x file stays meanwhile. */
function preload(path: string) {
  if (decoded.has(path) || loading.has(path)) return;
  loading.add(path);
  const image = new Image();
  image.src = path;
  image
    .decode()
    .then(() => {
      decoded.add(path);
      for (const listener of decodedListeners) listener();
    })
    .catch(() => {
      // Not loaded (offline, too large to decode): keep the 1x file; a later pick may try again.
    })
    .finally(() => loading.delete(path));
}

function subscribeDecoded(listener: () => void): () => void {
  decodedListeners.add(listener);
  return () => decodedListeners.delete(listener);
}

/**
 * The URL the World Map draws: `baseUrl` (the 1x file, or an uploaded map), or the frame's large file once the map,
 * drawn `drawnWidth` CSS px wide, has needed it after settling and the file has loaded. `frameId` null (an uploaded
 * map, no published map) never uses a large file.
 */
export function useWorldMapUrl(baseUrl: string | null, frameId: string | null, baseWidth: number, drawnWidth: number): string | null {
  const device = useSyncExternalStore(subscribeDeviceScale, readDeviceScale, () => 1);
  const settled = useSettled(drawnWidth);
  const hd = baseUrl && frameId ? hdMapFor(frameId) : null;
  const ready = useSyncExternalStore(subscribeDecoded, () => (hd ? decoded.has(hd.path) : false), () => false);
  // devicePixelRatio and the root zoom come in as one product; the pick multiplies them.
  const wanted = baseUrl && frameId && !ready ? pickHdMap({ frameId, custom: false, baseWidth, drawnWidth: settled, devicePixelRatio: device, rootZoom: 1 }) : null;
  const want = wanted?.path ?? null;
  useEffect(() => {
    if (want) preload(want);
  }, [want]);
  return hd && ready ? hd.path : baseUrl;
}
