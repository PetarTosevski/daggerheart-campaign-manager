import { appError } from "../../src/lib/errors/app-error";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { wallsOnMap } from "./combatMapWalls";
import {
  CELL_TILE_ROWS,
  CELL_UNPAINTED,
  MAX_MAP_H,
  deleteMapChildren,
  objectsOnMap,
  tokensOnMap,
} from "./combatMaps";
import { MAX_CHARACTERS_PER_CAMPAIGN } from "./characterSheet";
import { CELL_LAYERS } from "./validators/combatMaps";
import { resizeTiles, type Resize } from "../../src/components/combat-map/editor/area-model";
import { clampSpotCentre, MAX_SPOTS_PER_MAP } from "../../src/lib/domain/audio/index";
import { SAMPLES_PER_SQUARE, decodeExplored, encodeExplored, exploredLength } from "../../src/lib/domain/combat-map/index";

/**
 * Drafts of combat maps (plan map-editor, tracer ME5; docs/tasks/TASK-ME5.md). Players keep the published map until
 * the GM clicks Publish:
 *
 * - A draft is a `combatMaps` row with `draftOf` = its published map, same campaign, never live. The GM's first edit
 *   creates it (`ensureDraft`) by copying the layout fields, the objects and walls (each copy remembers its original
 *   in `copyOf`) and the painted cells except fog. Tokens, fog marks and explored areas are live play: never copied,
 *   never published.
 * - Every edit mutation (combatMapEdit, combatMapWalls, combatMapStyle) writes to the draft: it takes the published
 *   map's id or the draft's, and a published object's or wall's id reaches its copy through `copyOf`.
 * - `publishDraft` copies the draft over its map in one mutation and deletes the draft; `discardDraft` deletes it;
 *   deleting a map deletes its draft (combatMaps.remove). A campaign purge deletes drafts like any map (same campaign).
 * - Drafts are reached only through this module: `loadCombatMap` refuses a draft's id, map lists and the map cap read
 *   `by_campaign_draft` with `draftOf: undefined`, and player reads follow the live map (a draft is never live).
 */

/** Explored rows per map: one per character. */
const MAX_EXPLORED_ROWS = MAX_CHARACTERS_PER_CAMPAIGN;
/** Painted-cell tiles a map can hold: every layer, every tile of the tallest map. */
const MAX_CELL_TILES = CELL_LAYERS.length * Math.ceil(MAX_MAP_H / CELL_TILE_ROWS);
/**
 * Child rows a draft delete removes in its own transaction. A draft holds at most 300 objects, 24 tiles and 400 wall
 * runs, so this covers the largest; the caller schedules the map child-row continuation when it returns this much.
 */
export const DRAFT_DELETE_BUDGET = 1000;

/** The map fields a draft holds and Publish copies over its map (the image, source, prompt and seed stay the map's). */
const PUBLISHED_FIELDS = ["w", "h", "base", "plankV", "areas", "style", "setting", "settingPicked", "texturePalette"] as const;

/** The object without its undefined fields (an insert or replace stores only what is set). */
function defined<T extends Record<string, unknown>>(fields: T): T {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
}

// ---------------------------------------------------------------- finding

/** The published map's draft, or null. */
export async function draftOfMap(ctx: QueryCtx, map: Doc<"combatMaps">): Promise<Doc<"combatMaps"> | null> {
  return ctx.db
    .query("combatMaps")
    .withIndex("by_campaign_draft", (q) => q.eq("campaignId", map.campaignId).eq("draftOf", map._id))
    .first();
}

/**
 * A map id the GM names (a published map's or its draft's): the published map and its draft (null without one).
 * COMBAT_MAP_NOT_FOUND for a bad id, another campaign's map, or a draft whose map is gone.
 */
