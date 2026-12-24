"use client";

import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";

import { cssScale } from "@/lib/css-zoom";

/** Zoom 1 = the map as wide as the viewport (the board's zoom). `x`, `y`: the map's top-left in viewport pixels. */
export type View = { z: number; x: number; y: number; /** viewport width the view was computed for */ w: number };

export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 6;
/** A width change up to this many px is a scrollbar, not a resize: keep the view instead of refitting. */
export const SCROLLBAR_SLACK = 24;

/** The round zoom levels the zoom buttons and the +/− keys step along (dcm-yzxx); wheel and pinch stay continuous. */
export const ZOOM_LADDER = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6] as const;

/**
 * The next zoom along `ZOOM_LADDER` from `z` (for example the fit zoom, 1.02): `dir` 1 goes to the next round value
 * above the shown whole percent, −1 to the next below, so the label always changes. Clamped to MIN_ZOOM..MAX_ZOOM
 * (below 30% there is no ladder value left, so − lands on MIN_ZOOM itself).
 */
export function zoomStep(z: number, dir: 1 | -1): number {
  const shown = Math.round(z * 100);
  const clamp = (n: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, n));
  if (dir > 0) {
    const next = ZOOM_LADDER.find((s) => Math.round(s * 100) > shown);
    return clamp(next ?? MAX_ZOOM);
  }
  const prev = [...ZOOM_LADDER].reverse().find((s) => Math.round(s * 100) < shown);
  return clamp(prev ?? MIN_ZOOM);
}

/** The same zoom and the same map point in view after the viewport width changes from `from` to `to`. */
export function rescaleView(view: Omit<View, "w">, from: number, to: number): Omit<View, "w"> {
  const r = from > 0 ? to / from : 1;
  return { z: view.z, x: view.x * r, y: view.y * r };
}

/**
 * Pan and zoom for the World map viewport: wheel zoom anchored on the cursor,
 * drag and two-finger pinch (driven by the caller's pointer handlers), buttons
 * and keyboard. `aspect` is the map's height / width.
 */
export function usePanZoom(viewport: RefObject<HTMLDivElement | null>, aspect: number) {
  const [view, setViewState] = useState<View>({ z: 1, x: 0, y: 0, w: 0 });
  const viewRef = useRef(view);

  function size() {
    const el = viewport.current;
    return el ? { w: el.clientWidth, h: el.clientHeight } : { w: 1, h: 1 };
  }

  function setView(next: Omit<View, "w">) {
    const { w, h } = size();
    const mw = w * next.z;
    const mh = mw * aspect;
    // Keep at least 80 px of the map in view.
    const keep = 80;
    const clamped = {
      z: next.z,
      x: Math.min(w - keep, Math.max(keep - mw, next.x)),
      y: Math.min(h - keep, Math.max(keep - mh, next.y)),
      w,
    };
    viewRef.current = clamped;
    setViewState(clamped);
  }

  function fitZoom() {
    const { w, h } = size();
    return Math.min(1, h / (w * aspect));
  }

  function fit() {
    const { w, h } = size();
    const z = fitZoom();
    setView({ z, x: (w - w * z) / 2, y: (h - w * z * aspect) / 2 });
  }

  /** Zooms to `nz`, keeping the map point under (cx, cy) (viewport px; default the centre) still. */
  function zoomAt(nz: number, cx?: number, cy?: number) {
    const { w, h } = size();
    const cur = viewRef.current;
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nz));
    const px = cx ?? w / 2;
    const py = cy ?? h / 2;
    const fx = (px - cur.x) / (w * cur.z);
    const fy = (py - cur.y) / (w * cur.z * aspect);
    setView({ z, x: px - fx * w * z, y: py - fy * w * z * aspect });
  }

  /** The zoom buttons and +/− keys: one step along `ZOOM_LADDER`, about the viewport's centre. */
  function stepZoom(dir: 1 | -1) {
    zoomAt(zoomStep(viewRef.current.z, dir));
  }

  function panBy(dx: number, dy: number) {
    setView({ ...viewRef.current, x: viewRef.current.x + dx, y: viewRef.current.y + dy });
  }

  /** Centres a map point given in percent, optionally at a zoom. */
  function centreOn(xPct: number, yPct: number, z = viewRef.current.z) {
    const { w, h } = size();
    const mw = w * z;
    setView({ z, x: w / 2 - (xPct / 100) * mw, y: h / 2 - (yPct / 100) * mw * aspect });
  }

  /** The last `holdView` change: the view before it and the one it led to. */
  const held = useRef<{ from: View; to: View } | null>(null);
  /**
   * Call before the viewport's height changes on purpose (hiding or showing the full-screen controls), and the returned
   * function once it has. A map shown whole is fitted again; a zoomed-in one keeps its zoom and the point in its centre;
   * and undoing the change without having moved the map gives back the view from before it.
   */
  function holdView(): () => void {
    const from = viewRef.current;
    const h = size().h;
    const whole = from.z <= fitZoom() + 0.002;
    const back = held.current?.to === from && held.current.from.w === from.w ? held.current.from : null;
    return () => {
      if (back) setView(back);
      else if (whole) fit();
      else panBy(0, (size().h - h) / 2);
      held.current = { from, to: viewRef.current };
    };
  }

  const onFit = useEffectEvent(fit);
  const onRescale = useEffectEvent((from: number, to: number) => setView(rescaleView(viewRef.current, from, to)));
  const onWheel = useEffectEvent((e: WheelEvent) => {
    if (e.shiftKey) return;
    const fz = fitZoom();
    // Fully zoomed out, scrolling down moves the page.
    if (e.deltaY > 0 && viewRef.current.z <= fz + 0.002) return;
    e.preventDefault();
    const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    // The view is in the viewport's CSS px: client px over its scale (the root zoom; dcm-1i3z).
    const el = viewport.current!;
    const r = el.getBoundingClientRect();
    const k = cssScale(el);
    zoomAt(Math.max(fz, viewRef.current.z * Math.exp(-d * 0.0015)), (e.clientX - r.left) / k, (e.clientY - r.top) / k);
  });

  // Fit on mount and when the map's aspect changes (a new image).
  useEffect(() => {
    const id = requestAnimationFrame(() => onFit());
    return () => cancelAnimationFrame(id);
  }, [aspect]);

  // Refit when the viewport resizes (window, full screen); wheel zoom anchored on the cursor.
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    // Refit only on a real width change (window, full screen). A height change or a scrollbar
    // appearing (the paint toolbar makes the page scroll) keeps the GM's zoom and pan.
    let lastWidth = el.clientWidth;
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            const w = el.clientWidth;
            if (w === lastWidth) return;
            const prev = lastWidth;
            lastWidth = w;
            if (Math.abs(w - prev) > SCROLLBAR_SLACK) onFit();
            else onRescale(prev, w);
          });
    observer?.observe(el);
    const wheel = (e: WheelEvent) => onWheel(e);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer?.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, [viewport]);

  return { view, viewRef, setView, fit, zoomAt, stepZoom, panBy, centreOn, holdView };
}
