/**
 * Editing a generated map's terrain areas and resizing a map (plan map-editor ME10; docs/tasks/TASK-ME10.md). Pure: no
 * React, no Convex runtime, so the server (`convex/combatMapAreaEdit.ts`), the editor's optimistic updates and its undo
 * history (`history.ts`) share one set of rules, and every rule is unit-tested.
 *
 * - Areas are named by their stable id (ME3, `withAreaIds`). Each edit is one intent on one area id (`AreaCall`): move
 *   by a delta, move one handle, set the terrain, set the texture, remove, or insert (re-create an area, the undo of a
 *   remove or a crop).
 * - Handles: a rectangle's four corners (top-left, top-right, bottom-right, bottom-left), an ellipse's right and bottom
 *   handles (its radii), a polygon's or path's points. A border (it follows the map's edge) has none and cannot move.
 *   A corner never passes the opposite corner (sizes stay >= MIN_AREA_SIZE), so moving a handle back is an exact undo.
 * - MF3: a point added to or removed from a polygon or path, a path's or border's width, and new areas drawn as a
 *   rectangle, an ellipse or a polygon (inserted on top of the paint order).
 * - Resize adds or removes whole rows and columns on each side (`Resize`: positive extends, negative crops). Content is
 *   shifted by (left, top); what a crop leaves outside is removed: objects whose centre falls outside, wall runs with a
 *   point outside, areas with no part inside, painted squares outside.
 */

import type { CombatArea, CombatTerrain, SpriteRef } from "../../../../convex/lib/validators/combatMaps";
import { MAX_POINTS } from "../../../lib/domain/combat-map/spec-constants";
import { CELL_TILE_ROWS, CELL_UNPAINTED } from "../map-view/cells";
import type { Intent, Snapshot } from "./history";

// ---------------------------------------------------------------- intents

/** One area edit or a resize: what one call of a `combatMapAreaEdit` mutation does. */
export type AreaCall =
  | { fn: "move"; areaId: string; dx: number; dy: number }
  | { fn: "vertex"; areaId: string; index: number; x: number; y: number }
  | { fn: "terrain"; areaId: string; terrain: CombatTerrain }
  | { fn: "texture"; areaId: string; texture: SpriteRef | null }
  | { fn: "remove"; areaId: string }
  | { fn: "insert"; area: CombatArea & { id: string }; index: number }
  /** MF3: a new point at `index` of a polygon or path (the points from `index` on move up one). */
  | { fn: "insertVertex"; areaId: string; index: number; x: number; y: number }
  /** MF3: removes point `index` of a polygon (3 stay) or path (2 stay). */
  | { fn: "removeVertex"; areaId: string; index: number }
  /** MF3: a path's or border's width in squares; null drops it (the painter's default). */
  | { fn: "width"; areaId: string; width: number | null }
  | { fn: "resize"; sides: Resize };

/** Smallest rectangle side (squares) a corner drag leaves. */
export const MIN_AREA_SIZE = 0.5;
/** Smallest ellipse radius (squares) a handle drag leaves. */
export const MIN_AREA_RADIUS = 0.25;
/** How far (squares) an area coordinate may lie outside the largest map: generated shapes overhang the edge a little. */
export const AREA_COORD_LIMIT = 128;
/** Points per area: spec-constants `MAX_POINTS` (64, MF3), the server's MAX_AREA_POINTS. */
export const MAX_AREA_VERTICES = MAX_POINTS;
/** Fewest points a polygon and a path keep (the generator's `clean` drops shorter ones). */
export const MIN_VERTICES: Readonly<Record<"poly" | "path", number>> = { poly: 3, path: 2 };
/** A path's or border's width bounds (squares) for the width handle (MF3). */
export const MIN_AREA_WIDTH = 0.25;
export const MAX_AREA_WIDTH = 16;

export const AREA_SHAPE_LABEL: Readonly<Record<CombatArea["shape"], string>> = {
  rect: "Rectangle",
  ellipse: "Ellipse",
  poly: "Polygon",
  path: "Path",
  border: "Border",
};