export async function loadMapAndDraft(
  ctx: QueryCtx,
  campaignId: Id<"campaigns">,
  mapId: string,
): Promise<{ map: Doc<"combatMaps">; draft: Doc<"combatMaps"> | null }> {
  const found = await findMapAndDraft(ctx, campaignId, mapId);
  if (found === null) throw appError("COMBAT_MAP_NOT_FOUND");
  return found;
}

/** As `loadMapAndDraft`, but null where that refuses (for queries, which answer a deleted map with null). */
export async function findMapAndDraft(
  ctx: QueryCtx,
  campaignId: Id<"campaigns">,
  mapId: string,
): Promise<{ map: Doc<"combatMaps">; draft: Doc<"combatMaps"> | null } | null> {
  const id = ctx.db.normalizeId("combatMaps", mapId);
  const row = id === null ? null : await ctx.db.get("combatMaps", id);
  if (row === null || row.campaignId !== campaignId) return null;
  if (row.draftOf === undefined) return { map: row, draft: await draftOfMap(ctx, row) };
  const map = await ctx.db.get("combatMaps", row.draftOf);
  if (map === null || map.campaignId !== campaignId || map.draftOf !== undefined) return null;
  return { map, draft: row };
}

/**
 * What a GM read shows: the draft when `draft` is asked for and one exists, else the published map. Null where
 * `findMapAndDraft` is.
 */
export async function readTarget(
  ctx: QueryCtx,
  campaignId: Id<"campaigns">,
  mapId: string,
  draft: boolean,
): Promise<{ map: Doc<"combatMaps">; shown: Doc<"combatMaps"> } | null> {
  const found = await findMapAndDraft(ctx, campaignId, mapId);
  if (found === null) return null;
  return { map: found.map, shown: draft && found.draft !== null ? found.draft : found.map };
}

// ---------------------------------------------------------------- creating

/** The published map's draft, created (a copy of its layout, objects, walls and non-fog cells) when it has none. */
export async function ensureDraft(ctx: MutationCtx, map: Doc<"combatMaps">): Promise<Doc<"combatMaps">> {
  const existing = await draftOfMap(ctx, map);
  if (existing !== null) return existing;
  // Underwater and its breath countdown are the scene's (live play), not the layout's.
  const { _id, _creationTime, underwater, breathCountdownId, ...fields } = map;
  void _creationTime;
  void underwater;
  void breathCountdownId;
  const draftId = await ctx.db.insert("combatMaps", { ...fields, live: false, draftOf: _id, updatedAt: Date.now() });
  for (const object of await objectsOnMap(ctx, _id)) {
    const { _id: copyOf, _creationTime: time, mapId, copyOf: stale, ...rest } = object;
    void time;
    void mapId;
    void stale;
    await ctx.db.insert("combatMapObjects", { ...rest, mapId: draftId, copyOf });
  }
  for (const wall of await wallsOnMap(ctx, _id)) {
    const { _id: copyOf, _creationTime: time, mapId, copyOf: stale, ...rest } = wall;
    void time;
    void mapId;
    void stale;
    await ctx.db.insert("combatMapWalls", { ...rest, mapId: draftId, copyOf });
  }
  for (const row of await cellsOf(ctx, _id)) {
    if (row.layer !== "fog") await ctx.db.insert("combatMapCells", { mapId: draftId, layer: row.layer, tile: row.tile, cells: row.cells });
  }
  const draft = await ctx.db.get("combatMaps", draftId);
  if (draft === null) throw new Error("The draft just inserted is missing.");
  return draft;
}

/** The draft an edit naming `mapId` (the published map's id or its draft's) writes to, created on the first edit. */
export async function editDraft(ctx: MutationCtx, campaignId: Id<"campaigns">, mapId: string): Promise<Doc<"combatMaps">> {
  const { map, draft } = await loadMapAndDraft(ctx, campaignId, mapId);
  return draft ?? ensureDraft(ctx, map);
}

