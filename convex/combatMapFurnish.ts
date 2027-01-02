import { v, type Infer } from "convex/values";

import { builtinPlacement, isEmptyTile, paintTile, squaresByTile, strokeLayers, type StrokeLayer } from "../src/components/combat-map/editor/edit-model";
import { rasterize, WALLISH, type PaintedTerrain } from "../src/lib/combat-map/raster";
import {
  allowsFloor,
  cleanFurnishing,
  cleanRoom,
  DEFAULT_FURNISH_SCOPE,
  FLOOR_TERRAINS,
  furnishPrompt,
  INNER_WALL_KINDS,
  keywordFurnishing,
  MAX_FURNISH_OBJECTS,
  MAX_FURNISH_WALL_POINTS,
  MAX_FURNISH_WALLS,
  MAX_THEME,
  placeFurnishing,
  roomSquares,
  type FurnishScope,
  type Furnishing,
  type Obstacles,
  type Pt,
} from "../src/lib/combat-map/furnish";
import type { Terrain } from "../src/lib/domain/combat-map/spec";
import { appError } from "../src/lib/errors/app-error";
import { isSettingId, pickSetting } from "../src/lib/sprite-packs/index";
import { buildPalette } from "../src/lib/sprite-packs/sprite-layout";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { assertAiOn } from "./lib/ai";
import { refuseArchived } from "./lib/archived";
import { apiKey, ClaudeFailure, messagesCreate } from "./lib/claude";
import { editDraft, loadMapAndDraft } from "./lib/combatMapDraft";
import { assertCanAddWalls, wallsOnMap } from "./lib/combatMapWalls";
import { assertCanAddObjects, CELL_TILE_ROWS, CELL_UNPAINTED, MAX_MAP_H, objectsOnMap, terrainOfCode } from "./lib/combatMaps";
import { gmMutation, gmQuery, userAction } from "./lib/functions";
import { campaignAccess } from "./lib/permissions";
import { combatObjectKindValidator, combatTerrainValidator, pointValidator, sightModeValidator, spriteRefValidator, type SpriteRef } from "./lib/validators/combatMaps";
import { MAX_PACK_SPRITES, MAX_SPRITE_PACKS, spriteCategoryValidator } from "./lib/validators/spritePacks";

/**
 * AI room furnishing (plan map-editor ME11; docs/tasks/TASK-ME11.md). The GM picks a room in the editor (a dragged
 * rectangle, a closed wall run or a terrain area: a polygon either way) and types a theme; `furnish` asks Claude once
 * (convex/lib/claude.ts `messagesCreate`, as the generator does) for objects from the map's sprite palette (Sprites) or
 * Classic kinds, cleans and places the reply (src/lib/combat-map/furnish.ts: objects outside the room, on a wall or in
 * front of a door are dropped, never stored) and writes everything to the map's draft in one internal mutation, so
 * the editor records it as one undo step. Without ANTHROPIC_API_KEY, or when the call fails or nothing in the reply
 * fits the room, the keyword furnisher places themed objects instead and the result says why.
 *
 * The campaign setting "AI furnishing" (`campaigns.combatFurnish`, unset = objects only) decides what may be added:
 * objects; objects and a floor; or the whole room (objects, floor, inner walls and doors). The server reads it, never
 * the client: with objects only, a floor or walls in Claude's reply are ignored. Furnish shares the generator's rate
 * limit (`combatMapGenerate`, 10 per user per hour). GM only.
 */

/** Room for 40 objects, a floor and 16 wall runs of JSON. */
const MAX_TOKENS = 6_000;
/** Painted-cell tiles of one layer on the tallest map. */
const MAX_LAYER_TILES = Math.ceil(MAX_MAP_H / CELL_TILE_ROWS);

const scopeValidator = v.union(v.literal("objects"), v.literal("floor"), v.literal("room"));
const scopeOf = (campaign: Pick<Doc<"campaigns">, "combatFurnish">): FurnishScope => campaign.combatFurnish ?? DEFAULT_FURNISH_SCOPE;