const finite = (n: number | undefined): n is number => typeof n === "number" && Number.isFinite(n);

// ---------------------------------------------------------------- geometry

type Pt = [number, number];

/** An area's handles, in index order (see the module comment). */
export function areaHandles(area: CombatArea): Pt[] {
  switch (area.shape) {
    case "rect": {
      const x = area.x ?? 0;
      const y = area.y ?? 0;
      const w = area.w ?? 0;
      const h = area.h ?? 0;
      return [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ];
    }
    case "ellipse": {
      const x = area.x ?? 0;
      const y = area.y ?? 0;
      return [
        [x + (area.rx ?? 0), y],
        [x, y + (area.ry ?? 0)],
      ];
    }
    case "poly":
    case "path":
      return (area.points ?? []).map((p) => [p[0] ?? 0, p[1] ?? 0]);
    case "border":
      return [];
  }
}

/** The area with handle `index` moved to (x, y); null when it has no such handle. */
export function withHandleAt<A extends CombatArea>(area: A, index: number, x: number, y: number): A | null {
  const handles = areaHandles(area);
  if (!Number.isInteger(index) || index < 0 || index >= handles.length) return null;
  switch (area.shape) {
    case "rect": {
      // The opposite corner stays; the dragged one stops MIN_AREA_SIZE short of it.
      const [ox, oy] = handles[(index + 2) % 4]!;
      const left = index === 0 || index === 3;
      const top = index === 0 || index === 1;
      const nx = left ? Math.min(x, ox - MIN_AREA_SIZE) : Math.max(x, ox + MIN_AREA_SIZE);
      const ny = top ? Math.min(y, oy - MIN_AREA_SIZE) : Math.max(y, oy + MIN_AREA_SIZE);
      return { ...area, x: Math.min(nx, ox), y: Math.min(ny, oy), w: Math.abs(nx - ox), h: Math.abs(ny - oy) };
    }
    case "ellipse":
      return index === 0
        ? { ...area, rx: Math.max(MIN_AREA_RADIUS, x - (area.x ?? 0)) }
        : { ...area, ry: Math.max(MIN_AREA_RADIUS, y - (area.y ?? 0)) };
    case "poly":
    case "path":
      return { ...area, points: (area.points ?? []).map((p, i) => (i === index ? [x, y] : p)) };
    case "border":
      return null;
  }
}

/**
 * A polygon or path with a new point at `index` (0..points, the points from it on move up one); null for another
 * shape, an index out of range, or a full area (MAX_AREA_VERTICES).
 */
export function withVertexInserted<A extends CombatArea>(area: A, index: number, x: number, y: number): A | null {
  if (area.shape !== "poly" && area.shape !== "path") return null;
  const points = area.points ?? [];
  if (!Number.isInteger(index) || index < 0 || index > points.length || points.length >= MAX_AREA_VERTICES) return null;
  return { ...area, points: [...points.slice(0, index), [x, y], ...points.slice(index)] };
}

/** A polygon or path without point `index`; null for another shape, a missing point, or one at its fewest points. */
export function withVertexRemoved<A extends CombatArea>(area: A, index: number): A | null {
  if (area.shape !== "poly" && area.shape !== "path") return null;
  const points = area.points ?? [];
  if (!Number.isInteger(index) || index < 0 || index >= points.length || points.length <= MIN_VERTICES[area.shape]) return null;
  return { ...area, points: points.filter((_, i) => i !== index) };
}

/** A path or border with a new width (null: none set); null for another shape or a width out of bounds. */
export function withWidth<A extends CombatArea>(area: A, width: number | null): A | null {
  if (area.shape !== "path" && area.shape !== "border") return null;
  if (width === null) {
    const { width: dropped, ...rest } = area;
    void dropped;
    return rest as A;
  }
  if (!finite(width) || width < MIN_AREA_WIDTH || width > MAX_AREA_WIDTH) return null;
  return { ...area, width };
}

