// Universal VTT map files (.dd2vtt, .df2vtt, .uvtt; written by Dungeondraft and other map makers): JSON with the map
// image (base64), `resolution` (the map's size in squares and pixels per square), `line_of_sight` polylines, `portals`
// (doors) and `lights`. This module reads one into what the combat map stores: a size in squares, the grid's square
// size in image pixels, wall runs (plan .omc/plans/uvtt-import.yaml, tracer UV1; docs/tasks/TASK-UV1-UVTT-IMPORT.md) and
// lights, which become wall torches (plan answers-0101, UL1 and UL2; docs/tasks/TASK-UL1-UVTT-LIGHTS.md).
// Pure: no DOM, no Convex. The format gives every position and size in squares (arkenforge.com/universal-vtt-files).
import { MAP_H_MAX, MAP_W_MAX, MAX_OBJECTS, MAX_POINTS } from "./spec-constants";

/** Most wall runs one map holds (`MAX_WALL_RUNS`, convex/lib/combatMapWalls.ts). */
export const UVTT_MAX_RUNS = 400;
/** Most lights read: each becomes a map object, and a map holds this many (`MAX_COMBAT_OBJECTS`, convex/lib/combatMaps.ts). */
export const UVTT_MAX_LIGHTS = MAX_OBJECTS;
/** Largest file text read (a base64 image of about 45 MB): a bigger file is refused before parsing. */
export const UVTT_MAX_TEXT = 64 * 1024 * 1024;

export type UvttRun = { kind: "wall" | "door"; points: [number, number][]; open?: true };

/**
 * A light's place on the map. `range` is the file's, in squares: how far the torch's dim light reaches, clear light being
 * half of it (UL2, `mapLightReach`, ./light.ts). Null when the file gives none above 0: the torch has the standard reach.
 */
export type UvttLight = { x: number; y: number; range: number | null };

export type UvttMap = {
  /** The map's size in squares, as the file says (rounded up to whole squares). */
  w: number;
  h: number;
  /** One square's size in image pixels (whole). */
  pixelsPerGrid: number;
  /** The image as base64, and its type from the first bytes. */
  image: string;
  imageType: "image/png" | "image/jpeg" | "image/webp";
  /** Doors first, then walls from the longest, at most UVTT_MAX_RUNS. */
  runs: UvttRun[];
  walls: number;
  doors: number;
  /** Wall runs left out because the map holds at most UVTT_MAX_RUNS. */
  skipped: number;
  /** The file's lights in its order, at most UVTT_MAX_LIGHTS. */
  lights: UvttLight[];
  /** Lights left out because there are more than UVTT_MAX_LIGHTS. */
  lightsOverCap: number;
  /** Lights without a usable position. */
  lightsUnread: number;
};

export type UvttResult = { ok: true; map: UvttMap } | { ok: false; message: string };

const refuse = (message: string): UvttResult => ({ ok: false, message });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const round3 = (n: number) => Math.round(n * 1000) / 1000;

function point(v: unknown): [number, number] | null {
  if (!isRecord(v)) return null;
  const x = num(v.x);
  const y = num(v.y);
  return x === null || y === null ? null : [x, y];
}

function imageType(base64: string): UvttMap["imageType"] | null {
  if (base64.startsWith("iVBOR")) return "image/png";
  if (base64.startsWith("/9j/")) return "image/jpeg";
  if (base64.startsWith("UklGR")) return "image/webp";
  return null;
}

const length = (points: readonly [number, number][]) => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]), 0);

/** A file's point on the map: moved by the file's origin, clamped onto the map, rounded to 1/1000 square. */
const onMap = ([x, y]: readonly [number, number], origin: readonly [number, number], w: number, h: number): [number, number] => [
  round3(Math.min(w, Math.max(0, x - origin[0]))),
  round3(Math.min(h, Math.max(0, y - origin[1]))),
];

/**
 * A polyline in squares on the map: moved by the file's origin, clamped onto the map, without repeated points. Runs
 * longer than MAX_POINTS are cut into runs that share their end point. A polyline with no length gives nothing.
 */