// ---------------------------------------------------------------- the setting

/** GM: the campaign's AI furnishing setting (objects, floor, room). */
export const settings = gmQuery({
  args: {},
  returns: v.object({ scope: scopeValidator }),
  handler: async (ctx) => ({ scope: scopeOf(ctx.campaign) }),
});

/** GM: sets the campaign's AI furnishing setting ("objects" is the default and is stored as absent). */
export const setScope = gmMutation({
  args: { scope: scopeValidator },
  returns: v.null(),
  handler: async (ctx, { scope }) => {
    if (scopeOf(ctx.campaign) === scope) return null;
    await ctx.db.patch("campaigns", ctx.campaign._id, { combatFurnish: scope === DEFAULT_FURNISH_SCOPE ? undefined : scope });
    return null;
  },
});

// ---------------------------------------------------------------- validators

const planObjectValidator = v.object({
  kind: combatObjectKindValidator,
  x: v.number(),
  y: v.number(),
  r: v.number(),
  rot: v.number(),
  variant: v.optional(v.string()),
  sprite: v.optional(spriteRefValidator),
});
const innerWallKindValidator = v.union(...INNER_WALL_KINDS.map((k) => v.literal(k)));
const planWallValidator = v.object({ kind: innerWallKindValidator, points: v.array(pointValidator) });
const planValidator = v.object({
  objects: v.array(planObjectValidator),
  floor: v.union(combatTerrainValidator, v.null()),
  walls: v.array(planWallValidator),
});
type Plan = Infer<typeof planValidator>;

/** What `save` wrote: each object with its new id and every field (the editor's redo re-creates it), the runs, the floor. */
const savedValidator = v.object({
  objects: v.array(v.object({ objectId: v.id("combatMapObjects"), object: planObjectValidator })),
  walls: v.array(v.object({ wallId: v.id("combatMapWalls"), kind: innerWallKindValidator, points: v.array(pointValidator) })),
  floor: v.union(v.object({ terrain: combatTerrainValidator, squares: v.array(v.number()) }), v.null()),
  /** Parts of the furnishing left out (outside the room, on a wall, in front of a door, an unknown sprite). */
  dropped: v.number(),
});

/**
 * What `furnish` reports: what was written, who furnished it (`claude` or the `keywords` furnisher), why Claude did not
 * (`unavailable`: no API key; `failed`: the call failed or nothing in the reply fit, with a short reason) and the scope
 * the campaign setting allowed.
 */
const furnishResultValidator = v.object({
  ...savedValidator.fields,
  furnishedBy: v.union(v.literal("claude"), v.literal("keywords")),
  claude: v.union(v.literal("ok"), v.literal("unavailable"), v.literal("failed")),
  reason: v.optional(v.string()),
  scope: scopeValidator,
});
export type FurnishResult = Infer<typeof furnishResultValidator>;

const paletteSpriteValidator = v.object({
  _id: v.id("spritePackSprites"),
  name: v.string(),
  category: spriteCategoryValidator,
  w: v.number(),
  h: v.number(),
  sight: sightModeValidator,
  classicKind: combatObjectKindValidator,
  classicVariant: v.optional(v.string()),
  terrain: v.optional(combatTerrainValidator),
});

// ---------------------------------------------------------------- server side

/** The GM check (the generator's): NOT_FOUND without access, FORBIDDEN for players, CAMPAIGN_ARCHIVED when archived. */
async function assertGm(ctx: QueryCtx, userId: Id<"users">, campaignId: Id<"campaigns">): Promise<Doc<"campaigns">> {
  const user = await ctx.db.get("users", userId);
  const access = user === null ? null : await campaignAccess(ctx, user, campaignId, "owner");
  if (access === null) throw appError("NOT_FOUND");
  if (access.permission !== "owner") throw appError("FORBIDDEN");
  refuseArchived(access.campaign);
  return access.campaign;
}