/** The width a path or border draws with when none is set (`areaContains`). */
export const DEFAULT_AREA_WIDTH = 1;

/**
 * The width handle of a path (beside the middle of its first segment, half its width out) or a border (on its inner
 * edge, halfway down the left side); null for other shapes (MF3).
 */
export function widthHandle(area: CombatArea, mapH: number): Pt | null {
  const width = area.width ?? DEFAULT_AREA_WIDTH;
  if (area.shape === "border") return [width, mapH / 2];
  if (area.shape !== "path") return null;
  const frame = pathFrame(areaHandles(area));
  if (frame === null) return null;
  return [frame.mid[0] + (frame.normal[0] * width) / 2, frame.mid[1] + (frame.normal[1] * width) / 2];
}

/** The middle of a path's first segment of some length and its unit normal; null when every point coincides. */
function pathFrame(pts: readonly Pt[]): { mid: Pt; normal: Pt } | null {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i]!;
    const [bx, by] = pts[i + 1]!;
    const len = Math.hypot(bx - ax, by - ay);
    if (len > 0) return { mid: [(ax + bx) / 2, (ay + by) / 2], normal: [-(by - ay) / len, (bx - ax) / len] };
  }
  return null;
}

/** The width a drag of the width handle to (x, y) gives (clamped to the bounds); null for a shape without one. */
export function widthAt(area: CombatArea, x: number, y: number): number | null {
  const clampWidth = (n: number) => Math.min(MAX_AREA_WIDTH, Math.max(MIN_AREA_WIDTH, n));
  if (area.shape === "border") return clampWidth(x);
  if (area.shape !== "path") return null;
  const frame = pathFrame(areaHandles(area));
  if (frame === null) return null;
  return clampWidth(2 * Math.abs((x - frame.mid[0]) * frame.normal[0] + (y - frame.mid[1]) * frame.normal[1]));
}

/**
 * Where "Add point" puts a new point (MF3): halfway along the segment after point `after` (a polygon's last point
 * closes back to its first; a path's last point uses the segment before it), or, with no point picked, the longest
 * segment. Returns the new point's index and position; null for another shape or a full area.
 */
export function vertexInsertion(area: CombatArea, after: number | null): { index: number; x: number; y: number } | null {
  if ((area.shape !== "poly" && area.shape !== "path") || (area.points ?? []).length >= MAX_AREA_VERTICES) return null;
  const pts = areaHandles(area);
  const closed = area.shape === "poly";
  const segments = closed ? pts.length : pts.length - 1;
  if (segments < 1) return null;
  let from: number;
  if (after !== null && after >= 0 && after < pts.length) from = !closed && after === pts.length - 1 ? after - 1 : after;
  else {
    from = 0;
    let best = -1;
    for (let i = 0; i < segments; i++) {
      const [ax, ay] = pts[i]!;
      const [bx, by] = pts[(i + 1) % pts.length]!;
      const len = Math.hypot(bx - ax, by - ay);
      if (len > best) {
        best = len;
        from = i;
      }
    }
  }
  const [ax, ay] = pts[from]!;
  const [bx, by] = pts[(from + 1) % pts.length]!;
  return { index: from + 1, x: (ax + bx) / 2, y: (ay + by) / 2 };
}

/** The shapes "New area" draws (MF3). */
export type NewAreaShape = "rect" | "ellipse" | "poly";

/**
 * A new area from a drag between two corners (a rectangle, or the ellipse inside that box); null when the box is
 * thinner than MIN_AREA_SIZE.
 */
export function areaFromBox(shape: "rect" | "ellipse", terrain: CombatTerrain, x0: number, y0: number, x1: number, y1: number): CombatArea | null {
  const left = Math.min(x0, x1);
  const top = Math.min(y0, y1);
  const w = Math.abs(x1 - x0);
  const h = Math.abs(y1 - y0);
  if (w < MIN_AREA_SIZE || h < MIN_AREA_SIZE) return null;
  return shape === "rect" ? { terrain, shape, x: left, y: top, w, h } : { terrain, shape, x: left + w / 2, y: top + h / 2, rx: w / 2, ry: h / 2 };
}

