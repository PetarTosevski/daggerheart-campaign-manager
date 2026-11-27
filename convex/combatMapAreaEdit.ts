import { v } from "convex/values";

import {
  AREA_COORD_LIMIT,
  applyAreaCall,
  areaCoordsOk,
  isNoResize,
  MIN_VERTICES,
  planResize,
  resizeTiles,
  resizedSize,
  type AreaCall,
} from "../src/components/combat-map/editor/area-model";
import { builtinTextureTerrain } from "../src/components/combat-map/editor/edit-model";
import { withAreaIds } from "../src/lib/combat-map/fallback-layout";
import { appError } from "../src/lib/errors/app-error";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { addDraftShift, editDraft } from "./lib/combatMapDraft";
import { wallsOnMap } from "./lib/combatMapWalls";
import { CELL_TILE_ROWS, MAX_AREA_POINTS, MAX_MAP_H, assertAreaCount, assertMapSize, objectsOnMap } from "./lib/combatMaps";
import { gmMutation } from "./lib/functions";
import { CELL_LAYERS, combatAreaValidator, combatTerrainValidator, spriteRefValidator, type CombatArea, type SpriteRef } from "./lib/validators/combatMaps";

/**
 * Editing a generated map's terrain areas and resizing a map by hand (plan map-editor ME10; docs/tasks/TASK-ME10.md).
 * MF3 adds `insertVertex`, `removeVertex` (a polygon's or path's points) and `setWidth` (a path's or border's width);
 * `insert` also takes the editor's new areas (New area: a rectangle, ellipse or polygon).
 * Every function is GM-only (gm wrappers: a player gets FORBIDDEN, an outsider NOT_FOUND) and writes the map's draft,
 * created by the first edit (ME5, `editDraft`); players keep the published map until the GM publishes.
 *
 * Each call is one intent on one area id (ME3's stable ids, which the draft keeps): move by a delta, move one handle,
 * set the terrain, set the texture, remove, or insert (re-create an area: the editor's undo of a remove or a crop).
 * `resize` adds or removes rows and columns on each side and shifts objects, wall runs, painted cells and areas with
 * the map; what a crop leaves outside is removed. The rules are `src/components/combat-map/editor/area-model.ts`,
 * shared with the editor's optimistic updates and undo history.
 *
 * An area without an id (a map the ME3 migration has not reached) gets one on the first area edit (`withAreaIds`).
 */

/** Painted-cell tiles a draft can hold: every layer, every tile of the tallest map. */
const MAX_CELL_TILES = CELL_LAYERS.length * Math.ceil(MAX_MAP_H / CELL_TILE_ROWS);
/** How far one resize may move a side (rows or columns): the largest map. */
const MAX_SIDE_CHANGE = 64;

const areaArgs = { mapId: v.string(), areaId: v.string() };

/** The draft (created on the first edit) and its areas, each with an id. */
async function draftAreas(ctx: MutationCtx, campaignId: Id<"campaigns">, mapId: string) {
  const map = await editDraft(ctx, campaignId, mapId);
  return { map, areas: withAreaIds(map.areas) };
}

/** Applies one area intent to the draft's areas; COMBAT_AREA_NOT_FOUND when the area is not there. */
async function applyToDraft(ctx: MutationCtx, campaignId: Id<"campaigns">, mapId: string, call: Exclude<AreaCall, { fn: "resize" }>): Promise<string> {
  const { map, areas } = await draftAreas(ctx, campaignId, mapId);
  const out = applyAreaCall(areas, call, (list) => withAreaIds([...list, {} as CombatArea]).at(-1)!.id);
  if (out === null) {
    if (call.fn !== "insert" && areas.some((a) => a.id === call.areaId)) throw appError("INVALID", "That area can't be changed that way.");
    throw appError("COMBAT_AREA_NOT_FOUND");
  }
  await ctx.db.patch("combatMaps", map._id, { areas: out.areas });
  return out.areaId;
}

