/**
 * The map layout's terrains, object kinds, shapes and limits, without zod. Split out of `./spec` (which re-exports
 * them, dcm-uh6r) so the map renderer and the Convex vision code load without the layout schemas.
 */

/** Terrains the painter knows (the board's TER table, in its order). */
export const TERRAINS = [
  "grass",
  "dirt",
  "path",
  "sand",
  "water",
  "deep",
  "swamp",
  "stone",
  "cave",
  "wall",
  "wood",
  "snow",
  "lava",
  "void",
] as const;
export type Terrain = (typeof TERRAINS)[number];
const TERRAIN_SET: ReadonlySet<string> = new Set(TERRAINS);

export function isTerrain(value: unknown): value is Terrain {
  return typeof value === "string" && TERRAIN_SET.has(value);
}

/** Terrains that block sight (the board's WALLISH). */
export const SIGHT_BLOCKING_TERRAINS: ReadonlySet<Terrain> = new Set<Terrain>(["wall", "void"]);

/** Object kinds (the board's CMAP.KINDS, incl. walltorch and hull; map-movement M2 adds `door`). */
export const OBJECT_KINDS = [
  "tree",
  "bush",
  "deadtree",
  "rock",
  "boulder",
  "tent",
  "campfire",
  "log",
  "crate",
  "barrel",
  "chest",
  "table",
  "pillar",
  "statue",
  "rubble",
  "mast",
  "mushroom",
  "torch",
  "walltorch",
  "crystal",
  "bones",
  "hull",
  "door",
] as const;
export type ObjectKind = (typeof OBJECT_KINDS)[number];

export const AREA_SHAPES = ["rect", "ellipse", "poly", "path", "border"] as const;
export type AreaShape = (typeof AREA_SHAPES)[number];

/** Tree and bush colour variants named in the board's layout prompt. */
export const OBJECT_VARIANTS = ["green", "dark", "olive", "autumn", "pine", "pink"] as const;
export type ObjectVariant = (typeof OBJECT_VARIANTS)[number];

/**
 * Grid bounds in squares: 12..64 wide, 10..64 tall (user 2026-11-13, map editor ME2; was 44 x 32). The one source of
 * these numbers: the server's MIN_MAP_W / MAX_MAP_W / MIN_MAP_H / MAX_MAP_H (convex/lib/combatMaps.ts) are these, so
 * the generator's spec (`clean`, `layoutSchema`), the image grid (`imageMapSize`) and `assertMapSize` agree.
 */
export const MAP_W_MIN = 12;
export const MAP_W_MAX = 64;
export const MAP_H_MIN = 10;
export const MAP_H_MAX = 64;
/**
 * Terrain areas per layout and points per area, path or hull: 150 and 64 (plan map-editor header, raised in MF3 from
 * 60 and 40: drawn areas join the generated ones). The server's MAX_COMBAT_AREAS / MAX_AREA_POINTS are these.
 */
export const MAX_AREAS = 150;
export const MAX_OBJECTS = 300;
export const MAX_POINTS = 64;
export const MAX_TITLE = 80;
export const OBJECT_R_MIN = 0.3;
export const OBJECT_R_MAX = 4;
/** Coordinates may sit a little outside the map (paths start at -1). */
export const COORD_MARGIN = 4;