/** A new polygon from the points the GM placed (at most MAX_AREA_VERTICES; null with fewer than 3). */
export function areaFromPoints(terrain: CombatTerrain, points: readonly Pt[]): CombatArea | null {
  if (points.length < MIN_VERTICES.poly) return null;
  return { terrain, shape: "poly", points: points.slice(0, MAX_AREA_VERTICES).map(([x, y]) => [x, y]) };
}

/** The area moved by (dx, dy); a border follows the map's edge and stays. */
export function movedArea<A extends CombatArea>(area: A, dx: number, dy: number): A {
  if (area.shape === "border") return area;
  return {
    ...area,
    ...(area.x === undefined ? {} : { x: area.x + dx }),
    ...(area.y === undefined ? {} : { y: area.y + dy }),
    ...(area.points === undefined ? {} : { points: area.points.map((p) => [(p[0] ?? 0) + dx, (p[1] ?? 0) + dy]) }),
  };
}

/** An area's bounding box in squares (a border: the whole map). */
export function areaBounds(area: CombatArea, mapW: number, mapH: number): { x0: number; y0: number; x1: number; y1: number } {
  switch (area.shape) {
    case "rect":
      return { x0: area.x ?? 0, y0: area.y ?? 0, x1: (area.x ?? 0) + (area.w ?? 0), y1: (area.y ?? 0) + (area.h ?? 0) };
    case "ellipse":
      return { x0: (area.x ?? 0) - (area.rx ?? 0), y0: (area.y ?? 0) - (area.ry ?? 0), x1: (area.x ?? 0) + (area.rx ?? 0), y1: (area.y ?? 0) + (area.ry ?? 0) };
    case "poly":
    case "path": {
      const pad = area.shape === "path" ? (area.width ?? 1) / 2 : 0;
      const pts = areaHandles(area);
      if (pts.length === 0) return { x0: 0, y0: 0, x1: 0, y1: 0 };
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
    }
    case "border":
      return { x0: 0, y0: 0, x1: mapW, y1: mapH };
  }
}

function segmentDistance(x: number, y: number, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len2));
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
}

/** Whether a point (squares) lies on the area. */
export function areaContains(area: CombatArea, x: number, y: number, mapW: number, mapH: number): boolean {
  switch (area.shape) {
    case "rect": {
      const b = areaBounds(area, mapW, mapH);
      return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
    }
    case "ellipse": {
      const rx = area.rx ?? 0;
      const ry = area.ry ?? 0;
      if (rx <= 0 || ry <= 0) return false;
      const nx = (x - (area.x ?? 0)) / rx;
      const ny = (y - (area.y ?? 0)) / ry;
      return nx * nx + ny * ny <= 1;
    }
    case "poly": {
      const pts = areaHandles(area);
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i]!;
        const [xj, yj] = pts[j]!;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    }
    case "path": {
      const pts = areaHandles(area);
      const half = Math.max(0.5, (area.width ?? 1) / 2);
      for (let i = 0; i + 1 < pts.length; i++) if (segmentDistance(x, y, pts[i]!, pts[i + 1]!) <= half) return true;
      return false;
    }
    case "border": {
      const width = area.width ?? 1;
      return x <= width || y <= width || x >= mapW - width || y >= mapH - width;
    }
  }
}

/** The topmost area (painted last) with an id under a point, or null. */
export function areaAt<A extends CombatArea>(areas: readonly A[], x: number, y: number, mapW: number, mapH: number): (A & { id: string }) | null {
  for (let i = areas.length - 1; i >= 0; i--) {
    const a = areas[i]!;
    if (typeof a.id === "string" && a.id !== "" && areaContains(a, x, y, mapW, mapH)) return a as A & { id: string };
  }
  return null;
}