/** A map's painted terrain (the terrain layer) as the rasterizer reads it. */
async function paintedTerrain(ctx: QueryCtx, map: Doc<"combatMaps">): Promise<PaintedTerrain> {
  const tiles = await ctx.db
    .query("combatMapCells")
    .withIndex("by_map_layer_tile", (q) => q.eq("mapId", map._id).eq("layer", "terrain"))
    .take(MAX_LAYER_TILES);
  const out: Record<string, string> = {};
  for (const { tile, cells } of tiles) {
    if (cells.length !== CELL_TILE_ROWS * map.w) continue;
    for (let i = 0; i < cells.length; i++) {
      const terrain = cells[i] === CELL_UNPAINTED ? null : terrainOfCode(cells[i]!);
      if (terrain !== null) out[`${i % map.w},${tile * CELL_TILE_ROWS + Math.floor(i / map.w)}`] = terrain;
    }
  }
  return out;
}

/** The squares (`y * w + x`) that are solid (wall or void): base, areas, then painted terrain. */
async function solidSquares(ctx: QueryCtx, map: Doc<"combatMaps">): Promise<number[]> {
  const grid = rasterize({ w: map.w, h: map.h, base: map.base, areas: map.areas }, 1, await paintedTerrain(ctx, map));
  const out: number[] = [];
  grid.forEach((row, y) => row.forEach((t, x) => WALLISH.has(t) && out.push(y * map.w + x)));
  return out;
}

/** What a furnishing must stay clear of on a map: its runs, its door objects and (without a new floor) its solid squares. */
async function obstaclesOf(ctx: QueryCtx, map: Doc<"combatMaps">): Promise<{ walls: Obstacles["walls"]; doorObjects: { x: number; y: number }[]; solid: number[] }> {
  const walls = (await wallsOnMap(ctx, map._id)).map((row) => ({ kind: row.kind, points: row.points }));
  const doorObjects = (await objectsOnMap(ctx, map._id)).filter((o) => o.kind === "door").map((o) => ({ x: o.x, y: o.y }));
  return { walls, doorObjects, solid: await solidSquares(ctx, map) };
}

/** The obstacles with the solid squares as a lookup; a floor painted over the room makes its squares walkable. */
function withSolid(o: { walls: Obstacles["walls"]; doorObjects: readonly { x: number; y: number }[]; solid: readonly number[] }, w: number, floor: boolean): Obstacles {
  const solid = new Set(o.solid);
  return { walls: o.walls, doorObjects: o.doorObjects, blocked: floor ? undefined : (x, y) => solid.has(Math.floor(y) * w + Math.floor(x)) };
}

/** The furnishing's view of the map: the draft when one exists (the editor shows it), else the published map. */
async function shownMap(ctx: QueryCtx, campaignId: Id<"campaigns">, mapId: string): Promise<{ map: Doc<"combatMaps">; shown: Doc<"combatMaps"> }> {
  const { map, draft } = await loadMapAndDraft(ctx, campaignId, mapId);
  if (map.source === "image") throw appError("INVALID", "Furnishing places drawn objects, so it needs a painted map, not an uploaded image.");
  return { map, shown: draft ?? map };
}

/** The uploaded sprites of the map's setting (its pack, or the packs adding to its built-in setting), for the palette. */
async function settingSprites(ctx: QueryCtx, campaignId: Id<"campaigns">, folder: string | null, pack: Id<"spritePacks"> | null) {
  let packIds: Id<"spritePacks">[] = pack === null ? [] : [pack];
  if (pack === null && folder !== null) {
    const packs = await ctx.db
      .query("spritePacks")
      .withIndex("by_campaign_updated", (q) => q.eq("campaignId", campaignId))
      .take(MAX_SPRITE_PACKS);
    packIds = packs.filter((p) => p.extends === folder).map((p) => p._id);
  }
  const rows = [];
  for (const packId of packIds) {
    const sprites = await ctx.db
      .query("spritePackSprites")
      .withIndex("by_pack_order", (q) => q.eq("packId", packId))
      .take(MAX_PACK_SPRITES);
    for (const s of sprites) {
      if (s.campaignId !== campaignId || s.category !== "object") continue;
      rows.push({
        _id: s._id,
        name: s.name,
        category: s.category,
        w: s.w,
        h: s.h,
        sight: s.sight,
        classicKind: s.classicKind,
        ...(s.classicVariant === undefined ? {} : { classicVariant: s.classicVariant }),
        ...(s.terrain === undefined ? {} : { terrain: s.terrain }),
      });
    }
  }
  return rows;
}

