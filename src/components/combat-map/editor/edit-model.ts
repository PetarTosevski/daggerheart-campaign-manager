/**
 * Editing a combat map by hand (D9 C5): the pure rules the editor UI and `convex/combatMapEdit.ts` share, so a
 * stroke the client applies optimistically and the stroke the server stores can never differ. No React, no Convex.
 *
 * Painted cells use the encoding of `../map-view/cells.ts` (C0/C3): tiles of CELL_TILE_ROWS rows, one character
 * per square. A stroke rewrites only the tiles it touches; a tile left fully unpainted is deleted.
 */

import { TEXTURE_CODES, type CombatArea, type SpriteRef as ConvexSpriteRef } from "../../../../convex/lib/validators/combatMaps";
import { givesLight, type LightSubject } from "../../../lib/domain/combat-map/light";
import type { ObjectKind, Terrain } from "../../../lib/domain/combat-map/spec";
import { prepareWalls, traceStep, type WallRun } from "../../../lib/domain/combat-map/walls";
import { catalogEntry } from "../../../lib/sprite-packs/catalog/index";
import type { SpriteRef } from "../../../lib/sprite-packs/traits";
import { areaHits, rasterize, type PaintArea, type PaintSpec, type PaintedTerrain } from "../../../lib/combat-map/raster";
import { BLOCK_CODE, CELL_TILE_ROWS, CELL_UNPAINTED, codeOfTerrain, tileOf, type CellLayer, type CellTile } from "../map-view/cells";

// ---------------------------------------------------------------- the board's palettes

/** Terrains in the board's paint palette order (PAINT_TERRAINS) with its swatch colours (TER_SWATCH). */
export const PAINT_TERRAINS: readonly { terrain: Terrain; swatch: string }[] = [
  { terrain: "grass", swatch: "#7a9a3a" },
  { terrain: "dirt", swatch: "#8f7552" },
  { terrain: "path", swatch: "#a08460" },
  { terrain: "sand", swatch: "#d8c290" },
  { terrain: "snow", swatch: "#e6ebf0" },
  { terrain: "swamp", swatch: "#56623c" },
  { terrain: "water", swatch: "#4a96be" },
  { terrain: "deep", swatch: "#22508c" },
  { terrain: "stone", swatch: "#948f86" },
  { terrain: "cave", swatch: "#a89c88" },
  { terrain: "wood", swatch: "#966c42" },
  { terrain: "wall", swatch: "#28241f" },
  { terrain: "void", swatch: "#0e0e10" },
  { terrain: "lava", swatch: "#e05c1e" },
];

/** Objects the GM can place by hand (the board's OBJ_KINDS): label and default radius in squares (OBJ_R). */
export const PLACEABLE_OBJECTS = {
  tree: { label: "Tree", r: 1.6 },
  bush: { label: "Bush", r: 0.9 },
  deadtree: { label: "Dead tree", r: 1.6 },
  rock: { label: "Rock", r: 0.8 },
  boulder: { label: "Boulder", r: 1.1 },
  tent: { label: "Tent", r: 2 },
  campfire: { label: "Campfire", r: 1 },
  walltorch: { label: "Wall torch", r: 0.6 },
  log: { label: "Log", r: 1 },
  crate: { label: "Crate", r: 0.8 },
  barrel: { label: "Barrel", r: 0.8 },
  chest: { label: "Chest", r: 0.8 },
  table: { label: "Table", r: 1 },
  pillar: { label: "Pillar", r: 0.9 },
  statue: { label: "Statue", r: 1.2 },
  rubble: { label: "Rubble", r: 1 },
  crystal: { label: "Crystal", r: 0.6 },
  bones: { label: "Bones", r: 0.8 },
  /** Map-movement M2: a door, placed closed (no `open` field); the door switch opens it. */
  door: { label: "Door", r: 0.5 },
} as const satisfies Partial<Record<ObjectKind, { label: string; r: number }>>;
export type PlaceableKind = keyof typeof PLACEABLE_OBJECTS;
export const PLACEABLE_KINDS = Object.keys(PLACEABLE_OBJECTS) as PlaceableKind[];

/** Labels of the kinds Claude's layouts add that cannot be placed by hand. */
const OTHER_LABELS: Partial<Record<ObjectKind, string>> = { mast: "Mast", hull: "Ship hull", mushroom: "Mushrooms", torch: "Brazier" };