/**
 * The draft object an edit naming `objectId` writes to, with its draft: a draft object as is; a published object's
 * copy in its map's draft (the draft is created on the first edit). COMBAT_OBJECT_NOT_FOUND for a bad id, another
 * campaign's object, or a published object the draft no longer holds (removed in the draft).
 */
export async function editObject(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
  objectId: string,
): Promise<{ object: Doc<"combatMapObjects">; map: Doc<"combatMaps"> }> {
  const id = ctx.db.normalizeId("combatMapObjects", objectId);
  const object = id === null ? null : await ctx.db.get("combatMapObjects", id);
  const owner = object === null ? null : await ctx.db.get("combatMaps", object.mapId);
  if (object === null || owner === null || owner.campaignId !== campaignId) throw appError("COMBAT_OBJECT_NOT_FOUND");
  if (owner.draftOf !== undefined) return { object, map: owner };
  const draft = await ensureDraft(ctx, owner);
  const copy = (await objectsOnMap(ctx, draft._id)).find((row) => row.copyOf === object._id);
  if (copy === undefined) throw appError("COMBAT_OBJECT_NOT_FOUND");
  return { object: copy, map: draft };
}

/** As `editObject`, for a wall run (COMBAT_WALL_NOT_FOUND). */
export async function editWall(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
  wallId: string,
): Promise<{ wall: Doc<"combatMapWalls">; map: Doc<"combatMaps"> }> {
  const id = ctx.db.normalizeId("combatMapWalls", wallId);
  const wall = id === null ? null : await ctx.db.get("combatMapWalls", id);
  const owner = wall === null ? null : await ctx.db.get("combatMaps", wall.mapId);
  if (wall === null || owner === null || owner.campaignId !== campaignId) throw appError("COMBAT_WALL_NOT_FOUND");
  if (owner.draftOf !== undefined) return { wall, map: owner };
  const draft = await ensureDraft(ctx, owner);
  const copy = (await wallsOnMap(ctx, draft._id)).find((row) => row.copyOf === wall._id);
  if (copy === undefined) throw appError("COMBAT_WALL_NOT_FOUND");
  return { wall: copy, map: draft };
}

// ---------------------------------------------------------------- live play on both copies

/**
 * The other copy of a wall run (map editor MF1): for a published run its copy in the map's draft, for a draft run the
 * published run it was copied from; null when there is none (no draft, a run drawn in the draft, or removed there).
 * Live play (a door opened, a secret door revealed) changes both, so the editor and players agree and Publish keeps it.
 */
export async function wallTwin(ctx: QueryCtx, wall: Doc<"combatMapWalls">, map: Doc<"combatMaps">): Promise<Doc<"combatMapWalls"> | null> {
  if (map.draftOf !== undefined) return wall.copyOf === undefined ? null : ctx.db.get("combatMapWalls", wall.copyOf);
  const draft = await draftOfMap(ctx, map);
  if (draft === null) return null;
  return (await wallsOnMap(ctx, draft._id)).find((row) => row.copyOf === wall._id) ?? null;
}

/** As `wallTwin`, for a map object (a door object opened or closed, MF1). */
export async function objectTwin(ctx: QueryCtx, object: Doc<"combatMapObjects">, map: Doc<"combatMaps">): Promise<Doc<"combatMapObjects"> | null> {
  if (map.draftOf !== undefined) return object.copyOf === undefined ? null : ctx.db.get("combatMapObjects", object.copyOf);
  const draft = await draftOfMap(ctx, map);
  if (draft === null) return null;
  return (await objectsOnMap(ctx, draft._id)).find((row) => row.copyOf === object._id) ?? null;
}

// ---------------------------------------------------------------- publishing

/** A map's painted-cell tiles, every layer (at most MAX_CELL_TILES). */
function cellsOf(ctx: QueryCtx, mapId: Id<"combatMaps">): Promise<Doc<"combatMapCells">[]> {
  return ctx.db
    .query("combatMapCells")
    .withIndex("by_map_layer_tile", (q) => q.eq("mapId", mapId))
    .take(MAX_CELL_TILES);
}