function cleanRuns(raw: readonly [number, number][], origin: [number, number], w: number, h: number): [number, number][][] {
  const points: [number, number][] = [];
  for (const rawPoint of raw) {
    const p = onMap(rawPoint, origin, w, h);
    const last = points[points.length - 1];
    if (last === undefined || last[0] !== p[0] || last[1] !== p[1]) points.push(p);
  }
  if (points.length < 2) return [];
  const out: [number, number][][] = [];
  for (let start = 0; start < points.length - 1; start += MAX_POINTS - 1) out.push(points.slice(start, start + MAX_POINTS));
  return out;
}

/** Reads a Universal VTT file's text. A refusal carries a message for the GM. */
export function parseUvtt(text: string): UvttResult {
  if (text.length > UVTT_MAX_TEXT) return refuse("That map file is too large to read.");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return refuse("That is not a Universal VTT map file (.dd2vtt, .df2vtt or .uvtt).");
  }
  if (!isRecord(data) || !isRecord(data.resolution)) return refuse("That is not a Universal VTT map file (.dd2vtt, .df2vtt or .uvtt).");
  const size = point(data.resolution.map_size);
  const ppg = num(data.resolution.pixels_per_grid);
  if (size === null || ppg === null || size[0] <= 0 || size[1] <= 0 || ppg < 1) return refuse("The map file has no usable size or grid.");
  const origin = point(data.resolution.map_origin) ?? [0, 0];
  const w = Math.ceil(round3(size[0]));
  const h = Math.ceil(round3(size[1]));
  if (w > MAP_W_MAX || h > MAP_H_MAX) return refuse(`That map is ${w} × ${h} squares. Maps here are at most ${MAP_W_MAX} × ${MAP_H_MAX} squares.`);
  const image = typeof data.image === "string" ? data.image.replace(/^data:[^,]*,/, "") : "";
  const type = imageType(image);
  if (type === null) return refuse("The map file has no PNG, JPEG or WebP image in it.");

  const polylines = [data.line_of_sight, data.objects_line_of_sight].flatMap((list) => (Array.isArray(list) ? list : []));
  const walls: [number, number][][] = [];
  for (const line of polylines) {
    if (!Array.isArray(line)) continue;
    const raw = line.map(point).filter((p): p is [number, number] => p !== null);
    walls.push(...cleanRuns(raw, origin, w, h));
  }
  const doors: UvttRun[] = [];
  for (const portal of Array.isArray(data.portals) ? data.portals : []) {
    if (!isRecord(portal) || !Array.isArray(portal.bounds)) continue;
    const raw = portal.bounds.map(point).filter((p): p is [number, number] => p !== null);
    for (const points of cleanRuns(raw, origin, w, h)) doors.push({ kind: "door", points, ...(portal.closed === false ? { open: true as const } : {}) });
  }
  const keptDoors = doors.slice(0, UVTT_MAX_RUNS);
  const room = UVTT_MAX_RUNS - keptDoors.length;
  const byLength = walls.map((points) => ({ points, len: length(points) })).sort((a, b) => b.len - a.len);
  const keptWalls = byLength.slice(0, room).map(({ points }): UvttRun => ({ kind: "wall", points }));
  const fileLights: unknown[] = Array.isArray(data.lights) ? data.lights : [];
  const lights = fileLights.flatMap((light): UvttLight[] => {
    const position = isRecord(light) ? point(light.position) : null;
    if (!isRecord(light) || position === null) return [];
    const [x, y] = onMap(position, origin, w, h);
    const range = num(light.range);
    return [{ x, y, range: range !== null && range > 0 ? range : null }];
  });
  return {
    ok: true,
    map: {
      w,
      h,
      pixelsPerGrid: Math.max(1, Math.round(ppg)),
      image,
      imageType: type,
      runs: [...keptDoors, ...keptWalls],
      walls: keptWalls.length,
      doors: keptDoors.length,
      skipped: walls.length - keptWalls.length + (doors.length - keptDoors.length),
      lights: lights.slice(0, UVTT_MAX_LIGHTS),
      lightsOverCap: Math.max(0, lights.length - UVTT_MAX_LIGHTS),
      lightsUnread: fileLights.length - lights.length,
    },
  };
}