export function objectLabel(kind: string): string {
  return (PLACEABLE_OBJECTS as Record<string, { label: string }>)[kind]?.label ?? OTHER_LABELS[kind as ObjectKind] ?? kind;
}

// ---------------------------------------------------------------- objects

/** Object radius bounds in squares (the board's 0.3..4) and the size step of Smaller / Bigger. */
export const OBJECT_R_MIN = 0.3;
export const OBJECT_R_MAX = 4;
export const OBJECT_R_STEP = 0.2;
/** Rotate left / right: 15 degrees (the board's PI / 12). */
export const OBJECT_ROT_STEP = Math.PI / 12;

export const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

/** Where a click places an object: half squares, inside the map (the board's `_placeObj`). */
export function placePoint(x: number, y: number, w: number, h: number): { x: number; y: number } {
  return { x: clamp(Math.round(x * 2) / 2, 0, w), y: clamp(Math.round(y * 2) / 2, 0, h) };
}

/** Where a drag drops an object: quarter squares, inside the map (the board's `_moveObj`). */
export function movePoint(x: number, y: number, w: number, h: number): { x: number; y: number } {
  return { x: clamp(Math.round(x * 4) / 4, 0, w), y: clamp(Math.round(y * 4) / 4, 0, h) };
}

/** A radius rounded to 0.01 inside the bounds. */
export const objectRadius = (r: number): number => clamp(Math.round(r * 100) / 100, OBJECT_R_MIN, OBJECT_R_MAX);

/** An angle in radians folded into [0, 2π), rounded to 0.0001. */
export function objectRotation(rot: number): number {
  const full = Math.PI * 2;
  return Math.round((((rot % full) + full) % full) * 10000) / 10000;
}

/**
 * Whether an object can be switched on and off (R9): a Classic light kind (campfire, wall torch), or a sprite whose
 * light trait is not none (sprite packs Q1, ORCHESTRATOR NOTE: `givesLight`; a sprite with light "none" on a
 * Classic light kind is not switchable).
 */
export const isSwitchableLight = (kind: string, traits?: LightSubject["traits"]): boolean => givesLight({ kind, traits: traits ?? null });

type Hittable = { readonly _id: string; readonly kind: string; readonly x: number; readonly y: number; readonly r: number };