/**
 * For `furnish`: the GM check, the campaign's setting, and the map as the editor shows it (size, style, walls, door
 * objects, solid squares) with a Sprites map's palette source (its setting's built-in folder and uploaded sprites).
 */
export const context = internalQuery({
  args: { userId: v.id("users"), campaignId: v.id("campaigns"), mapId: v.string() },
  returns: v.object({
    scope: scopeValidator,
    w: v.number(),
    h: v.number(),
    sprites: v.boolean(),
    folder: v.union(v.string(), v.null()),
    uploaded: v.array(paletteSpriteValidator),
    walls: v.array(v.object({ kind: v.string(), points: v.array(pointValidator) })),
    doorObjects: v.array(v.object({ x: v.number(), y: v.number() })),
    solid: v.array(v.number()),
  }),
  handler: async (ctx, { userId, campaignId, mapId }) => {
    const campaign = await assertGm(ctx, userId, campaignId);
    assertAiOn(campaign); // off for the keyword furnisher too (plan ai-switch)
    const { shown } = await shownMap(ctx, campaignId, mapId);
    const sprites = (shown.style ?? "classic") === "sprites";
    const setting = shown.setting ?? { builtin: pickSetting(shown.prompt ?? "", shown.name) };
    let folder: string | null = null;
    let pack: Id<"spritePacks"> | null = null;
    if ("builtin" in setting) folder = isSettingId(setting.builtin) ? setting.builtin : null;
    else {
      const row = await ctx.db.get("spritePacks", setting.pack);
      if (row !== null && row.campaignId === campaignId) {
        pack = row._id;
        folder = row.extends !== undefined && isSettingId(row.extends) ? row.extends : null;
      }
    }
    const obstacles = await obstaclesOf(ctx, shown);
    return {
      scope: scopeOf(campaign),
      w: shown.w,
      h: shown.h,
      sprites,
      folder,
      uploaded: sprites ? await settingSprites(ctx, campaignId, folder, pack) : [],
      walls: obstacles.walls.map((r) => ({ kind: r.kind, points: r.points.map((p) => [...p]) })),
      doorObjects: obstacles.doorObjects,
      solid: obstacles.solid,
    };
  },
});

/** Writes a floor terrain into the terrain layer (and clears textures under it), tile by tile, as `paintCells` does. */
async function paintFloor(ctx: MutationCtx, map: Doc<"combatMaps">, squares: readonly number[], terrain: Terrain): Promise<void> {
  const byTile = squaresByTile(squares, map.w);
  for (const { layer, code } of strokeLayers(terrain)) {
    for (const [tile, positions] of byTile) {
      const row = await ctx.db
        .query("combatMapCells")
        .withIndex("by_map_layer_tile", (q) => q.eq("mapId", map._id).eq("layer", layer as StrokeLayer).eq("tile", tile))
        .first();
      if (row === null && code === CELL_UNPAINTED) continue;
      const cells = paintTile(row?.cells ?? null, map.w, positions, code);
      if (row !== null && cells === row.cells) continue;
      if (isEmptyTile(cells)) {
        if (row !== null) await ctx.db.delete("combatMapCells", row._id);
      } else if (row === null) {
        await ctx.db.insert("combatMapCells", { mapId: map._id, layer: layer as StrokeLayer, tile, cells });
      } else {
        await ctx.db.patch("combatMapCells", row._id, { cells });
      }
    }
  }
}

