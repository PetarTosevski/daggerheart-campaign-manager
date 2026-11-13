/**
 * AI room furnishing (plan map-editor ME11; docs/tasks/TASK-ME11.md). Pure: no React, no Convex runtime, relative imports
 * only (CH6), so the server (`convex/combatMapFurnish.ts`), the editor and the unit tests share one set of rules.
 *
 * - A room is a polygon in squares (`Pt[]`): a rectangle the GM drags, a closed wall run (ME8) or a terrain area (ME10;
 *   rectangles, ellipses and polygons). `cleanRoom` makes it storable or refuses it.
 * - The campaign's setting (`FurnishScope`) says what a furnishing may add: objects only (the default), objects and a
 *   floor, or the whole room (objects, floor, inner walls and doors).
 * - Claude's reply is cleaned (`cleanFurnishing`: unknown kinds or sprites dropped, numbers clamped, the floor and the
 *   walls ignored when the scope does not allow them), then placed (`placeFurnishing`): an object whose centre lies
 *   outside the room, whose footprint touches the room's edge or a wall run, or that stands in front of a door is
 *   dropped; an inner wall with a point outside the room is dropped. Dropped parts are never stored.
 * - Without Claude, `keywordFurnishing` places themed objects (tavern, crypt, library...) through the same rules.
 */

import type { ObjectKind, ObjectVariant, Terrain } from "../domain/combat-map/spec";
import { OBJECT_VARIANTS } from "../domain/combat-map/spec";
import type { PaletteEntry, PaletteRef, SpritePalette } from "../sprite-packs/sprite-layout";

export type Pt = [number, number];

// ---------------------------------------------------------------- the setting

/** What a furnishing may add (the campaign's Combat Map setting): objects; objects and floor; the whole room. */
export const FURNISH_SCOPES = ["objects", "floor", "room"] as const;
export type FurnishScope = (typeof FURNISH_SCOPES)[number];
/** The setting when the GM never changed it (user decision: objects only by default). */
export const DEFAULT_FURNISH_SCOPE: FurnishScope = "objects";

export const allowsFloor = (scope: FurnishScope): boolean => scope !== "objects";
export const allowsWalls = (scope: FurnishScope): boolean => scope === "room";

// ---------------------------------------------------------------- limits

/** Longest theme ("a dwarven tavern with a long bar"). */
export const MAX_THEME = 200;
/** Points of a room polygon (an area's or a wall run's limit). */
export const MAX_ROOM_POINTS = 64;
/** Smallest room (square squares). */
export const MIN_ROOM_AREA = 1;
/** Objects one furnishing places. */
export const MAX_FURNISH_OBJECTS = 40;
/** Inner wall runs (walls, doors, windows) one furnishing adds. */
export const MAX_FURNISH_WALLS = 16;
/** Points per inner wall run. */
export const MAX_FURNISH_WALL_POINTS = 16;
/** An object's footprint: this share of its radius must stay clear of the room's edge and of every wall run. */
export const FOOTPRINT = 0.7;
/** The smallest clearance (squares) any object keeps from a wall. */
export const MIN_CLEARANCE = 0.3;
/** Squares kept clear in front of a door, on top of the object's footprint. */
export const DOOR_CLEARANCE = 1;
/** How far (squares) outside the room an inner wall's point may lie (it may end on the room's own wall). */
export const EDGE_TOLERANCE = 0.5;
/** Two objects closer than this (squares) are one too many. */
export const MIN_SPACING = 0.3;

/** Floors a furnishing may paint. */
export const FLOOR_TERRAINS = ["stone", "wood", "dirt", "cave", "sand", "grass", "snow", "path"] as const satisfies readonly Terrain[];
export type FloorTerrain = (typeof FLOOR_TERRAINS)[number];
const isFloor = (t: unknown): t is FloorTerrain => typeof t === "string" && (FLOOR_TERRAINS as readonly string[]).includes(t);

/** Inner wall kinds a whole-room furnishing may draw. */
export const INNER_WALL_KINDS = ["wall", "door", "window", "low"] as const;
export type InnerWallKind = (typeof INNER_WALL_KINDS)[number];
const isInnerKind = (k: unknown): k is InnerWallKind => typeof k === "string" && (INNER_WALL_KINDS as readonly string[]).includes(k);