/** The object under a point (squares), nearest first; a ship hull is never picked (the board's `_objAt`). */
export function objectAt<T extends Hittable>(objects: readonly T[], x: number, y: number): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const o of objects) {
    if (o.kind === "hull") continue;
    const d = Math.hypot(o.x - x, o.y - y);
    if (d < Math.max(0.6, o.r * 0.8) && d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return best;
}

// ---------------------------------------------------------------- brush and cells

/**
 * Brush sizes 1-5 (terrain tools ME9). A square brush covers n x n squares (the board's 1 / 2 / 3, now up to 5); a
 * round or soft brush has radius n (see `brushSquares`). A line (path, river) is n squares wide.
 */
export const BRUSHES = [1, 2, 3, 4, 5] as const;
export type Brush = (typeof BRUSHES)[number];

/**
 * The brush's footprint (ME9): square (the board's n x n), round (a disc), soft (a disc with a ragged rim, so painted
 * terrain gets an irregular, natural edge).
 */
export const BRUSH_KINDS = ["square", "round", "soft"] as const;
export type BrushKind = (typeof BRUSH_KINDS)[number];

/** A square's index in a stroke: y * w + x. */
export const squareIndex = (x: number, y: number, w: number): number => y * w + x;

/** A stable value in [0, 1) per square and stroke seed (the soft brush's ragged rim). */
export function squareNoise(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** How far past the soft brush's solid core its ragged rim reaches (squares); the chance fades to 0 across it. */
const SOFT_RIM = 1.5;

/**
 * The squares a brush covers around a point (squares), inside the map.
 * - square: n x n squares around the square under the point (the board's `cellsAround`);
 * - round: every square whose centre lies within n - 0.5 of the centre of the square under the point, so radius 1 is
 *   that square, 2 a 3 x 3 block, 3 a disc 5 squares across, 5 one 9 across;
 * - soft: a solid core within n - 1, then a rim out to n + 0.5 where each square is taken with a chance that falls
 *   from 1 to 0 across the rim. The chance is a fixed noise of the square and `seed` (one seed per stroke), so a
 *   stroke is ragged but the same input always gives the same squares.
 */
export function brushSquares(x: number, y: number, brush: number, w: number, h: number, kind: BrushKind = "square", seed = 0): number[] {
  const out: number[] = [];
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  if (kind === "square") {
    const lo = -Math.floor((brush - 1) / 2);
    for (let dy = 0; dy < brush; dy++) {
      for (let dx = 0; dx < brush; dx++) {
        const sx = cx + lo + dx;
        const sy = cy + lo + dy;
        if (sx >= 0 && sy >= 0 && sx < w && sy < h) out.push(squareIndex(sx, sy, w));
      }
    }
    return out;
  }
  const solid = kind === "round" ? brush - 0.5 : brush - 1;
  const reach = kind === "round" ? solid : brush + 0.5;
  const span = Math.ceil(reach);
  for (let sy = cy - span; sy <= cy + span; sy++) {
    if (sy < 0 || sy >= h) continue;
    for (let sx = cx - span; sx <= cx + span; sx++) {
      if (sx < 0 || sx >= w) continue;
      const d = Math.hypot(sx - cx, sy - cy);
      if (d <= solid + 1e-9 || (d <= reach && squareNoise(sx, sy, seed) < 1 - (d - solid) / SOFT_RIM)) out.push(squareIndex(sx, sy, w));
    }
  }
  return out;
}

/**
 * The squares a brush adds while dragged from one point to the next (squares): the brush stamped every half square
 * along the way, so a fast drag leaves no gaps (`from` null: one stamp at `to`). Each square once, in stamping order.
 */
export function brushSegment(
  from: { x: number; y: number } | null,
  to: { x: number; y: number },
  brush: number,
  w: number,
  h: number,
  kind: BrushKind = "square",
  seed = 0,
): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  const stamp = (x: number, y: number) => {
    for (const s of brushSquares(x, y, brush, w, h, kind, seed)) {
      if (seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
  };
  if (from === null) {
    stamp(to.x, to.y);
    return out;
  }
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 0.5));
  for (let i = 1; i <= steps; i++) stamp(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
  return out;
}

// ---------------------------------------------------------------- terrain shapes (ME9)

/**
 * How a paint tool lays its value down (ME9): brush strokes; a fill bucket (the connected region under a click); a
 * rectangle dragged corner to corner; a polygon clicked corner by corner; a line (path, river) clicked point by
 * point, `brush` squares wide. Each fill or shape is one `paintCells` intent, so one undo step.
 */
export const PAINT_SHAPES = ["brush", "fill", "rect", "poly", "line"] as const;
export type PaintShape = (typeof PAINT_SHAPES)[number];

/** Corners of a polygon or points of a line: as many as a layout area may hold (ME3's cap). */
export const MAX_SHAPE_POINTS = 64;

export type ShapePoint = readonly [number, number];

/** The paint tools' settings (editor state): the brush footprint, the shape, and the polygon or line being drawn. */
export type PaintMode = { readonly brushKind: BrushKind; readonly shape: PaintShape; readonly points: readonly ShapePoint[] };

/** A polygon or line point: snapped to half squares (square corners, edge midpoints and centres), inside the map. */
export function shapePoint(x: number, y: number, w: number, h: number): ShapePoint {
  return [clamp(Math.round(x * 2) / 2, 0, w), clamp(Math.round(y * 2) / 2, 0, h)];
}

/** Every square of the rectangle with the squares under (x0, y0) and (x1, y1) as opposite corners, inside the map. */
export function rectSquares(x0: number, y0: number, x1: number, y1: number, w: number, h: number): number[] {
  const out: number[] = [];
  if (w <= 0 || h <= 0) return out;
  const ax = clamp(Math.floor(Math.min(x0, x1)), 0, w - 1);
  const bx = clamp(Math.floor(Math.max(x0, x1)), 0, w - 1);
  const ay = clamp(Math.floor(Math.min(y0, y1)), 0, h - 1);
  const by = clamp(Math.floor(Math.max(y0, y1)), 0, h - 1);
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) out.push(squareIndex(x, y, w));
  return out;
}

/** The squares inside a layout-style area whose centres it covers (`raster.ts`'s `areaHits`), within its bounds. */
function areaSquares(area: PaintArea, w: number, h: number): number[] {
  const pts = area.points ?? [];
  const xs = pts.map((p) => p[0]!);
  const ys = pts.map((p) => p[1]!);
  const pad = (area.width ?? 0) / 2 + 1;
  const x0 = clamp(Math.floor(Math.min(...xs) - pad), 0, w);
  const x1 = clamp(Math.ceil(Math.max(...xs) + pad), 0, w);
  const y0 = clamp(Math.floor(Math.min(...ys) - pad), 0, h);
  const y1 = clamp(Math.ceil(Math.max(...ys) + pad), 0, h);
  const out: number[] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (areaHits(area, x + 0.5, y + 0.5, w, h)) out.push(squareIndex(x, y, w));
  return out;
}

/**
 * The squares of a polygon (at least three corners): every square whose centre is inside, by the even-odd rule. This
 * is the generator's "poly" area rule (`raster.ts`), so a polygon painted here and one stored as an area cover the
 * same squares.
 */
export function polygonSquares(points: readonly ShapePoint[], w: number, h: number): number[] {
  if (points.length < 3) return [];
  return areaSquares({ terrain: "grass", shape: "poly", points }, w, h);
}

/**
 * The squares of a line `width` squares wide through the points (at least two): every square whose centre lies
 * within width / 2 of a segment. The generator's "path" area rule (`raster.ts`), as its roads and rivers are drawn.
 */
export function lineSquares(points: readonly ShapePoint[], width: number, w: number, h: number): number[] {
  if (points.length < 2) return [];
  return areaSquares({ terrain: "grass", shape: "path", points, width }, w, h);
}

/** Corners a polygon, points a line needs before it can be finished. */
export const minShapePoints = (shape: "poly" | "line"): number => (shape === "poly" ? 3 : 2);

/** The squares a finished polygon or line covers. */
export function shapeSquares(shape: "poly" | "line", points: readonly ShapePoint[], width: number, w: number, h: number): number[] {
  return shape === "poly" ? polygonSquares(points, w, h) : lineSquares(points, width, w, h);
}

// ---------------------------------------------------------------- shapes stored as areas (MF4)

/** A water line at least this wide (squares) gets a deep-water channel down its middle (MF4). */
export const RIVER_CHANNEL_MIN_WIDTH = 3;

/**
 * The layout areas a finished Terrain polygon or line is stored as (map editor MF4, bead dcm-5rhs.19), so the Areas
 * tool can later select and reshape it: a polygon is a "poly" area, a line a "path" area `width` squares wide (the
 * generator's own rules, so it covers exactly `shapeSquares`). A water line `RIVER_CHANNEL_MIN_WIDTH` or wider (the
 * River preset) adds a deep-water path on the same points, two squares narrower, painted above it. Empty when the
 * shape has too few points.
 */
export function shapeAreas(shape: "poly" | "line", points: readonly ShapePoint[], width: number, terrain: Terrain): CombatArea[] {
  if (points.length < minShapePoints(shape)) return [];
  const pts = points.slice(0, MAX_SHAPE_POINTS).map(([x, y]) => [x, y]);
  if (shape === "poly") return [{ terrain, shape: "poly", points: pts }];
  const out: CombatArea[] = [{ terrain, shape: "path", points: pts, width }];
  if (terrain === "water" && width >= RIVER_CHANNEL_MIN_WIDTH) {
    out.push({ terrain: "deep", shape: "path", points: pts.map((p) => [...p]), width: width - 2 });
  }
  return out;
}

/**
 * The squares among `squares` that hold painted terrain or a painted texture. Painted squares are drawn over every
 * area (`raster.ts` `rasterize`), so a shape stored as an area erases them in the same step to show (MF4).
 */
export function paintedAmong(
  squares: readonly number[],
  cells: readonly CellTile[],
  textureTiles: readonly { readonly tile: number; readonly cells: string }[] | undefined,
  w: number,
): number[] {
  const painted = (tiles: readonly { readonly tile: number; readonly cells: string }[], s: number) => {
    const y = Math.floor(s / w);
    const row = tiles.find((t) => t.tile === tileOf(y));
    const code = row?.cells[(y - tileOf(y) * CELL_TILE_ROWS) * w + (s % w)];
    return code !== undefined && code !== CELL_UNPAINTED;
  };
  const terrain = cells.filter((t) => t.layer === "terrain");
  return squares.filter((s) => painted(terrain, s) || painted(textureTiles ?? [], s));
}

/** A second tap this close (squares) to the last point, this soon (ms), finishes the shape (a double-click / tap). */
export const DOUBLE_TAP_SQUARES = 0.5;
export const DOUBLE_TAP_MS = 450;

/**
 * What a click or tap at `p` does to a polygon or line being drawn:
 * - "finish": a quick second tap on the last point, or (polygon) a tap on the first corner, once it has enough points;
 * - "ignore": another tap on the last point that does not finish it, or a point past MAX_SHAPE_POINTS;
 * - "add": anything else adds the point.
 */
export function shapeTap(
  shape: "poly" | "line",
  points: readonly ShapePoint[],
  p: ShapePoint,
  now: number,
  lastAt: number | null,
): "add" | "finish" | "ignore" {
  const near = (q: ShapePoint | undefined) => q !== undefined && Math.hypot(q[0] - p[0], q[1] - p[1]) <= DOUBLE_TAP_SQUARES;
  const enough = points.length >= minShapePoints(shape);
  if (near(points.at(-1))) return enough && lastAt !== null && now - lastAt <= DOUBLE_TAP_MS ? "finish" : "ignore";
  if (shape === "poly" && enough && near(points[0])) return "finish";
  return points.length >= MAX_SHAPE_POINTS ? "ignore" : "add";
}

/**
 * The polygon or line being drawn as the preview shows it (answer C6, bead dcm-5rhs.25): its points with the pointer's
 * point (`shapePoint`, where a click would land) as the next one, so the full shape (filled polygon, full-width line)
 * follows the pointer. Just the points when nothing is drawn yet, there is no pointer, the pointer is on the last
 * point or the shape is full (MAX_SHAPE_POINTS).
 */
export function previewShapePoints(points: readonly ShapePoint[], pointer: ShapePoint | null): readonly ShapePoint[] {
  if (pointer === null || points.length === 0 || points.length >= MAX_SHAPE_POINTS) return points;
  const last = points.at(-1)!;
  return last[0] === pointer[0] && last[1] === pointer[1] ? points : [...points, pointer];
}

/**
 * The fill bucket's region (ME9): the squares 4-connected to the one under (x, y) that look the same, `keys[y * w + x]`
 * being what a square looks like (`fillKeys`). Sorted; empty when the point is off the map.
 *
 * Drawn walls stop it (answer C3, bead dcm-5rhs.25): a step from a square to its neighbour is not taken when the line
 * between their centres crosses a run that blocks movement (`traceStep`, walls.ts): a wall, a closed door, a window,
 * an unrevealed (or closed revealed) secret door, a one-way wall. An open door lets it through, and so does a low wall
 * (movement only finds it difficult). The region may still reach a square round the end of a wall.
 */
export function fillRegion(
  keys: readonly string[],
  x: number,
  y: number,
  w: number,
  h: number,
  walls: readonly WallRun[] | null = null,
): number[] {
  const prepared = prepareWalls(walls, w, h);
  const sx = Math.floor(x);
  const sy = Math.floor(y);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return [];
  const start = squareIndex(sx, sy, w);
  const key = keys[start];
  const seen = new Uint8Array(w * h);
  const out: number[] = [];
  const stack = [start];
  seen[start] = 1;
  while (stack.length > 0) {
    const s = stack.pop()!;
    out.push(s);
    const cx = s % w;
    const cy = (s - cx) / w;
    for (const n of [cx > 0 ? s - 1 : -1, cx < w - 1 ? s + 1 : -1, cy > 0 ? s - w : -1, cy < h - 1 ? s + w : -1]) {
      if (n < 0 || seen[n] || keys[n] !== key) continue;
      // Not marked as seen: a square behind a wall may still be reached another way round.
      if (prepared !== null && traceStep(prepared, cx + 0.5, cy + 0.5, (n % w) + 0.5, Math.floor(n / w) + 0.5) === "block") continue;
      seen[n] = 1;
      stack.push(n);
    }
  }
  return out.sort((a, b) => a - b);
}

/**
 * What every square of a map looks like to the fill bucket: its terrain (the layout's areas with the painted terrain
 * on top, the one terrain per square movement and vision read) and, on a Sprites map, its painted texture code.
 */
export function fillKeys(
  spec: { readonly w: number; readonly h: number; readonly base?: string; readonly areas?: PaintSpec["areas"] },
  paint: PaintedTerrain | undefined,
  textureTiles: readonly { readonly tile: number; readonly cells: string }[] | undefined,
): string[] {
  const w = Math.max(0, Math.floor(spec.w));
  const h = Math.max(0, Math.floor(spec.h));
  const grid = rasterize({ w, h, base: spec.base, areas: spec.areas }, 1, paint);
  const keys = new Array<string>(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) keys[squareIndex(x, y, w)] = grid[y]![x]!;
  for (const { tile, cells } of textureTiles ?? []) {
    if (cells.length !== CELL_TILE_ROWS * w) continue;
    for (let i = 0; i < cells.length; i++) {
      const code = cells[i]!;
      const y = tile * CELL_TILE_ROWS + Math.floor(i / w);
      if (code === CELL_UNPAINTED || y >= h) continue;
      keys[squareIndex(i % w, y, w)] += `|${code}`;
    }
  }
  return keys;
}

/** What a stroke paints: a terrain, a sight blocker, or erasing one of the two (Erase terrain / Clear sight). */
export type PaintValue = Terrain | "block" | "eraseTerrain" | "eraseBlock";

/** A layer a stroke may write: the D9 painted layers and the sprite-packs texture layer (P9). */
export type StrokeLayer = Exclude<CellLayer, "fog"> | "texture";

/**
 * The layers a stroke writes, each with the code it puts in every touched square. Painting or erasing terrain also
 * clears the hand-painted texture there (sprite packs P9), so the texture layer never contradicts the terrain the
 * vision engine and Classic read; on a map without textures that clear writes nothing.
 */
export function strokeLayers(paint: PaintValue): { layer: StrokeLayer; code: string }[] {
  if (paint === "block") return [{ layer: "block", code: BLOCK_CODE }];
  if (paint === "eraseTerrain") return [{ layer: "terrain", code: CELL_UNPAINTED }, { layer: "texture", code: CELL_UNPAINTED }];
  if (paint === "eraseBlock") return [{ layer: "block", code: CELL_UNPAINTED }];
  return [{ layer: "terrain", code: codeOfTerrain(paint) }, { layer: "texture", code: CELL_UNPAINTED }];
}

/** The squares of a stroke grouped by tile, as positions inside each tile's string. */
export function squaresByTile(squares: readonly number[], w: number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const s of squares) {
    const x = s % w;
    const y = Math.floor(s / w);
    const tile = tileOf(y);
    const list = out.get(tile) ?? [];
    list.push((y - tile * CELL_TILE_ROWS) * w + x);
    out.set(tile, list);
  }
  return out;
}