/**
 * A fog tile of a map `fromW` squares wide recut for a map `w` x `h`: each row cut or padded on the right, rows past
 * `h` cleared. Null when the tile starts below the map or ends up unpainted.
 */
export function recutTile(cells: string, tile: number, fromW: number, w: number, h: number): string | null {
  const first = tile * CELL_TILE_ROWS;
  if (first >= h) return null;
  let out = "";
  for (let r = 0; r < CELL_TILE_ROWS; r++) {
    const row = first + r < h ? cells.slice(r * fromW, (r + 1) * fromW) : "";
    out += row.slice(0, w).padEnd(w, CELL_UNPAINTED);
  }
  return [...out].every((c) => c === CELL_UNPAINTED) ? null : out;
}

/** The sides (`Resize`) that turn a `from` map into a `to` map with its content moved by `shift`. */
function shiftSides(from: { w: number; h: number }, to: { w: number; h: number }, shift: { x: number; y: number }): Resize {
  return { left: shift.x, top: shift.y, right: to.w - from.w - shift.x, bottom: to.h - from.h - shift.y };
}

/**
 * An explored bitmap (C1's codec) of a map `fromW` x `fromH` for a map `w` x `h` whose content moved by `shift` whole
 * squares (MF3): every sample moved, samples outside dropped. Null when nothing explored is left, or when the row was
 * written for another size (unreadable square by square, as `storedExplored` reads it).
 */
export function shiftExplored(bits: string, fromW: number, fromH: number, w: number, h: number, shift: { x: number; y: number }): string | null {
  const fromLength = exploredLength(fromW, fromH);
  if (bits.length !== Math.ceil(fromLength / 6)) return null;
  const from = decodeExplored(bits, fromLength);
  const S = SAMPLES_PER_SQUARE;
  const fsw = fromW * S;
  const fsh = fromH * S;
  const sw = w * S;
  const sh = h * S;
  const out = new Uint8Array(exploredLength(w, h));
  let any = false;
  for (let sy = 0; sy < fsh; sy++) {
    const ny = sy + shift.y * S;
    if (ny < 0 || ny >= sh) continue;
    for (let sx = 0; sx < fsw; sx++) {
      const nx = sx + shift.x * S;
      if (from[sy * fsw + sx] !== 1 || nx < 0 || nx >= sw) continue;
      out[ny * sw + nx] = 1;
      any = true;
    }
  }
  return any ? encodeExplored(out) : null;
}

/** Adds a resize's move of the content (`left`, `top`) to the draft's summed shift (MF3); zero is stored as absent. */
export async function addDraftShift(ctx: MutationCtx, draft: Doc<"combatMaps">, dx: number, dy: number): Promise<void> {
  if (dx === 0 && dy === 0) return;
  const x = (draft.draftShift?.x ?? 0) + dx;
  const y = (draft.draftShift?.y ?? 0) + dy;
  await ctx.db.patch("combatMaps", draft._id, { draftShift: x === 0 && y === 0 ? undefined : { x, y } });
}

/**
 * Copies the draft over its map in this one mutation, then deletes the draft:
 * - the map's layout fields (PUBLISHED_FIELDS; a field the draft lacks is removed from the map);
 * - objects and walls: a copy (`copyOf`) rewrites its original in place, so the published ids players and the play
 *   view hold stay valid; a row drawn in the draft moves onto the map with its id (the id `addObject` / `add`
 *   returned stays valid); an original whose copy was removed is deleted. The ids of the copies themselves end with
 *   the draft (the editor's undo history ends at Publish). A door's `open` and a secret door's `revealed` are live
 *   play: the original's are kept (the GM reveals and players open doors while the draft is open);
 * - painted cells: every layer but fog is replaced by the draft's. Fog marks stay (moved and recut, below);
 * - tokens, fog marks and explored areas move by the draft's summed resize shift (`draftShift`, MF3: a resize anchored
 *   anywhere but the top-left moves the content); then tokens are kept inside a smaller map, and fog and explored
 *   areas are recut for a new size (explored bitmaps are per size; one left empty, or stored for another size, goes).
 * Returns `deleteDraftRows`'s answer: true when the caller must schedule the rest of the draft's child rows.
 */