/** Classic kinds a furnishing may place, with their default radius (the editor's PLACEABLE_OBJECTS sizes). */
export const FURNISH_KINDS = {
  table: 1,
  chest: 0.8,
  crate: 0.8,
  barrel: 0.8,
  pillar: 0.9,
  statue: 1.2,
  rubble: 1,
  bones: 0.8,
  walltorch: 0.6,
  torch: 0.6,
  campfire: 1,
  crystal: 0.6,
  mushroom: 0.7,
  rock: 0.8,
  boulder: 1.1,
  log: 1,
  tent: 2,
  bush: 0.9,
  tree: 1.6,
  deadtree: 1.6,
} as const satisfies Partial<Record<ObjectKind, number>>;
export type FurnishKind = keyof typeof FURNISH_KINDS;
const isFurnishKind = (k: unknown): k is FurnishKind => typeof k === "string" && Object.hasOwn(FURNISH_KINDS, k);

const R_MIN = 0.3;
const R_MAX = 4;

// ---------------------------------------------------------------- geometry

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The polygon's area (square squares). */
export function polygonArea(poly: readonly Pt[]): number {
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) sum += (poly[j]![0] + poly[i]![0]) * (poly[j]![1] - poly[i]![1]);
  return Math.abs(sum) / 2;
}