/** Refuses (INVALID) a coordinate that is not a finite number within the editor's reach. */
function assertCoords(...values: number[]): void {
  if (!values.every((n) => Number.isFinite(n) && Math.abs(n) <= AREA_COORD_LIMIT)) throw appError("INVALID", "An area stays near the map.");
}

/** The terrain class of a texture ref (SPRITE_UNKNOWN / SPRITE_NOT_FOUND; INVALID when the sprite is an object). */
async function assertTexture(ctx: MutationCtx, campaignId: Id<"campaigns">, ref: SpriteRef): Promise<void> {
  if ("builtin" in ref) {
    if (builtinTextureTerrain(ref.builtin) === null) throw appError("SPRITE_UNKNOWN");
    return;
  }
  const row = await ctx.db.get("spritePackSprites", ref.uploaded);
  if (row === null || row.campaignId !== campaignId) throw appError("SPRITE_NOT_FOUND");
  if (row.category !== "texture" || row.terrain === undefined) throw appError("INVALID", "That sprite is an object, not a terrain texture.");
}

// ---------------------------------------------------------------- one area

/** GM: moves one area by (dx, dy) squares (a border follows the map's edge: INVALID). */
export const move = gmMutation({
  args: { ...areaArgs, dx: v.number(), dy: v.number() },
  returns: v.null(),
  handler: async (ctx, { mapId, areaId, dx, dy }) => {
    assertCoords(dx, dy);
    await applyToDraft(ctx, ctx.campaign._id, mapId, { fn: "move", areaId, dx, dy });
    return null;
  },
});

/**
 * GM: moves one handle of an area: a rectangle's corner (0 top-left .. 3 bottom-left; the opposite corner stays), an
 * ellipse's right (0) or bottom (1) handle, a polygon's or path's point. INVALID for a handle the area does not have.
 */
export const moveVertex = gmMutation({
  args: { ...areaArgs, index: v.number(), x: v.number(), y: v.number() },
  returns: v.null(),
  handler: async (ctx, { mapId, areaId, index, x, y }) => {
    assertCoords(x, y);
    await applyToDraft(ctx, ctx.campaign._id, mapId, { fn: "vertex", areaId, index, x, y });
    return null;
  },
});

/** GM: one area's terrain (what Classic paints and what movement and vision read under it). */
export const setTerrain = gmMutation({
  args: { ...areaArgs, terrain: combatTerrainValidator },
  returns: v.null(),
  handler: async (ctx, { mapId, areaId, terrain }) => {
    await applyToDraft(ctx, ctx.campaign._id, mapId, { fn: "terrain", areaId, terrain });
    return null;
  },
});

/**
 * GM: one area's texture (Sprites and Classic maps draw it, RB19 / answer E6; INVALID on an uploaded-image map), or null
 * to draw its terrain's default. A built-in key must be a catalog texture (SPRITE_UNKNOWN), an uploaded one this
 * campaign's texture (SPRITE_NOT_FOUND / INVALID). The terrain stays as it is: the editor sends a second intent when the texture's class differs.
 */
export const setTexture = gmMutation({
  args: { ...areaArgs, texture: v.union(spriteRefValidator, v.null()) },
  returns: v.null(),
  handler: async (ctx, { mapId, areaId, texture }) => {
    if (texture !== null) {
      const map = await editDraft(ctx, ctx.campaign._id, mapId);
      if (map.source === "image" || map.image !== undefined) throw appError("INVALID", "An uploaded image map has no textures.");
      await assertTexture(ctx, ctx.campaign._id, texture);
    }
    await applyToDraft(ctx, ctx.campaign._id, mapId, { fn: "texture", areaId, texture });
    return null;
  },
});

/**
 * GM: adds a point at `index` of a polygon or path (map editor MF3, "Add point"; the points from `index` on move up
 * one). INVALID for another shape, an index outside 0..points, or an area at MAX_AREA_POINTS.
 */