export async function publishDraft(ctx: MutationCtx, map: Doc<"combatMaps">, draft: Doc<"combatMaps">): Promise<boolean> {
  const patch: Record<string, unknown> = {};
  for (const field of PUBLISHED_FIELDS) patch[field] = draft[field];
  await ctx.db.patch("combatMaps", map._id, { ...(patch as Partial<Doc<"combatMaps">>), updatedAt: Math.max(Date.now(), map.updatedAt + 1) });

  // Objects: a copy rewrites its original in place; a new draft object moves onto the map; an original without a copy
  // (removed in the draft) goes.
  const liveObjects = new Map((await objectsOnMap(ctx, map._id)).map((row) => [row._id, row]));
  const keptObjects = new Set<Id<"combatMapObjects">>();
  for (const row of await objectsOnMap(ctx, draft._id)) {
    const original = row.copyOf === undefined || keptObjects.has(row.copyOf) ? undefined : liveObjects.get(row.copyOf);
    if (original === undefined) {
      await ctx.db.patch("combatMapObjects", row._id, { mapId: map._id, copyOf: undefined });
      continue;
    }
    keptObjects.add(original._id);
    const { _id, _creationTime, copyOf, ...fields } = row;
    void _creationTime;
    void copyOf;
    const open = row.kind === "door" && original.kind === "door" ? original.open : undefined;
    await ctx.db.replace("combatMapObjects", original._id, defined({ ...fields, mapId: map._id, open }));
    await ctx.db.delete("combatMapObjects", _id);
  }
  for (const id of liveObjects.keys()) if (!keptObjects.has(id)) await ctx.db.delete("combatMapObjects", id);

  // Walls, the same way.
  const liveWalls = new Map((await wallsOnMap(ctx, map._id)).map((row) => [row._id, row]));
  const keptWalls = new Set<Id<"combatMapWalls">>();
  const isDoor = (kind: Doc<"combatMapWalls">["kind"]) => kind === "door" || kind === "secret";
  for (const row of await wallsOnMap(ctx, draft._id)) {
    const original = row.copyOf === undefined || keptWalls.has(row.copyOf) ? undefined : liveWalls.get(row.copyOf);
    if (original === undefined) {
      await ctx.db.patch("combatMapWalls", row._id, { mapId: map._id, copyOf: undefined });
      continue;
    }
    keptWalls.add(original._id);
    const { _id, _creationTime, copyOf, ...fields } = row;
    void _creationTime;
    void copyOf;
    const open = isDoor(row.kind) && isDoor(original.kind) ? original.open : undefined;
    const revealed = row.kind === "secret" && original.kind === "secret" ? original.revealed : undefined;
    await ctx.db.replace("combatMapWalls", original._id, defined({ ...fields, mapId: map._id, open, revealed }));
    await ctx.db.delete("combatMapWalls", _id);
  }
  for (const id of liveWalls.keys()) if (!keptWalls.has(id)) await ctx.db.delete("combatMapWalls", id);

  // Painted cells: the draft's layers replace the map's; fog stays (recut on a new size).
  // A tile both hold is rewritten in place (only when it differs), so an unchanged tile is not written at all.
  const resized = draft.w !== map.w || draft.h !== map.h;
  const shift = draft.draftShift ?? { x: 0, y: 0 };
  const shifted = shift.x !== 0 || shift.y !== 0;
  const liveTiles = new Map<string, Doc<"combatMapCells">>();
  const fog: Doc<"combatMapCells">[] = [];
  for (const row of await cellsOf(ctx, map._id)) {
    if (row.layer !== "fog") {
      liveTiles.set(`${row.layer}:${row.tile}`, row);
    } else if (shifted) {
      fog.push(row);
    } else if (resized) {
      const cells = recutTile(row.cells, row.tile, map.w, draft.w, draft.h);
      if (cells === null) await ctx.db.delete("combatMapCells", row._id);
      else if (cells !== row.cells) await ctx.db.patch("combatMapCells", row._id, { cells });
    }
  }
  if (fog.length > 0) {
    // Fog marks move with the content (MF3): the layer is rebuilt for the new size, shifted by the draft's resizes.
    for (const row of fog) await ctx.db.delete("combatMapCells", row._id);
    for (const t of resizeTiles(fog, map.w, map.h, shiftSides(map, draft, shift))) {
      await ctx.db.insert("combatMapCells", { mapId: map._id, layer: "fog", tile: t.tile, cells: t.cells });
    }
  }
  for (const row of await cellsOf(ctx, draft._id)) {
    if (row.layer === "fog") continue;
    const key = `${row.layer}:${row.tile}`;
    const live = liveTiles.get(key);
    if (live === undefined) {
      await ctx.db.patch("combatMapCells", row._id, { mapId: map._id });
      continue;
    }
    liveTiles.delete(key);
    if (live.cells !== row.cells) await ctx.db.patch("combatMapCells", live._id, { cells: row.cells });
    await ctx.db.delete("combatMapCells", row._id);
  }
  for (const row of liveTiles.values()) await ctx.db.delete("combatMapCells", row._id);

  if (resized || shifted) {
    // Tokens move with the content (MF3), then a smaller map's edge keeps them on it (a token keeps its size).
    for (const token of await tokensOnMap(ctx, map._id)) {
      const x = Math.max(0, Math.min(draft.w - token.size, token.x + shift.x));
      const y = Math.max(0, Math.min(draft.h - token.size, token.y + shift.y));
      if (x !== token.x || y !== token.y) await ctx.db.patch("combatTokens", token._id, { x, y });
    }
    // Placed sounds (plan audio-player-v2 AV4) move with the content too, and stay on a smaller map.
    const spots = await ctx.db
      .query("audioSpots")
      .withIndex("by_map", (q) => q.eq("mapId", map._id))
      .take(MAX_SPOTS_PER_MAP);
    for (const spot of spots) {
      const at = clampSpotCentre({ x: spot.x + shift.x, y: spot.y + shift.y }, draft);
      if (at.x !== spot.x || at.y !== spot.y) await ctx.db.patch("audioSpots", spot._id, at);
    }
    // Explored bitmaps are per map size: each is moved and recut for the new size (MF3); an emptied one goes.
    const explored = await ctx.db
      .query("combatExplored")
      .withIndex("by_map_character", (q) => q.eq("mapId", map._id))
      .take(MAX_EXPLORED_ROWS);
    for (const row of explored) {
      const bits = shiftExplored(row.bits, map.w, map.h, draft.w, draft.h, shift);
      if (bits === null) await ctx.db.delete("combatExplored", row._id);
      else if (bits !== row.bits) await ctx.db.patch("combatExplored", row._id, { bits });
    }
  }

  return deleteDraftRows(ctx, draft);
}

/**
 * Deletes a draft row and up to DRAFT_DELETE_BUDGET of its child rows; returns true when some may be left (the caller
 * schedules `combatMaps.deleteChildren` for `draft._id`).
 */
export async function deleteDraftRows(ctx: MutationCtx, draft: Doc<"combatMaps">): Promise<boolean> {
  await ctx.db.delete("combatMaps", draft._id);
  return (await deleteMapChildren(ctx, draft._id, DRAFT_DELETE_BUDGET)) >= DRAFT_DELETE_BUDGET;
}