/**
 * A tile's string after writing `code` at `positions`. A tile stored for another width (an image map whose grid
 * changed size) cannot be read square by square any more, so it starts over empty.
 */
export function paintTile(cells: string | null, w: number, positions: readonly number[], code: string): string {
  const size = CELL_TILE_ROWS * w;
  const chars = (cells !== null && cells.length === size ? cells : CELL_UNPAINTED.repeat(size)).split("");
  for (const p of positions) if (p >= 0 && p < size) chars[p] = code;
  return chars.join("");
}

/** Whether a tile holds no painted square (it is then deleted rather than stored). */
export const isEmptyTile = (cells: string): boolean => /^\.*$/.test(cells);

/**
 * A map's painted tiles after one stroke (the client's optimistic copy of what `paintCells` stores): touched
 * tiles rewritten, emptied ones dropped, every other tile unchanged.
 */
export function paintLayoutCells<T extends CellTile>(tiles: readonly T[], w: number, squares: readonly number[], paint: PaintValue): CellTile[] {
  const byTile = squaresByTile(squares, w);
  let out: CellTile[] = [...tiles];
  for (const { layer, code } of strokeLayers(paint)) {
    // The texture layer travels apart (`textureCells`); `paintLayoutTextures` updates it.
    if (layer === "texture") continue;
    for (const [tile, positions] of byTile) {
      const i = out.findIndex((t) => t.layer === layer && t.tile === tile);
      const before = i >= 0 ? out[i]!.cells : null;
      if (before === null && code === CELL_UNPAINTED) continue;
      const after = paintTile(before, w, positions, code);
      if (isEmptyTile(after)) out = out.filter((_, j) => j !== i);
      else if (i >= 0) out = out.map((t, j) => (j === i ? { layer, tile, cells: after } : t));
      else out.push({ layer, tile, cells: after });
    }
  }
  return out;
}