export const insertVertex = gmMutation({
  args: { ...areaArgs, index: v.number(), x: v.number(), y: v.number() },
  returns: v.null(),
  handler: async (ctx, { mapId, areaId, index, x, y }) => {
    assertCoords(x, y);
    await applyToDraft(ctx, ctx.campaign._id, mapId, { fn: "insertVertex", areaId, index, x, y });
    return null;
  },
});

/** GM: removes point `index` of a polygon (3 stay) or path (2 stay) (MF3, "Remove point"); INVALID otherwise. */
export const removeVertex = gmMutation({
  args: { ...areaArgs, index: v.number() },
  returns: v.null(),
  handler: async (ctx, { mapId, areaId, index }) => {
    await applyToDraft(ctx, ctx.campaign._id, mapId, { fn: "removeVertex", areaId, index });
    return null;
  },
});

/**
 * GM: a path's or border's width in squares (MF3, the width handle), MIN_AREA_WIDTH..MAX_AREA_WIDTH; null drops it (the
 * painters' default, the undo of a width first set here). INVALID for another shape or a width out of bounds.
 */
export const setWidth = gmMutation({
  args: { ...areaArgs, width: v.union(v.number(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { mapId, areaId, width }) => {
    await applyToDraft(ctx, ctx.campaign._id, mapId, { fn: "width", areaId, width });
    return null;
  },
});

/** GM: removes one area. */
export const remove = gmMutation({
  args: areaArgs,
  returns: v.null(),
  handler: async (ctx, { mapId, areaId }) => {
    await applyToDraft(ctx, ctx.campaign._id, mapId, { fn: "remove", areaId });
    return null;
  },
});

/**
 * GM: puts an area back at `index` in the paint order (the editor's undo of a remove or a crop). It keeps its id
 * unless another area holds it, when it gets a fresh one; returns the id. COMBAT_AREA_LIMIT past MAX_COMBAT_AREAS;
 * INVALID for a coordinate out of reach or more than MAX_AREA_POINTS points; a texture is checked as `setTexture`.
 */
export const insert = gmMutation({
  args: { mapId: v.string(), area: combatAreaValidator, index: v.number() },
  returns: v.object({ areaId: v.string() }),
  handler: async (ctx, { mapId, area, index }) => {
    if (!Number.isFinite(index) || !areaCoordsOk(area, MAX_AREA_POINTS)) throw appError("INVALID", "That area isn't valid.");
    // MF3: a drawn area too (New area): a polygon keeps 3 points, a path 2, as the generator's `clean` does.
    if ((area.shape === "poly" || area.shape === "path") && (area.points ?? []).length < MIN_VERTICES[area.shape]) {
      throw appError("INVALID", "That area needs more points.");
    }
    const { map, areas } = await draftAreas(ctx, ctx.campaign._id, mapId);
    assertAreaCount(areas.length + 1);
    if (area.texture !== undefined) {
      if (map.source === "image" || map.image !== undefined) throw appError("INVALID", "An uploaded image map has no textures.");
      await assertTexture(ctx, ctx.campaign._id, area.texture);
    }
    const id = typeof area.id === "string" && area.id !== "" ? area.id : "";
    const areaId = await applyToDraft(ctx, ctx.campaign._id, mapId, { fn: "insert", area: { ...area, id }, index });
    return { areaId };
  },
});

// ---------------------------------------------------------------- the map's size

/** The draft's painted tiles of every layer but fog (fog marks are live play and never in a draft, ME5). */
async function paintedTiles(ctx: MutationCtx, mapId: Id<"combatMaps">): Promise<Doc<"combatMapCells">[]> {
  const rows = await ctx.db
    .query("combatMapCells")
    .withIndex("by_map_layer_tile", (q) => q.eq("mapId", mapId))
    .take(MAX_CELL_TILES);
  return rows.filter((row) => row.layer !== "fog");
}

/**
 * GM: resizes the map by whole rows and columns on each side (`left`, `top`, `right`, `bottom`: positive adds,
 * negative crops). Everything moves with the old map: objects, wall runs, painted cells and areas are shifted by
 * (left, top). A crop removes what it leaves outside: objects whose centre falls outside, runs with a point outside,
 * areas with no part inside, painted squares outside. COMBAT_MAP_SIZE outside the size bounds; INVALID on an uploaded
 * image (its grid is the picture's) or for a side that is not a whole number. Returns how many rows it removed.
 * Tokens, fog and explored areas are live play, outside the draft: the draft sums how far its resizes moved the
 * content (`draftShift`, MF3; an undo, the opposite resize, takes it back off) and Publish moves them by it, then keeps
 * tokens inside a smaller map and recuts fog and explored areas (ME5, convex/lib/combatMapDraft.ts `publishDraft`).
 */
export const resize = gmMutation({
  args: { mapId: v.string(), left: v.number(), top: v.number(), right: v.number(), bottom: v.number() },
  returns: v.object({
    objects: v.number(),
    walls: v.number(),
    areas: v.number(),
    /** MF3: each removed draft copy and the published row it stood for, so the editor's undo re-creates it as that copy. */
    originals: v.optional(v.array(v.object({ id: v.string(), original: v.string() }))),
  }),
  handler: async (ctx, { mapId, left, top, right, bottom }) => {
    const sides = { left, top, right, bottom };
    if (!Object.values(sides).every((n) => Number.isInteger(n) && Math.abs(n) <= MAX_SIDE_CHANGE)) {
      throw appError("INVALID", "A map grows or shrinks by whole squares.");
    }
    const { map, areas } = await draftAreas(ctx, ctx.campaign._id, mapId);
    if (map.source === "image" || map.image !== undefined) throw appError("INVALID", "An uploaded image keeps its own size.");
    const size = resizedSize(map.w, map.h, sides);
    assertMapSize(size.w, size.h);
    if (isNoResize(sides)) return { objects: 0, walls: 0, areas: 0 };

    const objects = await objectsOnMap(ctx, map._id);
    const walls = await wallsOnMap(ctx, map._id);
    const plan = planResize(map.w, map.h, sides, { objects, walls, areas });

    await ctx.db.patch("combatMaps", map._id, { w: size.w, h: size.h, areas: plan.areas.kept });
    // Tokens, fog and explored areas are live play: Publish moves them by the summed shift (MF3).
    await addDraftShift(ctx, map, left, top);
    for (const row of plan.objects.removed) await ctx.db.delete("combatMapObjects", row._id);
    for (const { row, x, y, points } of plan.objects.kept) {
      await ctx.db.patch("combatMapObjects", row._id, { x, y, ...(points === undefined ? {} : { points }) });
    }
    for (const row of plan.walls.removed) await ctx.db.delete("combatMapWalls", row._id);
    for (const { row, points } of plan.walls.kept) await ctx.db.patch("combatMapWalls", row._id, { points });

    // Painted cells: each layer is recut for the new size (at most 8 tiles a layer, so a delete and insert).
    const tiles = await paintedTiles(ctx, map._id);
    for (const layer of ["terrain", "block", "texture"] as const) {
      const own = tiles.filter((row) => row.layer === layer);
      if (own.length === 0) continue;
      for (const row of own) await ctx.db.delete("combatMapCells", row._id);
      for (const t of resizeTiles(own, map.w, map.h, sides)) await ctx.db.insert("combatMapCells", { mapId: map._id, layer, tile: t.tile, cells: t.cells });
    }
    const originals = [...plan.objects.removed, ...plan.walls.removed].flatMap((row) => (row.copyOf === undefined ? [] : [{ id: row._id, original: row.copyOf }]));
    return {
      objects: plan.objects.removed.length,
      walls: plan.walls.removed.length,
      areas: plan.areas.removed.length,
      ...(originals.length === 0 ? {} : { originals }),
    };
  },
});
