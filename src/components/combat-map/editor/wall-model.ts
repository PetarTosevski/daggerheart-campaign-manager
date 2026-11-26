/**
 * The map editor's wall tools (plan map-editor ME8), pure: no React, no DOM, no Convex, so every rule is unit-tested
 * with mouse, pen and touch input. `wall-tools.tsx` wires it to the editor layer and the Edit tools card.
 *
 * Four modes:
 * - Draw: click or tap each corner of a run; double-click, double-tap, Enter or Done finishes it; tapping the first
 *   corner again closes the run (a room). A drag draws one straight segment. The run is drawn with the picked kind,
 *   style and (one-way walls) open side.
 * - Add door / window / secret door / low wall / one-way (answer B6): tap a wall to put a one-square opening of that
 *   kind into it, centred where it was tapped (the run is split around it, so the rest keeps its id).
 * - Edit points: tap a run to select it and mark where Split cuts it; drag a vertex handle of any run.
 * Corner handles show on every run while the Walls tool is in use (answer B7); Edit points grabs them.
 * Snap (on by default) puts points on square corners and edge midpoints; Shift turns it off (or on) for that click.
 *
 * Every edit is one undo step (`history.ts`): a run, an opening (one `insertOpening`, MF1), a vertex move, a split.
 */

import { openingParts, type WallStyle, type WallView } from "../../../../convex/lib/combatMapWalls";
import type { WallKind, WallSide } from "../../../lib/domain/combat-map/walls";
import { inverseOf, isOptimisticId, type Intent, type Snapshot, type Step, type StepItem, type WallSpec } from "./history";
import { clickSelect, selectedIds, wallAt, WALL_PICK_SQUARES, type GestureEffect, type PointerKind, type Selection, type SelectionItem } from "./selection";

export type Pt = [number, number];

/** Points per run (convex/lib/combatMapWalls.ts MAX_WALL_POINTS; the server refuses more). */
export const MAX_RUN_POINTS = 64;
/** An opening's length along the wall, in squares. */
export const OPENING_SQUARES = 1;
/** A second tap this soon (ms) and this close (client px, x2 for touch) finishes the run. */
export const DOUBLE_TAP_MS = 300;
export const DOUBLE_TAP_PX = 12;
/** How far (client px) from a vertex a press grabs it. */
export const HANDLE_PX: Readonly<Record<PointerKind, number>> = { mouse: 8, pen: 10, touch: 20 };

/** The kinds, in the picker's order, with their names. */
export const WALL_KIND_LABEL: Readonly<Record<WallKind, string>> = {
  wall: "Wall",
  door: "Door",
  window: "Window",
  secret: "Secret door",
  low: "Low wall",
  oneway: "One-way",
};
export const WALL_KIND_ORDER: readonly WallKind[] = ["wall", "door", "window", "secret", "low", "oneway"];

/** The styles (convex/lib/combatMapWalls.ts WALL_STYLES), null = the renderer's default. */
export const WALL_STYLE_OPTIONS: readonly { style: WallStyle | null; label: string }[] = [
  { style: null, label: "Default" },
  { style: "stone", label: "Stone" },
  { style: "wood", label: "Wood" },
  { style: "cave", label: "Cave" },
  { style: "hedge", label: "Hedge" },
];

/** The kinds an opening tool cuts into a run (answer B6: every kind but a plain wall), in the card's order. */
export type OpeningKind = Exclude<WallKind, "wall">;
export const OPENING_KINDS: readonly OpeningKind[] = ["door", "window", "secret", "low", "oneway"];

export type WallMode = "draw" | OpeningKind | "edit";

/** Whether a mode is one of the opening tools. */
export const isOpeningMode = (mode: WallMode): mode is OpeningKind => mode !== "draw" && mode !== "edit";

/** Where Split cuts a run: at its inner point `index` (`at` null), or at `at` on segment `index`. */
export type SplitMarker = { wallId: string; index: number; at: Pt | null };