// ---------------------------------------------------------------- Sprites style (sprite packs P9)

/** A texture stroke (Sprites style): paints `texture` on the texture layer and its terrain class on the terrain layer. */
export type TexturePaint = { readonly layer: "texture"; readonly texture: ConvexSpriteRef };

/** Whether two sprite refs name the same sprite. */
export function sameRef(a: SpriteRef, b: SpriteRef): boolean {
  return "builtin" in a ? "builtin" in b && a.builtin === b.builtin : "uploaded" in b && a.uploaded === b.uploaded;
}

/** A sprite's default radius (D4: r = max(w, h) / 2), inside the editor's bounds. */
export const spriteRadius = (w: number, h: number): number => objectRadius(Math.max(w, h) / 2);

/** What placing an object sprite stores besides its ref: its Classic look (D1, D2) and its default radius (D4). */
export type SpritePlacement = { kind: ObjectKind; variant?: string; r: number };

/** The placement of a built-in object sprite, or null when the key is not an object in the catalog. */
export function builtinPlacement(key: string): SpritePlacement | null {
  const entry = catalogEntry(key);
  if (entry === null || entry.category !== "object") return null;
  return { kind: entry.classic.kind, ...(entry.classic.variant === undefined ? {} : { variant: entry.classic.variant }), r: spriteRadius(entry.w, entry.h) };
}