/** The handle of an area within `tolerance` squares of a point, nearest first; null when none is. */
export function handleAt(area: CombatArea, x: number, y: number, tolerance: number): number | null {
  let best: number | null = null;
  let bestD = tolerance;
  areaHandles(area).forEach(([hx, hy], i) => {
    const d = Math.hypot(x - hx, y - hy);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Whether every coordinate of an area is a finite number within AREA_COORD_LIMIT (the server refuses others). */
export function areaCoordsOk(area: CombatArea, maxPoints: number): boolean {
  const nums = [area.x, area.y, area.w, area.h, area.rx, area.ry, area.width].filter((n) => n !== undefined);
  if (!nums.every((n) => finite(n) && Math.abs(n) <= AREA_COORD_LIMIT)) return false;
  if (area.points === undefined) return true;
  if (area.points.length > maxPoints) return false;
  return area.points.every((p) => p.length === 2 && p.every((n) => finite(n) && Math.abs(n) <= AREA_COORD_LIMIT));
}

// ---------------------------------------------------------------- applying one area edit

/**
 * The areas after one area edit (not a resize), and the id of the area it touched; null when the area is not there
 * (or has no such handle, or is a border asked to move). An insert keeps the area's id unless another area holds it,
 * when it gets a fresh one from `freshId`; `index` is clamped into the list.
 */
export function applyAreaCall<A extends CombatArea>(
  areas: readonly A[],
  call: Exclude<AreaCall, { fn: "resize" }>,
  freshId: (areas: readonly A[]) => string,
): { areas: A[]; areaId: string } | null {
  if (call.fn === "insert") {
    const taken = call.area.id === "" || areas.some((a) => a.id === call.area.id);
    const area = { ...call.area, id: taken ? freshId(areas) : call.area.id } as unknown as A;
    const index = Math.max(0, Math.min(areas.length, Math.trunc(call.index)));
    return { areas: [...areas.slice(0, index), area, ...areas.slice(index)], areaId: area.id! };
  }
  const i = areas.findIndex((a) => a.id === call.areaId);
  if (i < 0) return null;
  const area = areas[i]!;
  let next: A | null;
  switch (call.fn) {
    case "move":
      next = area.shape === "border" ? null : movedArea(area, call.dx, call.dy);
      break;
    case "vertex":
      next = withHandleAt(area, call.index, call.x, call.y);
      break;
    case "terrain":
      next = { ...area, terrain: call.terrain };
      break;
    case "texture": {
      if (call.texture === null) {
        const { texture, ...rest } = area;
        void texture;
        next = rest as A;
      } else next = { ...area, texture: call.texture };
      break;
    }
    case "remove":
      return { areas: [...areas.slice(0, i), ...areas.slice(i + 1)], areaId: call.areaId };
    case "insertVertex":
      next = withVertexInserted(area, call.index, call.x, call.y);
      break;
    case "removeVertex":
      next = withVertexRemoved(area, call.index);
      break;
    case "width":
      next = withWidth(area, call.width);
      break;
  }
  if (next === null) return null;
  return { areas: areas.map((a, j) => (j === i ? next! : a)), areaId: call.areaId };
}

// ---------------------------------------------------------------- resizing

/**
 * The size bounds the resize dialog offers: convex/lib/combatMaps.ts `MIN_MAP_W`.. (the server's `assertMapSize`
 * decides; tests/convex/combat-map-area-edit-model.test.ts keeps the two equal). Copied so the client does not load
 * the server module.
 */
export const MAP_BOUNDS = { minW: 12, maxW: 64, minH: 10, maxH: 64 } as const;

/** Rows / columns added (positive) or removed (negative) on each side. */
export type Resize = { left: number; top: number; right: number; bottom: number };

/** Where the old map stays when the size changes: column 0 left .. 2 right, row 0 top .. 2 bottom. */
export type Anchor = { col: 0 | 1 | 2; row: 0 | 1 | 2 };

export const ANCHORS: readonly Anchor[] = [0, 1, 2].flatMap((row) => [0, 1, 2].map((col) => ({ col, row }) as Anchor));

const ANCHOR_NAMES = [
  ["top left", "top", "top right"],
  ["left", "centre", "right"],
  ["bottom left", "bottom", "bottom right"],
] as const;
export const anchorName = (a: Anchor): string => ANCHOR_NAMES[a.row][a.col];

/**
 * Where the odd square of a centre-anchored change goes (answer E5, dcm-5rhs.30): a centred change by an odd number of
 * columns or rows cannot split evenly, so the resize dialog asks which side gets (or loses) the extra one.
 */
export type OddSide = { x: "left" | "right"; y: "above" | "below" };

/** The dialog's default: right and below (what a centred odd change did before the dialog asked). */
export const DEFAULT_ODD_SIDE: OddSide = { x: "right", y: "below" };

/** Which axes a change splits unevenly: centred on that axis and changed by an odd number of squares. */
export function oddAxes(w: number, h: number, newW: number, newH: number, anchor: Anchor): { x: boolean; y: boolean } {
  return { x: anchor.col === 1 && (newW - w) % 2 !== 0, y: anchor.row === 1 && (newH - h) % 2 !== 0 };
}

/** The first side's share of a centred change `d`: half rounded towards 0 (extra square on the second side) or away. */
const firstHalf = (d: number, extraFirst: boolean) => (extraFirst ? d - Math.trunc(d / 2) : Math.trunc(d / 2));

/**
 * The sides a new size changes, keeping the map at `anchor`. A centred odd change puts the extra square on the side
 * `odd` names (default right / below).
 */
export function sidesFor(w: number, h: number, newW: number, newH: number, anchor: Anchor, odd: OddSide = DEFAULT_ODD_SIDE): Resize {
  const dw = newW - w;
  const dh = newH - h;
  const left = anchor.col === 0 ? 0 : anchor.col === 2 ? dw : firstHalf(dw, odd.x === "left");
  const top = anchor.row === 0 ? 0 : anchor.row === 2 ? dh : firstHalf(dh, odd.y === "above");
  return { left, top, right: dw - left, bottom: dh - top };
}

export const isNoResize = (r: Resize): boolean => r.left === 0 && r.top === 0 && r.right === 0 && r.bottom === 0;
export const resizedSize = (w: number, h: number, r: Resize) => ({ w: w + r.left + r.right, h: h + r.top + r.bottom });
/** The resize that undoes `r` (0 - n, so an unchanged side stays 0, not -0). */
export const inverseResize = (r: Resize): Resize => ({ left: 0 - r.left, top: 0 - r.top, right: 0 - r.right, bottom: 0 - r.bottom });

type Placed = { readonly x: number; readonly y: number; readonly points?: readonly (readonly number[])[] };
type Run = { readonly points: readonly (readonly number[])[] };
type Tile = { readonly tile: number; readonly cells: string };

/** What resizing keeps (shifted into the new size) and what a crop removes. */
export type ResizePlan<O, W, A> = {
  w: number;
  h: number;
  dx: number;
  dy: number;
  objects: { kept: { row: O; x: number; y: number; points?: number[][] }[]; removed: O[] };
  walls: { kept: { row: W; points: number[][] }[]; removed: W[] };
  areas: { kept: A[]; removed: { area: A; index: number }[] };
};

const shiftPoints = (points: readonly (readonly number[])[], dx: number, dy: number): number[][] => points.map((p) => [(p[0] ?? 0) + dx, (p[1] ?? 0) + dy]);

/** Plans a resize of a map `w` x `h`: what stays (moved by `left`, `top`) and what a crop removes. */
export function planResize<O extends Placed, W extends Run, A extends CombatArea>(
  w: number,
  h: number,
  sides: Resize,
  content: { objects: readonly O[]; walls: readonly W[]; areas: readonly A[] },
): ResizePlan<O, W, A> {
  const size = resizedSize(w, h, sides);
  const dx = sides.left;
  const dy = sides.top;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x <= size.w && y <= size.h;
  const plan: ResizePlan<O, W, A> = { ...size, dx, dy, objects: { kept: [], removed: [] }, walls: { kept: [], removed: [] }, areas: { kept: [], removed: [] } };
  for (const o of content.objects) {
    const x = o.x + dx;
    const y = o.y + dy;
    if (inside(x, y)) plan.objects.kept.push({ row: o, x, y, ...(o.points === undefined ? {} : { points: shiftPoints(o.points, dx, dy) }) });
    else plan.objects.removed.push(o);
  }
  for (const run of content.walls) {
    const points = shiftPoints(run.points, dx, dy);
    if (points.every((p) => inside(p[0]!, p[1]!))) plan.walls.kept.push({ row: run, points });
    else plan.walls.removed.push(run);
  }
  content.areas.forEach((area, index) => {
    const moved = movedArea(area, dx, dy);
    const b = areaBounds(moved, size.w, size.h);
    if (b.x1 > 0 && b.y1 > 0 && b.x0 < size.w && b.y0 < size.h) plan.areas.kept.push(moved);
    else plan.areas.removed.push({ area, index });
  });
  return plan;
}

/**
 * One painted layer's tiles for the resized map (rows of CELL_TILE_ROWS, `w` wide): every square moved by (left, top),
 * squares outside the new size dropped, all-unpainted tiles left out. A tile stored for another width is skipped.
 */
export function resizeTiles<T extends Tile>(tiles: readonly T[], w: number, h: number, sides: Resize): { tile: number; cells: string }[] {
  const size = resizedSize(w, h, sides);
  const grid: string[][] = Array.from({ length: size.h }, () => Array<string>(size.w).fill(CELL_UNPAINTED));
  let painted = false;
  for (const t of tiles) {
    if (t.cells.length !== CELL_TILE_ROWS * w) continue;
    for (let r = 0; r < CELL_TILE_ROWS; r++) {
      const y = t.tile * CELL_TILE_ROWS + r;
      const ny = y + sides.top;
      if (y >= h || ny < 0 || ny >= size.h) continue;
      for (let x = 0; x < w; x++) {
        const code = t.cells[r * w + x]!;
        const nx = x + sides.left;
        if (code === CELL_UNPAINTED || nx < 0 || nx >= size.w) continue;
        grid[ny]![nx] = code;
        painted = true;
      }
    }
  }
  if (!painted) return [];
  const out: { tile: number; cells: string }[] = [];
  for (let tile = 0; tile * CELL_TILE_ROWS < size.h; tile++) {
    let cells = "";
    for (let r = 0; r < CELL_TILE_ROWS; r++) {
      const row = grid[tile * CELL_TILE_ROWS + r];
      cells += row ? row.join("") : CELL_UNPAINTED.repeat(size.w);
    }
    if ([...cells].some((c) => c !== CELL_UNPAINTED)) out.push({ tile, cells });
  }
  return out;
}

/** The squares (`y * w + x` of the old map) a resize removes. */
export function croppedSquares(w: number, h: number, sides: Resize): number[] {
  const size = resizedSize(w, h, sides);
  const out: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = x + sides.left;
      const ny = y + sides.top;
      if (nx < 0 || ny < 0 || nx >= size.w || ny >= size.h) out.push(y * w + x);
    }
  }
  return out;
}

/** How many painted squares (any layer) a resize removes. */
export function croppedPaint(tiles: readonly Tile[], w: number, h: number, sides: Resize): number {
  const lost = new Set<number>();
  const cropped = new Set(croppedSquares(w, h, sides));
  for (const t of tiles) {
    if (t.cells.length !== CELL_TILE_ROWS * w) continue;
    for (let i = 0; i < t.cells.length; i++) {
      const square = t.tile * CELL_TILE_ROWS * w + i;
      if (t.cells[i] !== CELL_UNPAINTED && cropped.has(square)) lost.add(square);
    }
  }
  return lost.size;
}

// ---------------------------------------------------------------- undo

/**
 * The intents that undo one area call, from the state before it (`history.ts` `inverseOf` calls this; `inverse` is
 * `inverseOf` itself, passed in so the modules do not import each other at run time). An area the snapshot lacks undoes
 * to nothing. A resize undoes as the opposite resize, then puts back what it cropped: painted squares, objects, runs
 * and areas (null when a cropped object cannot be re-created, `specOf`).
 */
export function areaInverse(
  call: AreaCall,
  snap: Snapshot,
  resolve: (id: string) => string,
  inverse: (intent: Intent, snap: Snapshot, resolve: (id: string) => string) => Intent[] | null,
): Intent[] | null {
  const areas = snap.areas ?? [];
  const area = (id: string) => {
    const index = areas.findIndex((a) => a.id === resolve(id));
    return index < 0 ? null : { area: areas[index]!, index };
  };
  const one = (c: AreaCall): Intent[] => [{ op: "area", call: c }];
  switch (call.fn) {
    case "move": {
      return area(call.areaId) ? one({ fn: "move", areaId: call.areaId, dx: 0 - call.dx, dy: 0 - call.dy }) : [];
    }
    case "vertex": {
      const found = area(call.areaId);
      const p = found ? areaHandles(found.area)[call.index] : undefined;
      return p ? one({ fn: "vertex", areaId: call.areaId, index: call.index, x: p[0], y: p[1] }) : [];
    }
    case "terrain": {
      const found = area(call.areaId);
      return found ? one({ fn: "terrain", areaId: call.areaId, terrain: found.area.terrain }) : [];
    }
    case "texture": {
      const found = area(call.areaId);
      return found ? one({ fn: "texture", areaId: call.areaId, texture: found.area.texture ?? null }) : [];
    }
    case "remove": {
      const found = area(call.areaId);
      return found ? one({ fn: "insert", area: { ...found.area, id: call.areaId }, index: found.index }) : [];
    }
    case "insert":
      return one({ fn: "remove", areaId: call.area.id });
    case "insertVertex":
      return area(call.areaId) ? one({ fn: "removeVertex", areaId: call.areaId, index: call.index }) : [];
    case "removeVertex": {
      const found = area(call.areaId);
      const p = found ? areaHandles(found.area)[call.index] : undefined;
      return p ? one({ fn: "insertVertex", areaId: call.areaId, index: call.index, x: p[0], y: p[1] }) : [];
    }
    case "width": {
      const found = area(call.areaId);
      return found ? one({ fn: "width", areaId: call.areaId, width: found.area.width ?? null }) : [];
    }
    case "resize": {
      const plan = planResize(snap.w, snap.h, call.sides, { objects: snap.objects, walls: snap.walls, areas });
      const out: Intent[] = one({ fn: "resize", sides: inverseResize(call.sides) });
      const squares = croppedSquares(snap.w, snap.h, call.sides);
      if (squares.length > 0) {
        const restore = (paint: "eraseTerrain" | "eraseBlock") =>
          (inverse({ op: "paint", squares, paint }, snap, resolve) ?? []).filter((i) => !(i.op === "paint" && i.paint === paint));
        out.push(...restore("eraseTerrain"), ...restore("eraseBlock"));
      }
      for (const o of plan.objects.removed) {
        const back = inverse({ op: "removeObject", id: o._id }, snap, resolve);
        if (back === null) return null;
        out.push(...back);
      }
      for (const run of plan.walls.removed) out.push(...(inverse({ op: "removeWall", id: run._id }, snap, resolve) ?? []));
      for (const { area: a, index } of plan.areas.removed) {
        if (typeof a.id === "string" && a.id !== "") out.push({ op: "area", call: { fn: "insert", area: { ...a, id: a.id }, index } });
      }
      return out;
    }
  }
}