/** The wall tool's settings and the run being drawn (kept in the editor state, shared by the card and the layer). */
export type WallToolState = {
  mode: WallMode;
  kind: WallKind;
  style: WallStyle | null;
  side: WallSide;
  snap: boolean;
  /** The map the run being drawn belongs to (another map's corners are ignored). */
  mapId: string | null;
  /** The run being drawn: its corners so far, in squares. */
  points: readonly Pt[];
  /** The last tap while drawing (client px, ms), for a double tap. */
  lastTap: { t: number; x: number; y: number } | null;
  marker: SplitMarker | null;
};

export const INITIAL_WALL_TOOL: WallToolState = {
  mode: "draw",
  kind: "wall",
  style: null,
  side: "left",
  snap: true,
  mapId: null,
  points: [],
  lastTap: null,
  marker: null,
};

/** The corners drawn so far on `mapId` (none when they belong to another map). */
export const drawnPoints = (tool: WallToolState, mapId: string): readonly Pt[] => (tool.mapId === mapId ? tool.points : []);

// ---------------------------------------------------------------- geometry

const EPS = 1e-6;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
/** Points are kept to 1/1000 square (no float noise in stored runs). */
const tidy = (n: number) => Math.round(n * 1000) / 1000;
const samePt = (a: readonly number[], b: readonly number[]) => Math.abs(a[0]! - b[0]!) < EPS && Math.abs(a[1]! - b[1]!) < EPS;

/** Whether snapping applies to one click: the toggle, flipped while Shift is held. */
export const snapOn = (toggle: boolean, shift: boolean): boolean => toggle !== shift;

/** The nearest square corner or edge midpoint (never a square's centre), on the map. */
export function snapPoint(x: number, y: number, w: number, h: number): Pt {
  const candidates: Pt[] = [
    [Math.round(x), Math.round(y)],
    [Math.round(x - 0.5) + 0.5, Math.round(y)],
    [Math.round(x), Math.round(y - 0.5) + 0.5],
  ];
  let best = candidates[0]!;
  let bestD = Infinity;
  for (const c of candidates) {
    const p: Pt = [clamp(c[0], 0, w), clamp(c[1], 0, h)];
    const d = Math.hypot(p[0] - x, p[1] - y);
    if (d < bestD - EPS) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/** Where a click at (x, y) squares puts a point: snapped, or as it is (on the map either way). */
export function placeWallPoint(x: number, y: number, w: number, h: number, snap: boolean): Pt {
  return snap ? snapPoint(x, y, w, h) : [tidy(clamp(x, 0, w)), tidy(clamp(y, 0, h))];
}

/** The segment of `points` nearest (x, y): its index, the nearest point on it, its distance along it and its length. */
export function nearestSegment(points: readonly (readonly number[])[], x: number, y: number): { index: number; at: Pt; along: number; length: number; d: number } | null {
  let best: { index: number; at: Pt; along: number; length: number; d: number } | null = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const dx = b[0]! - a[0]!;
    const dy = b[1]! - a[1]!;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) continue;
    const t = clamp(((x - a[0]!) * dx + (y - a[1]!) * dy) / len2, 0, 1);
    const at: Pt = [a[0]! + t * dx, a[1]! + t * dy];
    const d = Math.hypot(x - at[0], y - at[1]);
    if (best === null || d < best.d) best = { index: i, at, along: t * Math.sqrt(len2), length: Math.sqrt(len2), d };
  }
  return best;
}