/** The placement of an uploaded object sprite from its row (`classicKind` / `classicVariant`, w x h squares). */
export function uploadedPlacement(row: { classicKind: ObjectKind; classicVariant?: string; w: number; h: number }): SpritePlacement {
  return { kind: row.classicKind, ...(row.classicVariant === undefined ? {} : { variant: row.classicVariant }), r: spriteRadius(row.w, row.h) };
}

/** The terrain class a built-in texture paints, or null when the key is not a texture in the catalog. */
export function builtinTextureTerrain(key: string): Terrain | null {
  const entry = catalogEntry(key);
  return entry !== null && entry.category === "texture" ? entry.terrain : null;
}

/** Texture codes present in a map's texture tiles. */
export function usedTextureCodes(tiles: readonly { readonly cells: string }[]): Set<string> {
  const out = new Set<string>();
  for (const { cells } of tiles) for (const ch of cells) if (ch !== CELL_UNPAINTED) out.add(ch);
  return out;
}

/**
 * Where a texture goes in the map's palette (at most TEXTURE_CODES.length = MAX_TEXTURE_PALETTE entries): its
 * existing slot, else a new one at the end, else the first slot no painted square uses any more (its old texture is
 * gone from the map). Null when every slot is in use (SPRITE_PALETTE_FULL).
 */