/** Whether (x, y) lies inside the polygon (even-odd rule). */
export function insidePolygon(poly: readonly Pt[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from (x, y) to the segment a-b. */
export function segmentDistance(x: number, y: number, a: readonly number[], b: readonly number[]): number {
  const ax = a[0]!;
  const ay = a[1]!;
  const dx = b[0]! - ax;
  const dy = b[1]! - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp(((x - ax) * dx + (y - ay) * dy) / len2, 0, 1);
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/** Distance from (x, y) to a polyline (`closed`: the last point joins the first). */
export function polylineDistance(points: readonly (readonly number[])[], x: number, y: number, closed = false): number {
  let best = Infinity;
  const n = points.length;
  if (n === 1) return Math.hypot(x - points[0]![0]!, y - points[0]![1]!);
  for (let i = 0; i + 1 < n; i++) best = Math.min(best, segmentDistance(x, y, points[i]!, points[i + 1]!));
  if (closed && n > 2) best = Math.min(best, segmentDistance(x, y, points[n - 1]!, points[0]!));
  return best;
}

/** The room's bounding box. */
export function roomBounds(poly: readonly Pt[]): { x0: number; y0: number; x1: number; y1: number } {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** The room's centre of mass (its bounding box's centre for a degenerate polygon). */
export function roomCentre(poly: readonly Pt[]): Pt {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x0, y0] = poly[j]!;
    const [x1, y1] = poly[i]!;
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const b = roomBounds(poly);
    return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

/**
 * A room as the server keeps it: points that are finite [x, y] pairs, clamped onto the map and kept to 1/1000 square,
 * repeated points (and a closing point equal to the first) dropped. Null for fewer than three or more than
 * MAX_ROOM_POINTS points, or a room smaller than MIN_ROOM_AREA.
 */
export function cleanRoom(raw: readonly (readonly number[])[], w: number, h: number): Pt[] | null {
  if (raw.length > MAX_ROOM_POINTS + 1) return null;
  const out: Pt[] = [];
  for (const p of raw) {
    if (p.length !== 2 || !finite(p[0]) || !finite(p[1])) return null;
    const pt: Pt = [round3(clamp(p[0], 0, w)), round3(clamp(p[1], 0, h))];
    const last = out.at(-1);
    if (last && last[0] === pt[0] && last[1] === pt[1]) continue;
    out.push(pt);
  }
  const first = out[0];
  const last = out.at(-1);
  if (out.length > 1 && first && last && first[0] === last[0] && first[1] === last[1]) out.pop();
  if (out.length < 3 || out.length > MAX_ROOM_POINTS) return null;
  return polygonArea(out) >= MIN_ROOM_AREA ? out : null;
}

/** The squares (`y * w + x`) whose centres lie inside the room: what a floor paints. */
export function roomSquares(poly: readonly Pt[], w: number, h: number): number[] {
  const b = roomBounds(poly);
  const out: number[] = [];
  for (let y = Math.max(0, Math.floor(b.y0)); y < Math.min(h, Math.ceil(b.y1)); y++) {
    for (let x = Math.max(0, Math.floor(b.x0)); x < Math.min(w, Math.ceil(b.x1)); x++) {
      if (insidePolygon(poly, x + 0.5, y + 0.5)) out.push(y * w + x);
    }
  }
  return out;
}

// ---------------------------------------------------------------- picking a room (the editor)

/** Where a room came from, for the panel's label. */
export type RoomSource = "box" | "walls" | "area";
/** The room the Furnish tool holds (`mapId`: the map it was picked on). */
export type FurnishRoom = { mapId: string; source: RoomSource; points: Pt[] };

/** A dragged rectangle as a room (corners in any order). */
export function rectRoom(x0: number, y0: number, x1: number, y1: number): Pt[] {
  const [a, b] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [c, d] = [Math.min(y0, y1), Math.max(y0, y1)];
  return [
    [a, c],
    [b, c],
    [b, d],
    [a, d],
  ];
}

/** Points an ellipse becomes. */
const ELLIPSE_POINTS = 24;

/** The area fields a room reads (`combatAreaValidator`). */
export type RoomArea = { shape: string; x?: number; y?: number; w?: number; h?: number; rx?: number; ry?: number; points?: number[][] };

/** A terrain area as a room: a rectangle, an ellipse (as a polygon) or a polygon; null for a path or a border. */
export function areaRoom(area: RoomArea): Pt[] | null {
  const x = area.x ?? 0;
  const y = area.y ?? 0;
  switch (area.shape) {
    case "rect":
      return rectRoom(x, y, x + (area.w ?? 0), y + (area.h ?? 0));
    case "ellipse": {
      const rx = area.rx ?? 0;
      const ry = area.ry ?? 0;
      return Array.from({ length: ELLIPSE_POINTS }, (_, i): Pt => {
        const t = (i / ELLIPSE_POINTS) * Math.PI * 2;
        return [round3(x + rx * Math.cos(t)), round3(y + ry * Math.sin(t))];
      });
    }
    case "poly":
      return (area.points ?? []).filter((p) => p.length >= 2).map((p): Pt => [p[0]!, p[1]!]);
    default:
      return null;
  }
}

/** A wall run as a room when it is closed (it ends where it starts) and has at least three corners; else null. */
export function runRoom(points: readonly (readonly number[])[]): Pt[] | null {
  if (points.length < 4) return null;
  const first = points[0]!;
  const last = points.at(-1)!;
  if (Math.hypot(first[0]! - last[0]!, first[1]! - last[1]!) > 1e-3) return null;
  return points.slice(0, -1).map((p): Pt => [p[0]!, p[1]!]);
}

/**
 * The room under a point: the smallest closed wall run around it, else the topmost rectangle, ellipse or polygon area
 * holding it. Null when there is none.
 */
export function roomAt(
  x: number,
  y: number,
  walls: readonly { points: readonly (readonly number[])[] }[],
  areas: readonly RoomArea[],
): { source: RoomSource; points: Pt[] } | null {
  let best: Pt[] | null = null;
  for (const run of walls) {
    const poly = runRoom(run.points);
    if (poly && insidePolygon(poly, x, y) && (best === null || polygonArea(poly) < polygonArea(best))) best = poly;
  }
  if (best) return { source: "walls", points: best };
  for (let i = areas.length - 1; i >= 0; i--) {
    const poly = areaRoom(areas[i]!);
    if (poly && poly.length >= 3 && insidePolygon(poly, x, y)) return { source: "area", points: poly };
  }
  return null;
}

// ---------------------------------------------------------------- a furnishing

/** One object a furnishing places: a Classic kind, plus a sprite on a Sprites map. */
export type FurnishObject<U extends string = string> = {
  kind: ObjectKind;
  x: number;
  y: number;
  r: number;
  rot: number;
  variant?: ObjectVariant;
  sprite?: PaletteRef<U>;
};

/** One inner wall run (whole-room scope). */
export type FurnishWall = { kind: InnerWallKind; points: Pt[] };

/** What a furnishing adds: objects, and as the scope allows a floor and inner walls. */
export type Furnishing<U extends string = string> = { objects: FurnishObject<U>[]; floor: FloorTerrain | null; walls: FurnishWall[] };

/** What a furnishing must stay clear of: the map's wall runs, its door objects and its painted wall squares. */
export type Obstacles = {
  walls: readonly { kind: string; points: readonly (readonly number[])[] }[];
  doorObjects?: readonly { x: number; y: number }[];
  /** Whether the square under (x, y) is painted solid (wall or void terrain). */
  blocked?: (x: number, y: number) => boolean;
};

/** Why a part was dropped. */
export type DropReason = "outside" | "wall" | "door" | "overlap";

const isDoorRun = (kind: string) => kind === "door" || kind === "secret";

/** Why an object cannot stand where it is, or null when it fits. */
export function objectProblem(o: { x: number; y: number; r: number }, room: readonly Pt[], obstacles: Obstacles): DropReason | null {
  const clear = Math.max(MIN_CLEARANCE, o.r * FOOTPRINT);
  if (!insidePolygon(room, o.x, o.y) || polylineDistance(room, o.x, o.y, true) < clear) return "outside";
  for (const run of obstacles.walls) {
    const d = polylineDistance(run.points, o.x, o.y);
    if (d < clear) return "wall";
    if (isDoorRun(run.kind) && d < clear + DOOR_CLEARANCE) return "door";
  }
  for (const door of obstacles.doorObjects ?? []) if (Math.hypot(door.x - o.x, door.y - o.y) < clear + DOOR_CLEARANCE) return "door";
  if (obstacles.blocked?.(o.x, o.y)) return "wall";
  return null;
}

/** Whether an inner wall stays in the room: every point inside it or within EDGE_TOLERANCE of its edge. */
export function wallInRoom(points: readonly Pt[], room: readonly Pt[]): boolean {
  return points.every(([x, y]) => insidePolygon(room, x, y) || polylineDistance(room, x, y, true) <= EDGE_TOLERANCE);
}

/**
 * The parts of a furnishing that fit the room: inner walls with every point in the room (whole-room scope only), then
 * objects clear of the room's edge, of every wall run (the map's and the new ones), of doors and of each other, at
 * most MAX_FURNISH_OBJECTS. The floor is kept only when the scope allows it. `dropped` counts what was left out.
 */
export function placeFurnishing<U extends string>(
  plan: Furnishing<U>,
  room: readonly Pt[],
  obstacles: Obstacles,
  scope: FurnishScope,
): Furnishing<U> & { dropped: number } {
  let dropped = 0;
  const walls: FurnishWall[] = [];
  if (allowsWalls(scope)) {
    for (const wall of plan.walls) {
      if (walls.length < MAX_FURNISH_WALLS && wallInRoom(wall.points, room)) walls.push(wall);
      else dropped++;
    }
  }
  const all: Obstacles = { ...obstacles, walls: [...obstacles.walls, ...walls] };
  const objects: FurnishObject<U>[] = [];
  for (const o of plan.objects) {
    const crowded = objects.some((k) => Math.hypot(k.x - o.x, k.y - o.y) < MIN_SPACING);
    if (objects.length >= MAX_FURNISH_OBJECTS || crowded || objectProblem(o, room, all) !== null) dropped++;
    else objects.push(o);
  }
  return { objects, floor: allowsFloor(scope) ? plan.floor : null, walls, dropped };
}

// ---------------------------------------------------------------- Claude

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const VARIANTS: ReadonlySet<string> = new Set(OBJECT_VARIANTS);
const fmt = (n: number) => String(Math.round(n * 100) / 100);
const ptText = (p: readonly number[]) => `[${fmt(p[0]!)},${fmt(p[1]!)}]`;

function spriteLine(e: PaletteEntry): string {
  return `${e.token} (${e.name}; ${e.w}x${e.h}${e.sight === "block" ? "; blocks sight" : ""})`;
}

/** What the prompt says about the map and the room. */
export type FurnishPromptInput = {
  theme: string;
  room: readonly Pt[];
  scope: FurnishScope;
  /** The map's wall runs near the room (the prompt lists at most 40). */
  walls: readonly { kind: string; points: readonly (readonly number[])[] }[];
  /** A Sprites map's palette (its setting's and common's sprites, the GM's uploaded ones); null on a Classic map. */
  palette: SpritePalette | null;
};

/** Wall runs the prompt lists. */
const PROMPT_WALLS = 40;

/** The furnishing prompt: the room, the walls and doors around it, what to reply and what may be placed. */
export function furnishPrompt({ theme, room, scope, walls, palette }: FurnishPromptInput): string {
  const b = roomBounds(room);
  const near = walls
    .filter((run) => run.points.some((p) => p[0]! >= b.x0 - 1 && p[0]! <= b.x1 + 1 && p[1]! >= b.y0 - 1 && p[1]! <= b.y1 + 1))
    .slice(0, PROMPT_WALLS);
  const objectShape = palette
    ? '{"sprite","x","y","rot","scale"}: sprite = one of the SPRITES below, written exactly; x,y = centre in squares; rot = radians; scale = 0.5-2 (1 = the listed size)'
    : `{"kind","x","y","r","rot"}: kind = one of ${Object.keys(FURNISH_KINDS).join(",")}; x,y = centre in squares; r = radius in squares (table ~1, chest/crate/barrel ~0.8, pillar ~0.9, statue ~1.2, walltorch ~0.6 placed near a wall); rot = radians`;
  const sprites = palette ? palette.entries.filter((e) => e.category === "object") : [];
  const floorLine = allowsFloor(scope) ? `"floor": one of ${FLOOR_TERRAINS.join(",")} (the room's floor)` : null;
  const wallLine = allowsWalls(scope)
    ? `"walls": [{"kind","points"}] inner walls that divide the room, kind = one of ${INNER_WALL_KINDS.join(",")} ("door" and "window" are short runs of about 1 square set into a wall), points = [[x,y],...] inside the room, at most ${MAX_FURNISH_WALLS} runs`
    : null;
  const fields = ['"objects": [...]', floorLine, wallLine].filter((f) => f !== null).join(", ");
  return (
    "You furnish one room of a top-down tabletop battle map (square grid, each square is 5 feet). Place objects that fit the THEME.\n" +
    `ROOM: the polygon ${room.map(ptText).join(",")} in squares (x to the right, y down); it spans x ${fmt(b.x0)}-${fmt(b.x1)}, y ${fmt(b.y0)}-${fmt(b.y1)}.\n` +
    (near.length > 0 ? `WALLS AND DOORS already there: ${near.map((r) => `${r.kind} ${r.points.map(ptText).join("-")}`).join("; ")}.\n` : "") +
    `Reply with ONLY one JSON object: {${fields}}.\n` +
    `OBJECTS: ${objectShape}.\n` +
    (palette ? `SPRITES: ${sprites.map(spriteLine).join("; ")}.\n` : "") +
    `RULES: every object stays inside the room and clear of its walls (its centre at least its radius from any wall); keep about one square free in front of every door; keep a walkable path through the room; 4-${Math.min(25, MAX_FURNISH_OBJECTS)} objects depending on the room's size; large furniture against the walls, nothing overlapping.` +
    (allowsWalls(scope) ? " Inner walls are optional; use them only where the THEME calls for separate spaces, and give every enclosed space a door." : "") +
    `\nTHEME: ${theme}`
  );
}

/**
 * Claude's reply as a furnishing (shape only; `placeFurnishing` checks the room). Objects whose kind (Classic) or
 * sprite (Sprites: a palette object) is unknown are dropped; numbers are clamped. The floor is kept only when the
 * scope allows it and it is a known floor; inner walls only in the whole-room scope, with a known kind and 2..16 finite
 * points. Null when the reply is not a JSON object.
 */
export function cleanFurnishing<U extends string>(raw: unknown, scope: FurnishScope, palette: SpritePalette<U> | null, w: number, h: number): Furnishing<U> | null {
  if (!isRecord(raw)) return null;
  const objects: FurnishObject<U>[] = [];
  for (const o of Array.isArray(raw.objects) ? raw.objects.slice(0, MAX_FURNISH_OBJECTS * 2) : []) {
    if (!isRecord(o) || !finite(o.x) || !finite(o.y)) continue;
    const x = round3(clamp(o.x, 0, w));
    const y = round3(clamp(o.y, 0, h));
    const rot = finite(o.rot) ? round3(o.rot) : 0;
    if (palette) {
      const entry = typeof o.sprite === "string" ? palette.byToken.get(o.sprite) : undefined;
      if (!entry || entry.category !== "object") continue;
      const scale = clamp(finite(o.scale) ? o.scale : 1, 0.5, 2);
      const r = round3(clamp((scale * Math.max(entry.w, entry.h)) / 2, R_MIN, R_MAX));
      objects.push({ kind: entry.classicKind, x, y, r, rot, ...(entry.classicVariant ? { variant: entry.classicVariant } : {}), sprite: entry.ref });
    } else {
      if (!isFurnishKind(o.kind)) continue;
      const r = round3(clamp(finite(o.r) ? o.r : FURNISH_KINDS[o.kind], R_MIN, R_MAX));
      const variant = typeof o.variant === "string" && VARIANTS.has(o.variant) ? (o.variant as ObjectVariant) : undefined;
      objects.push({ kind: o.kind, x, y, r, rot, ...(variant ? { variant } : {}) });
    }
  }
  const floor = allowsFloor(scope) && isFloor(raw.floor) ? raw.floor : null;
  const walls: FurnishWall[] = [];
  if (allowsWalls(scope)) {
    for (const wl of Array.isArray(raw.walls) ? raw.walls.slice(0, MAX_FURNISH_WALLS * 2) : []) {
      if (!isRecord(wl) || !isInnerKind(wl.kind) || !Array.isArray(wl.points)) continue;
      const pts = wl.points.filter((p): p is number[] => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]));
      if (pts.length !== wl.points.length || pts.length < 2 || pts.length > MAX_FURNISH_WALL_POINTS) continue;
      const points = pts.map((p): Pt => [round3(clamp(p[0]!, 0, w)), round3(clamp(p[1]!, 0, h))]);
      if (points.every((p) => p[0] === points[0]![0] && p[1] === points[0]![1])) continue;
      walls.push({ kind: wl.kind, points });
    }
  }
  return { objects, floor, walls };
}

// ---------------------------------------------------------------- the keyword furnisher

/** A theme of the keyword furnisher: its words, its floor, a centre piece, and what stands along the walls. */
type Theme = { words: readonly string[]; floor: FloorTerrain; centre: readonly FurnishKind[]; edge: readonly FurnishKind[] };

/** Themes in the order they are tried; the last one is the default. */
export const THEMES: readonly Theme[] = [
  { words: ["tavern", "inn", "bar", "pub", "alehouse", "feast", "dining"], floor: "wood", centre: ["table", "table", "table"], edge: ["barrel", "barrel", "crate", "chest", "walltorch", "walltorch"] },
  { words: ["crypt", "tomb", "grave", "catacomb", "ossuary", "mausoleum", "burial"], floor: "stone", centre: ["statue"], edge: ["bones", "bones", "pillar", "pillar", "rubble", "chest", "walltorch"] },
  { words: ["library", "study", "archive", "scriptorium", "office"], floor: "wood", centre: ["table", "table"], edge: ["chest", "crate", "crate", "statue", "walltorch", "walltorch"] },
  { words: ["temple", "shrine", "chapel", "church", "altar", "sanctum"], floor: "stone", centre: ["statue"], edge: ["pillar", "pillar", "pillar", "pillar", "torch", "torch"] },
  { words: ["throne", "hall", "castle", "palace", "court"], floor: "stone", centre: ["statue", "table"], edge: ["pillar", "pillar", "pillar", "pillar", "walltorch", "walltorch"] },
  { words: ["barracks", "guard", "armory", "armoury", "garrison"], floor: "wood", centre: ["table"], edge: ["chest", "chest", "crate", "barrel", "walltorch"] },
  { words: ["store", "storage", "storeroom", "warehouse", "cellar", "pantry", "larder", "supply"], floor: "stone", centre: ["crate", "crate"], edge: ["crate", "crate", "barrel", "barrel", "barrel", "chest"] },
  { words: ["prison", "jail", "gaol", "cell", "dungeon", "torture"], floor: "stone", centre: ["rubble"], edge: ["bones", "bones", "chest", "walltorch", "rubble"] },
  { words: ["kitchen", "bakery", "forge", "smithy", "workshop"], floor: "stone", centre: ["table", "campfire"], edge: ["barrel", "crate", "crate", "chest", "walltorch"] },
  { words: ["camp", "forest", "garden", "grove", "clearing", "courtyard"], floor: "grass", centre: ["campfire"], edge: ["tent", "log", "bush", "tree", "rock"] },
  { words: ["cave", "cavern", "mine", "grotto", "lair", "den"], floor: "cave", centre: ["crystal", "boulder"], edge: ["rock", "rock", "mushroom", "mushroom", "rubble", "bones"] },
  { words: [], floor: "stone", centre: ["table"], edge: ["crate", "barrel", "chest", "walltorch"] },
];

/** The theme the GM's words name (whole words, "taverns" and "Tavern" alike), else the default. */
export function pickTheme(theme: string): Theme {
  const words = new Set((theme.toLowerCase().match(/[a-z]+/g) ?? []).flatMap((w) => [w, w.replace(/e?s$/, "")]));
  return THEMES.find((t) => t.words.some((word) => words.has(word))) ?? THEMES[THEMES.length - 1]!;
}

/** mulberry32: deterministic per seed, the same in the browser and on the server. */
function random(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Objects for the theme without Claude: the theme's centre pieces near the room's middle, then its wall pieces on the
 * free spots nearest the walls, more of them in a bigger room (one per 6 square squares, at least the theme's list).
 * Only spots that `objectProblem` accepts are used, on half squares; deterministic per seed. The floor is the theme's
 * (kept only when the scope allows it); never inner walls.
 */
export function keywordFurnishing(theme: string, room: readonly Pt[], obstacles: Obstacles, scope: FurnishScope, seed: number): Furnishing<never> {
  const t = pickTheme(theme);
  const rand = random(seed);
  const b = roomBounds(room);
  const [cx, cy] = roomCentre(room);
  const spots: { x: number; y: number; edge: number }[] = [];
  for (let y = Math.ceil(b.y0 * 2) / 2; y <= b.y1; y += 0.5) {
    for (let x = Math.ceil(b.x0 * 2) / 2; x <= b.x1; x += 0.5) {
      if (insidePolygon(room, x, y)) spots.push({ x, y, edge: polylineDistance(room, x, y, true) });
    }
  }
  const objects: FurnishObject<never>[] = [];
  const taken = (x: number, y: number, r: number) => objects.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + r);
  const place = (kind: FurnishKind, order: readonly { x: number; y: number }[]) => {
    const r = FURNISH_KINDS[kind];
    const spot = order.find((s) => !taken(s.x, s.y, r) && objectProblem({ x: s.x, y: s.y, r }, room, obstacles) === null);
    if (spot) objects.push({ kind, x: spot.x, y: spot.y, r, rot: kind === "table" || kind === "log" ? Math.round(rand() * 4) * (Math.PI / 4) : 0 });
  };
  const byCentre = [...spots].sort((p, q) => Math.hypot(p.x - cx, p.y - cy) - Math.hypot(q.x - cx, q.y - cy));
  for (const kind of t.centre) place(kind, byCentre);
  const count = Math.max(t.edge.length, Math.min(MAX_FURNISH_OBJECTS - objects.length, Math.round(polygonArea(room) / 6)));
  for (let i = 0; i < count; i++) {
    const kind = t.edge[i % t.edge.length]!;
    // Nearest the walls first, with a little jitter so the same room does not always line up the same way.
    const jitter = spots.map((s) => ({ ...s, key: s.edge + rand() * 0.75 })).sort((p, q) => p.key - q.key);
    place(kind, jitter);
  }
  return { objects, floor: allowsFloor(scope) ? t.floor : null, walls: [] };
}