/** The index of the run's point within `tolerance` squares of (x, y), nearest first; null when none is. */
export function vertexAt(points: readonly (readonly number[])[], x: number, y: number, tolerance: number): number | null {
  let best: number | null = null;
  let bestD = tolerance;
  points.forEach((p, i) => {
    const d = Math.hypot(p[0]! - x, p[1]! - y);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** How near (squares) a press must come to a run or a vertex: the pointer's handle size at this zoom, at least WALL_PICK_SQUARES. */
export const pickTolerance = (pointer: PointerKind, pxPerSquare: number): number => Math.max(WALL_PICK_SQUARES, HANDLE_PX[pointer] / Math.max(1, pxPerSquare));

// ---------------------------------------------------------------- drawing a run

/** Adds a corner. `done`: the run closed on its first corner or is full, so it is finished. */
export function addCorner(points: readonly Pt[], p: Pt): { points: Pt[]; done: boolean } {
  const last = points.at(-1);
  if (last !== undefined && samePt(last, p)) return { points: [...points], done: false };
  const next = [...points, p];
  const closed = points.length >= 3 && samePt(points[0]!, p);
  return { points: next, done: closed || next.length >= MAX_RUN_POINTS };
}

/** Whether a tap finishes the run as the second of a double tap. */
export function isDoubleTap(prev: WallToolState["lastTap"], t: number, x: number, y: number, pointer: PointerKind): boolean {
  if (prev === null) return false;
  const px = pointer === "touch" ? DOUBLE_TAP_PX * 2 : DOUBLE_TAP_PX;
  return t - prev.t <= DOUBLE_TAP_MS && Math.hypot(x - prev.x, y - prev.y) <= px;
}

/** The run as `combatMapWalls.add` takes it, or null without two different corners. */
export function runSpec(tool: Pick<WallToolState, "kind" | "style" | "side">, points: readonly Pt[]): WallSpec | null {
  if (points.length < 2 || points.every((p) => samePt(p, points[0]!))) return null;
  return {
    kind: tool.kind,
    points: points.map((p) => [p[0], p[1]]),
    ...(tool.style === null ? {} : { style: tool.style }),
    ...(tool.kind === "oneway" && tool.side === "right" ? { side: "right" as const } : {}),
  };
}

/** The step that draws a run (undone by removing it). */
export function drawStep(spec: WallSpec, ref: string): Step {
  return { label: `Draw ${WALL_KIND_LABEL[spec.kind].toLowerCase()}`, items: [{ redo: { op: "addWall", ref, wall: spec }, undo: [{ op: "removeWall", id: ref }] }] };
}

/** Ends the run being drawn: the step that adds it (null when it has fewer than two corners) and the tool, emptied. */
export function finishRun(tool: WallToolState, mapId: string, newRef: () => string): { tool: WallToolState; step: Step | null; ref: string | null } {
  const spec = runSpec(tool, drawnPoints(tool, mapId));
  const cleared = { ...tool, points: [], lastTap: null, mapId: null };
  if (spec === null) return { tool: cleared, step: null, ref: null };
  const ref = newRef();
  return { tool: cleared, step: drawStep(spec, ref), ref };
}

/** Takes the last corner back (Backspace, Undo point). */
export const popCorner = (tool: WallToolState): WallToolState => ({ ...tool, points: tool.points.slice(0, -1), lastTap: null });

/** Drops the run being drawn (Escape, Cancel). */
export const cancelRun = (tool: WallToolState): WallToolState => ({ ...tool, points: [], lastTap: null, mapId: null });

// ---------------------------------------------------------------- the state before a step

/** A snapshot holding only walls, for the wall intents' inverses (they read nothing else). */
export const wallSnapshot = (w: number, h: number, walls: readonly WallView[]): Snapshot => ({ w, h, objects: [], walls, cells: [], textureCells: [], texturePalette: [] });

const itemOf = (redo: Intent, snap: Snapshot): StepItem => ({ redo, undo: inverseOf(redo, snap) });

// ---------------------------------------------------------------- openings

/**
 * The step that puts an opening of `kind` (door, window, secret door, low wall, one-way) OPENING_SQUARES long into `run` where (x, y) is nearest it (the whole segment
 * when it is shorter). With snap the opening starts a whole number of squares from the segment's start, so a door in
 * a wall along the grid fills one square's edge. One intent (MF1 `combatMapWalls.insertOpening`): the run is cut
 * around the opening (the part before keeps the run's id) and the opening is a new run of that kind; undo removes the
 * new parts and gives the run its old points back (same id). An opening that is the whole run is a kind change. Null
 * when the run already is that kind or has no segment.
 */
export function openingStep(run: WallView, x: number, y: number, kind: OpeningKind, snap: boolean, newRef: () => string): Step | null {
  if (run.kind === kind) return null;
  const seg = nearestSegment(run.points, x, y);
  if (seg === null) return null;
  const { index: i, length: L } = seg;
  const P = run.points[i]!;
  const Q = run.points[i + 1]!;
  const width = Math.min(OPENING_SQUARES, L);
  let start = clamp(seg.along - width / 2, 0, L - width);
  if (snap) start = clamp(Math.round(start), 0, L - width);
  const end = start + width;
  const lerp = (s: number): Pt => [tidy(P[0]! + ((Q[0]! - P[0]!) * s) / L), tidy(P[1]! + ((Q[1]! - P[1]!) * s) / L)];
  // An end at a corner is sent as that corner itself, so the server cuts exactly there.
  const from: Pt = start < EPS ? [P[0]!, P[1]!] : lerp(start);
  const to: Pt = end > L - EPS ? [Q[0]!, Q[1]!] : lerp(end);
  const parts = openingParts(run.points, i, from, to);
  if (parts === null) return null;
  const label = `Add ${WALL_KIND_LABEL[kind].toLowerCase()}`;
  if (parts.before === null && parts.after === null) {
    // The opening is the whole run: a kind change, undone by the old kind (and a one-way wall's side).
    const id: string = run._id;
    return { label, items: [{ redo: { op: "updateWall", id, kind }, undo: [{ op: "updateWall", id, kind: run.kind, ...(run.kind === "oneway" ? { side: run.side ?? "left" } : {}) }] }] };
  }
  const redo: Intent = {
    op: "insertOpening",
    id: run._id,
    index: i,
    from: { x: from[0], y: from[1] },
    to: { x: to[0], y: to[1] },
    kind,
    openingRef: newRef(),
    // The part after the opening is a new run only when a part before it keeps the run's id.
    afterRef: parts.before !== null && parts.after !== null ? newRef() : null,
  };
  return { label, items: [itemOf(redo, wallSnapshot(0, 0, [run]))] };
}

/** Where the opening `openingStep` would make lies (for the hover preview), or null. */
export function openingPreview(run: WallView, x: number, y: number, kind: OpeningKind, snap: boolean): [Pt, Pt] | null {
  if (run.kind === kind) return null;
  const seg = nearestSegment(run.points, x, y);
  if (seg === null) return null;
  const P = run.points[seg.index]!;
  const Q = run.points[seg.index + 1]!;
  const width = Math.min(OPENING_SQUARES, seg.length);
  let start = clamp(seg.along - width / 2, 0, seg.length - width);
  if (snap) start = clamp(Math.round(start), 0, seg.length - width);
  const at = (s: number): Pt => [P[0]! + ((Q[0]! - P[0]!) * s) / seg.length, P[1]! + ((Q[1]! - P[1]!) * s) / seg.length];
  return [at(start), at(start + width)];
}

// ---------------------------------------------------------------- split, vertices, kind and style

/** Where a tap on a run marks a split: an inner point within `tolerance`, else the nearest point on a segment. Null at an end. */
export function markerAt(run: WallView, x: number, y: number, tolerance: number, snap: boolean, w: number, h: number): SplitMarker | null {
  const v = vertexAt(run.points, x, y, tolerance);
  if (v !== null) return v > 0 && v < run.points.length - 1 ? { wallId: run._id, index: v, at: null } : null;
  const seg = nearestSegment(run.points, x, y);
  if (seg === null) return null;
  // With snap: the nearest corner or edge midpoint when it lies on the segment, else the point as tapped.
  let at: Pt = [tidy(seg.at[0]), tidy(seg.at[1])];
  if (snap) {
    const s = snapPoint(seg.at[0], seg.at[1], w, h);
    const back = nearestSegment([run.points[seg.index]!, run.points[seg.index + 1]!], s[0], s[1]);
    if (back !== null && back.d < EPS) at = s;
  }
  const P = run.points[seg.index]!;
  const Q = run.points[seg.index + 1]!;
  if (samePt(at, P)) return seg.index > 0 ? { wallId: run._id, index: seg.index, at: null } : null;
  if (samePt(at, Q)) return seg.index + 1 < run.points.length - 1 ? { wallId: run._id, index: seg.index + 1, at: null } : null;
  return { wallId: run._id, index: seg.index, at };
}

/** The point a marker stands for. */
export function markerPoint(run: Pick<WallView, "points">, marker: SplitMarker): Pt | null {
  if (marker.at !== null) return marker.at;
  const p = run.points[marker.index];
  return p ? [p[0]!, p[1]!] : null;
}

/** The step that splits a run at a marker (undone by removing both parts and adding the run back). */
export function splitStep(marker: SplitMarker, snap: Snapshot, newRef: () => string): Step {
  const redo: Intent = { op: "splitWall", id: marker.wallId, index: marker.index, ...(marker.at ? { at: { x: marker.at[0], y: marker.at[1] } } : {}), secondRef: newRef() };
  return { label: "Split wall", items: [itemOf(redo, snap)] };
}

/** The step that moves one vertex, or null when it stays where it is. */
export function vertexStep(run: WallView, index: number, to: Pt, snap: Snapshot): Step | null {
  const p = run.points[index];
  if (!p || samePt(p, to)) return null;
  return { label: "Move wall point", items: [itemOf({ op: "moveVertex", id: run._id, index, x: to[0], y: to[1] }, snap)] };
}

/** The step that sets the kind, style or one-way side of runs (only those it changes), or null when nothing changes. */
export function updateStep(runs: readonly WallView[], patch: { kind?: WallKind; style?: WallStyle | null; side?: WallSide }, snap: Snapshot): Step | null {
  const items: StepItem[] = [];
  for (const run of runs) {
    if (isOptimisticId(run._id)) continue;
    const kind = patch.kind !== undefined && patch.kind !== run.kind ? { kind: patch.kind } : {};
    const style = patch.style !== undefined && patch.style !== (run.style ?? null) ? { style: patch.style } : {};
    const side = patch.side !== undefined && run.kind === "oneway" && patch.side !== (run.side ?? "left") ? { side: patch.side } : {};
    if (Object.keys({ ...kind, ...style, ...side }).length === 0) continue;
    items.push(itemOf({ op: "updateWall", id: run._id, ...kind, ...style, ...side }, snap));
  }
  if (items.length === 0) return null;
  const label = patch.kind !== undefined ? `Make ${WALL_KIND_LABEL[patch.kind].toLowerCase()}` : patch.style !== undefined ? "Wall style" : "One-way side";
  return { label, items };
}

/** Whether a run is a door that opens now (a door, or a revealed secret door). */
export const isOpenable = (run: Pick<WallView, "kind" | "revealed">): boolean => run.kind === "door" || (run.kind === "secret" && run.revealed === true);

// ---------------------------------------------------------------- the tool's answer to a gesture

/** A vertex grabbed in Edit points, and where a drag has taken it so far. */
export type VertexGrab = { wallId: string; index: number; to: Pt | null };

/** What the wall tool knows when it answers a gesture. */
export type WallEnv = {
  mapId: string;
  w: number;
  h: number;
  walls: readonly WallView[];
  /** The selection as it is on the map now (`visibleSelection`). */
  selection: Selection;
  pointer: PointerKind;
  /** CSS pixels per square at the current zoom (handle sizes). */
  pxPerSquare: number;
  /** ms (performance.now()). */
  now: number;
  /** Client pixels to map squares. */
  toSquares: (x: number, y: number) => { x: number; y: number };
  newRef: () => string;
};

/** The wall tool's answer: its new state, an edit to record, a new selection, and whether it handled the effect. */
export type WallOutcome = {
  tool: WallToolState;
  grab: VertexGrab | null;
  step: Step | null;
  select: Selection | null;
  /** False: the editor layer treats the effect as the Select tool does (box, drag a run, long-press). */
  handled: boolean;
};

/** A corner handle: run `wallId`'s point `index`, at `p` (squares). */
export type CornerHandle = { wallId: string; index: number; p: Pt };

/**
 * The corner handles the Walls tool shows (answer B7): every point of every run, selected or not, in every mode of the
 * tool. A run still being saved (optimistic id) has none, as it cannot be edited yet.
 */
export function cornerHandles(walls: readonly WallView[]): CornerHandle[] {
  const out: CornerHandle[] = [];
  for (const run of walls) {
    if (isOptimisticId(run._id)) continue;
    run.points.forEach((p, index) => out.push({ wallId: run._id, index, p: [p[0]!, p[1]!] }));
  }
  return out;
}

/**
 * What a press hits in the wall tool: in Edit points a corner handle of any run (grabbed; selected runs first, B7) or
 * a run; in the other modes nothing (a press there is a tap or a drawn segment).
 */
export function wallPress(tool: WallToolState, env: WallEnv, clientX: number, clientY: number): { hit: SelectionItem | null; grab: VertexGrab | null } {
  if (tool.mode !== "edit") return { hit: null, grab: null };
  const p = env.toSquares(clientX, clientY);
  const tol = pickTolerance(env.pointer, env.pxPerSquare);
  const chosen = new Set(selectedIds(env.selection, "wall"));
  // A selected run's handle first (as before B7), then the nearest handle of any other run.
  let best: { run: WallView; index: number; d: number } | null = null;
  for (const run of env.walls) {
    if (isOptimisticId(run._id)) continue;
    const index = vertexAt(run.points, p.x, p.y, tol);
    if (index === null) continue;
    if (chosen.has(run._id)) return { hit: { type: "wall", id: run._id }, grab: { wallId: run._id, index, to: null } };
    const q = run.points[index]!;
    const d = Math.hypot(q[0]! - p.x, q[1]! - p.y);
    if (best === null || d < best.d) best = { run, index, d };
  }
  if (best !== null) return { hit: { type: "wall", id: best.run._id }, grab: { wallId: best.run._id, index: best.index, to: null } };
  const run = wallAt(env.walls, p.x, p.y, tol);
  return { hit: run ? { type: "wall", id: run._id } : null, grab: null };
}

/** Adds a tapped corner to the run being drawn (a double tap, or the first corner again, finishes it). */
function tapCorner(tool: WallToolState, env: WallEnv, fx: { x: number; y: number; additive: boolean }, canDouble: boolean): Pick<WallOutcome, "tool" | "step" | "select"> {
  const points = drawnPoints(tool, env.mapId);
  if (canDouble && points.length >= 2 && isDoubleTap(tool.lastTap, env.now, fx.x, fx.y, env.pointer)) {
    const done = finishRun(tool, env.mapId, env.newRef);
    return { tool: done.tool, step: done.step, select: done.ref === null ? null : [{ type: "wall", id: done.ref }] };
  }
  const p = env.toSquares(fx.x, fx.y);
  const added = addCorner(points, placeWallPoint(p.x, p.y, env.w, env.h, snapOn(tool.snap, fx.additive)));
  const next = { ...tool, mapId: env.mapId, points: added.points, lastTap: { t: env.now, x: fx.x, y: fx.y } };
  if (!added.done) return { tool: next, step: null, select: null };
  const done = finishRun(next, env.mapId, env.newRef);
  return { tool: done.tool, step: done.step, select: done.ref === null ? null : [{ type: "wall", id: done.ref }] };
}

/**
 * The wall tool's answer to one gesture effect (`selection.ts` `reduceGesture` with the "select" family). Pan and
 * zoom never reach it.
 */
export function reduceWallEffect(tool: WallToolState, grab: VertexGrab | null, fx: GestureEffect, env: WallEnv): WallOutcome {
  const none = (handled: boolean, t: WallToolState = tool, g: VertexGrab | null = grab): WallOutcome => ({ tool: t, grab: g, step: null, select: null, handled });
  const snapshot = () => wallSnapshot(env.w, env.h, env.walls);
  switch (tool.mode) {
    case "draw": {
      if (fx.type === "click") return { ...tapCorner(tool, env, fx, true), grab: null, handled: true };
      // A finger held still is a tap too (the long-press would otherwise swallow it).
      if (fx.type === "longpress") return { ...tapCorner(tool, env, { x: fx.x, y: fx.y, additive: false }, false), grab: null, handled: true };
      if (fx.type === "box") {
        if (fx.phase !== "end") return none(true);
        // A drag draws a straight segment: from where it started when no run is under way, to where it ended.
        let t = tool;
        if (drawnPoints(tool, env.mapId).length === 0) t = tapCorner(tool, env, { x: fx.x0, y: fx.y0, additive: fx.additive }, false).tool;
        const out = tapCorner({ ...t, lastTap: null }, env, { x: fx.x, y: fx.y, additive: fx.additive }, false);
        return { ...out, tool: { ...out.tool, lastTap: null }, grab: null, handled: true };
      }
      return none(fx.type !== "drag");
    }
    case "door":
    case "window":
    case "secret":
    case "low":
    case "oneway": {
      if (fx.type !== "click" && fx.type !== "longpress") return none(fx.type !== "drag");
      const p = env.toSquares(fx.x, fx.y);
      const run = wallAt(
        env.walls.filter((r) => !isOptimisticId(r._id)),
        p.x,
        p.y,
        pickTolerance(env.pointer, env.pxPerSquare),
      );
      if (run === null) return none(true);
      const additive = fx.type === "click" && fx.additive;
      const step = openingStep(run, p.x, p.y, tool.mode, snapOn(tool.snap, additive), env.newRef);
      return { tool, grab: null, step, select: null, handled: true };
    }
    case "edit": {
      if (fx.type === "drag" && grab !== null) {
        const b = env.toSquares(fx.x, fx.y);
        const to = placeWallPoint(b.x, b.y, env.w, env.h, snapOn(tool.snap, fx.additive));
        if (fx.phase === "start" || fx.phase === "move") return none(true, tool, { ...grab, to });
        if (fx.phase === "cancel") return none(true, tool, null);
        const run = env.walls.find((r) => r._id === grab.wallId);
        const step = run ? vertexStep(run, grab.index, to, snapshot()) : null;
        return { tool, grab: null, step, select: null, handled: true };
      }
      if (fx.type === "click") {
        if (fx.additive) return none(false, { ...tool, marker: null }, null);
        if (fx.item === null) return { tool: { ...tool, marker: null }, grab: null, step: null, select: clickSelect(env.selection, null, false), handled: true };
        const run = fx.item.type === "wall" ? env.walls.find((r) => r._id === fx.item!.id) : undefined;
        const p = env.toSquares(fx.x, fx.y);
        const marker = run ? markerAt(run, p.x, p.y, pickTolerance(env.pointer, env.pxPerSquare), tool.snap, env.w, env.h) : null;
        return { tool: { ...tool, marker }, grab: null, step: null, select: clickSelect(env.selection, fx.item, false), handled: true };
      }
      return none(false, tool, null);
    }
  }
}