/** Whether a sprite may be placed: a catalog object, or an object sprite this campaign uploaded. */
async function spriteOk(ctx: QueryCtx, campaignId: Id<"campaigns">, ref: SpriteRef): Promise<boolean> {
  if ("builtin" in ref) return builtinPlacement(ref.builtin) !== null;
  const row = await ctx.db.get("spritePackSprites", ref.uploaded);
  return row !== null && row.campaignId === campaignId && row.category === "object";
}

/**
 * For `furnish`: writes a furnishing into the map's draft (created on the first edit) in this one mutation. Re-checks
 * the GM and reads the campaign's setting again, then places the plan against the draft as it is now (the room
 * clamped to its size, its runs, door objects and solid squares): what does not fit is dropped, never stored. A floor
 * and walls are written only when the setting allows them. COMBAT_OBJECT_LIMIT / COMBAT_WALL_LIMIT past the map's caps.
 */
export const save = internalMutation({
  args: { userId: v.id("users"), campaignId: v.id("campaigns"), mapId: v.string(), room: v.array(pointValidator), plan: planValidator },
  returns: savedValidator,
  handler: async (ctx, { userId, campaignId, mapId, room: rawRoom, plan }) => {
    const campaign = await assertGm(ctx, userId, campaignId);
    await shownMap(ctx, campaignId, mapId);
    const scope = scopeOf(campaign);
    const draft = await editDraft(ctx, campaignId, mapId);
    const room = cleanRoom(rawRoom, draft.w, draft.h);
    if (room === null) throw appError("INVALID", "Pick a room of at least one square inside the map.");

    let dropped = 0;
    const objects: Furnishing<string>["objects"] = [];
    for (const o of plan.objects.slice(0, MAX_FURNISH_OBJECTS * 2)) {
      const ok = [o.x, o.y, o.r, o.rot].every(Number.isFinite) && o.r > 0 && (o.sprite === undefined || (await spriteOk(ctx, campaignId, o.sprite)));
      if (ok) objects.push(o as Furnishing<string>["objects"][number]);
      else dropped++;
    }
    const floor = plan.floor !== null && (FLOOR_TERRAINS as readonly string[]).includes(plan.floor) ? (plan.floor as Furnishing["floor"]) : null;
    const walls = plan.walls
      .filter((w) => w.points.length >= 2 && w.points.length <= MAX_FURNISH_WALL_POINTS && w.points.every((p) => p.length === 2 && p.every(Number.isFinite)))
      .slice(0, MAX_FURNISH_WALLS)
      .map((w) => ({ kind: w.kind, points: w.points.map((p): Pt => [p[0]!, p[1]!]) }));
    dropped += plan.walls.length - walls.length;

    const painted = allowsFloor(scope) && floor !== null;
    const placed = placeFurnishing({ objects, floor, walls }, room, withSolid(await obstaclesOf(ctx, draft), draft.w, painted), scope);
    dropped += placed.dropped;

    if (placed.walls.length > 0) await assertCanAddWalls(ctx, draft._id, placed.walls.length);
    if (placed.objects.length > 0) await assertCanAddObjects(ctx, draft._id, placed.objects.length);

    let floorOut: { terrain: Terrain; squares: number[] } | null = null;
    if (placed.floor !== null) {
      const squares = roomSquares(room, draft.w, draft.h);
      if (squares.length > 0) {
        await paintFloor(ctx, draft, squares, placed.floor);
        floorOut = { terrain: placed.floor, squares };
      }
    }
    const wallsOut = [];
    for (const wall of placed.walls) {
      const wallId = await ctx.db.insert("combatMapWalls", { mapId: draft._id, kind: wall.kind, points: wall.points });
      wallsOut.push({ wallId, kind: wall.kind, points: wall.points });
    }
    const objectsOut = [];
    for (const o of placed.objects) {
      const object = {
        kind: o.kind,
        x: o.x,
        y: o.y,
        r: o.r,
        rot: o.rot,
        ...(o.variant === undefined ? {} : { variant: o.variant }),
        ...(o.sprite === undefined ? {} : { sprite: o.sprite as SpriteRef }),
      };
      const objectId = await ctx.db.insert("combatMapObjects", { ...object, mapId: draft._id });
      objectsOut.push({ objectId, object });
    }
    return { objects: objectsOut, walls: wallsOut, floor: floorOut, dropped };
  },
});