export function paletteSlot<R extends SpriteRef>(
  palette: readonly R[],
  ref: R,
  used: ReadonlySet<string>,
): { palette: R[]; index: number; changed: boolean } | null {
  const found = palette.findIndex((p) => sameRef(p, ref));
  if (found >= 0) return { palette: [...palette], index: found, changed: false };
  if (palette.length < TEXTURE_CODES.length) return { palette: [...palette, ref], index: palette.length, changed: true };
  const free = palette.findIndex((_, i) => !used.has(TEXTURE_CODES[i]!));
  if (free < 0) return null;
  return { palette: palette.map((p, i) => (i === free ? ref : p)), index: free, changed: true };
}

/** The texture layer's code for palette slot `index`. */
export const textureCode = (index: number): string => TEXTURE_CODES[index]!;

/**
 * A map's texture tiles after writing `code` at `squares` (the client's optimistic copy of what `paintCells` stores
 * on the texture layer): touched tiles rewritten, emptied ones dropped.
 */
export function paintLayoutTextures<T extends { tile: number; cells: string }>(
  tiles: readonly T[],
  w: number,
  squares: readonly number[],
  code: string,
): { tile: number; cells: string }[] {
  let out: { tile: number; cells: string }[] = tiles.map(({ tile, cells }) => ({ tile, cells }));
  for (const [tile, positions] of squaresByTile(squares, w)) {
    const i = out.findIndex((t) => t.tile === tile);
    const before = i >= 0 ? out[i]!.cells : null;
    if (before === null && code === CELL_UNPAINTED) continue;
    const after = paintTile(before, w, positions, code);
    if (isEmptyTile(after)) out = out.filter((_, j) => j !== i);
    else if (i >= 0) out = out.map((t, j) => (j === i ? { tile, cells: after } : t));
    else out.push({ tile, cells: after });
  }
  return out;
}