// ---------------------------------------------------------------- public

/** The first `{` to the last `}` of Claude's text, parsed; null when it is not JSON (the generator's rule). */
function parseReply(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Thrown inside `furnish` when Claude answered but nothing usable came back ("no JSON", "nothing fits the room"). */
class UnusableReply extends Error {}

/** A trimmed theme of 1..MAX_THEME characters, else INVALID. */
function themeOf(theme: string): string {
  const trimmed = theme.trim();
  if (trimmed.length === 0) throw appError("INVALID", "Type a theme first, such as tavern or crypt.");
  if (trimmed.length > MAX_THEME) throw appError("INVALID", `Keep the theme under ${MAX_THEME} characters.`);
  return trimmed;
}

/**
 * GM: furnishes a room of `mapId` (a polygon in squares) for `theme`. Claude places objects when ANTHROPIC_API_KEY is
 * set (one Messages API call, no retry); otherwise, or when the call fails or nothing in its reply fits the room, the
 * keyword furnisher does. Everything lands in the map's draft in one mutation; the result lists what was written so
 * the editor records one undo step. Rate limit `combatMapGenerate`, shared with the generator (10 per user per hour).
 */
export const furnish = userAction({
  rateLimit: "combatMapGenerate",
  args: { campaignId: v.id("campaigns"), mapId: v.string(), room: v.array(pointValidator), theme: v.string() },
  returns: furnishResultValidator,
  handler: async (ctx, { campaignId, mapId, room: rawRoom, theme: rawTheme }): Promise<FurnishResult> => {
    const map = await ctx.runQuery(internal.combatMapFurnish.context, { userId: ctx.user._id, campaignId, mapId });
    const theme = themeOf(rawTheme);
    const room = cleanRoom(rawRoom, map.w, map.h);
    if (room === null) throw appError("INVALID", "Pick a room of at least one square inside the map.");
    const palette = map.sprites ? buildPalette(map.folder, map.uploaded) : null;
    const seed = 1 + Math.floor(Math.random() * 9999);

    let plan: Plan | null = null;
    let claude: FurnishResult["claude"] = apiKey() === undefined ? "unavailable" : "ok";
    let reason: string | undefined;
    if (claude === "ok") {
      try {
        const prompt = furnishPrompt({ theme, room, scope: map.scope, walls: map.walls, palette });
        const reply = await messagesCreate({ max_tokens: MAX_TOKENS, messages: [{ role: "user", content: prompt }] }, { label: "Combat map furnish" });
        const cleaned = cleanFurnishing(parseReply(reply.text), map.scope, palette, map.w, map.h);
        if (cleaned === null) throw new UnusableReply("no JSON");
        const fit = placeFurnishing(cleaned, room, withSolid(map, map.w, cleaned.floor !== null), map.scope);
        if (fit.objects.length === 0 && fit.walls.length === 0) throw new UnusableReply("nothing fits the room");
        plan = cleaned;
      } catch (error) {
        if (error instanceof ClaudeFailure) reason = error.reason;
        else if (error instanceof UnusableReply) reason = error.message;
        else throw error;
        claude = "failed";
      }
    }
    const furnishedBy = plan === null ? "keywords" : "claude";
    if (plan === null) plan = keywordFurnishing(theme, room, withSolid(map, map.w, allowsFloor(map.scope)), map.scope, seed);
    const saved = await ctx.runMutation(internal.combatMapFurnish.save, { userId: ctx.user._id, campaignId, mapId, room, plan });
    return { ...saved, furnishedBy, claude, ...(reason === undefined ? {} : { reason }), scope: map.scope };
  },
});
