import { v } from "convex/values";

import { PLACEABLE_OBJECTS } from "../src/components/combat-map/editor/edit-core";
import { cleanDimReach } from "../src/lib/domain/combat-map/light";
import { appError } from "../src/lib/errors/app-error";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  assertCanAddWalls,
  gmWall,
  loadWall,
  openingParts,
  playerWall,
  wallKindValidator,
  wallPoint,
  wallPoints,
  wallsOnMap,
  wallSideValidator,
  wallStyleValidator,
  wallViewValidator,
} from "./lib/combatMapWalls";
import { editDraft, editWall, loadMapAndDraft, wallTwin } from "./lib/combatMapDraft";
import { liveCombatMap, MAX_COMBAT_OBJECTS, objectsOnMap } from "./lib/combatMaps";
import { campaignQuery, gmMutation } from "./lib/functions";
import { atLeast, type Permission } from "./lib/permissions";
import { pointValidator } from "./lib/validators/combatMaps";

/**
 * Drawn walls (plan map-editor, tracer ME4; geometry ME1, docs/tasks/TASK-ME1.md): freeform wall runs of six kinds
 * (wall, door, window, secret door, low wall, one-way), one `combatMapWalls` row per run, at most MAX_WALL_RUNS per map
 * and MAX_WALL_POINTS points per run.
 *
 * - `list` (every member): a map's runs. The GM any map's (default: the live one), with every field; a player only the
 *   live map's, with every unrevealed secret door sent as a plain wall (`playerWall`).
 * - `add`, `update`, `moveVertex`, `split`, `remove` (GM): one intent each, so the editor's undo can invert it.
 * - `insertOpening` (GM, MF1): puts a door or window into a run in one atomic intent; `setPoints` (GM, MF1) rewrites a
 *   run's points, so undoing a split or an opening puts the run back with its id (and its `copyOf` in a draft).
 * - `setRevealed` (GM): reveals a secret door (a door from then on, closed) or hides it again.
 * Draft, then publish (ME5, convex/lib/combatMapDraft.ts): `add`, `update`, `moveVertex`, `split`, `insertOpening`,
 * `setPoints` and `remove` write to
 * the map's draft, created by the first edit (a published run's id reaches its copy there). `setRevealed` is live play.
 * Doors in walls open and close through `combatVision.toggleDoor` (the GM, or a player from Melee, D7/D8); like
 * `setRevealed` it switches a published run and its draft copy together (MF1).
 * Movement (convex/lib/combatMovement.ts), vision and attack sight (convex/lib/combatVision.ts `loadScene`) read the
 * runs; a map delete and a campaign purge delete them (`deleteMapChildren`).
 */

type CampaignCtx = QueryCtx & { campaign: Doc<"campaigns">; permission: Permission };

const pointArgsValidator = v.object({ x: v.number(), y: v.number() });
/** A map file's light: its place and its range in squares (absent: the file gives none). */
const lightArgsValidator = v.object({ x: v.number(), y: v.number(), range: v.optional(v.number()) });

/**
 * The map a read is about and the row whose runs it shows: the GM any of the campaign's maps (default: the live one),
 * its draft when `draft` is asked for and one exists (ME5); a player only the live map, never a draft.
 */
async function targetMap(
  ctx: CampaignCtx,
  mapId: string | undefined,
  draft: boolean,
): Promise<{ map: Doc<"combatMaps">; shown: Doc<"combatMaps"> } | null> {
  if (atLeast(ctx.permission, "owner")) {
    const id = mapId ?? (await liveCombatMap(ctx, ctx.campaign._id))?._id;
    if (id === undefined) return null;
    const found = await loadMapAndDraft(ctx, ctx.campaign._id, id);
    return { map: found.map, shown: draft && found.draft !== null ? found.draft : found.map };
  }
  const live = await liveCombatMap(ctx, ctx.campaign._id);
  if (mapId !== undefined && (live === null || live._id !== mapId)) throw appError("COMBAT_MAP_NOT_FOUND");
  return live === null ? null : { map: live, shown: live };
}

/**
 * A map's wall runs, oldest first (null without a map). The GM gets them as stored; a player gets an unrevealed
 * secret door as `kind: "wall"` without `open` or `revealed`, so the shape never tells it apart from a wall.
 * `draft` (GM, ME5): the runs of the map's draft when it has one (the editor); `mapId` stays the published map's.
 * Players always get the published runs.
 */
export const list = campaignQuery({
  need: "view",
  args: { mapId: v.optional(v.string()), draft: v.optional(v.boolean()) },
  returns: v.union(v.null(), v.object({ mapId: v.id("combatMaps"), walls: v.array(wallViewValidator) })),
  handler: async (ctx, { mapId, draft }) => {
    const target = await targetMap(ctx, mapId, draft === true);
    if (target === null) return null;
    const shape = atLeast(ctx.permission, "owner") ? gmWall : playerWall;
    return { mapId: target.map._id, walls: (await wallsOnMap(ctx, target.shown._id)).map(shape) };
  },
});

/**
 * GM: draws a wall run. `points` are clamped onto the map; 2 to MAX_WALL_POINTS of them (INVALID otherwise).
 * `side` matters for one-way walls only, `open` for doors and secret doors, `revealed` for secret doors (so the
 * editor's undo of a delete restores the run in one call). COMBAT_WALL_LIMIT past MAX_WALL_RUNS.
 * `original` (optional, map editor MF3, as `combatMapEdit.restoreObject`): the published run a deleted draft copy stood
 * for (what `remove` returned); when it is still on the published map and no other draft run copies it, the new run
 * copies it again (`copyOf`), so Publish rewrites it in place under its id. Ignored otherwise.
 */
export const add = gmMutation({
  args: {
    mapId: v.string(),
    kind: wallKindValidator,
    points: v.array(pointValidator),
    style: v.optional(wallStyleValidator),
    side: v.optional(wallSideValidator),
    open: v.optional(v.boolean()),
    revealed: v.optional(v.boolean()),
    original: v.optional(v.string()),
  },
  returns: v.object({ wallId: v.id("combatMapWalls") }),
  handler: async (ctx, { mapId, kind, points, style, side, open, revealed, original }) => {
    const map = await editDraft(ctx, ctx.campaign._id, mapId);
    const clean = wallPoints(points, map.w, map.h);
    await assertCanAddWalls(ctx, map._id);
    let copyOf: Id<"combatMapWalls"> | undefined;
    const originalId = original === undefined || map.draftOf === undefined ? null : ctx.db.normalizeId("combatMapWalls", original);
    if (originalId !== null) {
      const row = await ctx.db.get("combatMapWalls", originalId);
      const taken = (await wallsOnMap(ctx, map._id)).some((w) => w.copyOf === originalId);
      if (row !== null && row.mapId === map.draftOf && !taken) copyOf = originalId;
    }
    const wallId = await ctx.db.insert("combatMapWalls", {
      mapId: map._id,
      kind,
      points: clean,
      ...defined({ ...kindFields(kind, { side, open, revealed }), style, copyOf }),
    });
    return { wallId };
  },
});

/**
 * GM: adds the walls and doors read from a map file (Universal VTT; plan uvtt-import, tracer UV1) to a published map
 * in one call, straight after `combatMaps.attachImage` made the map from the file's image. It writes the published map,
 * not a draft: the map is new and has no layout a draft would protect. INVALID when the map has a draft (the editor is
 * open on it: publish or discard first); COMBAT_WALL_LIMIT when the map would hold more than MAX_WALL_RUNS runs (nothing
 * is added). Each run is checked as `add` checks it; only walls and doors (open or closed) come from a file.
 * `lights` (plan answers-0101, UL1): each becomes a lit wall torch of the editor's size, clamped onto the map. Its `range`
 * is the torch's dim edge (`dimReach`, UL2; at most DIM_REACH_MAX squares), clear light being half of it; without a usable
 * range (absent, zero, negative, not finite) the torch has the reach every wall torch has. Torches stop at
 * MAX_COMBAT_OBJECTS objects on the map: `torches` says how many were added, and the rest are left out without failing
 * the import.
 */
export const importRuns = gmMutation({
  args: {
    mapId: v.string(),
    runs: v.array(v.object({ kind: v.union(v.literal("wall"), v.literal("door")), points: v.array(pointValidator), open: v.optional(v.boolean()) })),
    lights: v.optional(v.array(lightArgsValidator)),
  },
  returns: v.object({ added: v.number(), torches: v.number() }),
  handler: async (ctx, { mapId, runs, lights = [] }) => {
    const { map, draft } = await loadMapAndDraft(ctx, ctx.campaign._id, mapId);
    if (draft !== null) throw appError("INVALID", "This map has unpublished edits. Publish or discard them, then import.");
    if (runs.length === 0 && lights.length === 0) return { added: 0, torches: 0 };
    if (runs.length > 0) await assertCanAddWalls(ctx, map._id, runs.length);
    const clean = runs.map((run) => ({ kind: run.kind, points: wallPoints(run.points, map.w, map.h), open: run.open }));
    const places = lights.map((light) => ({ at: wallPoint(light.x, light.y, map.w, map.h), dimReach: cleanDimReach(light.range) }));
    const room = places.length === 0 ? 0 : Math.max(0, MAX_COMBAT_OBJECTS - (await objectsOnMap(ctx, map._id)).length);
    const torches = places.slice(0, room);
    for (const run of clean) {
      await ctx.db.insert("combatMapWalls", { mapId: map._id, kind: run.kind, points: run.points, ...defined(kindFields(run.kind, { open: run.open })) });
    }
    for (const { at: [x, y], dimReach } of torches) {
      await ctx.db.insert("combatMapObjects", {
        mapId: map._id,
        kind: "walltorch",
        x,
        y,
        r: PLACEABLE_OBJECTS.walltorch.r,
        rot: 0,
        ...(dimReach === null ? {} : { dimReach }),
      });
    }
    await ctx.db.patch("combatMaps", map._id, { updatedAt: Date.now() });
    return { added: clean.length, torches: torches.length };
  },
});

/** The object without its undefined fields (an insert stores only what is set). */
function defined<T extends Record<string, unknown>>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;
}

/** The kind-specific fields a run of `kind` keeps (closed, hidden and the left side are stored as absent). */
function kindFields(
  kind: Doc<"combatMapWalls">["kind"],
  { side, open, revealed }: { side?: "left" | "right" | undefined; open?: boolean | undefined; revealed?: boolean | undefined },
): Pick<Doc<"combatMapWalls">, "side" | "open" | "revealed"> {
  return {
    side: kind === "oneway" && side === "right" ? "right" : undefined,
    open: (kind === "door" || kind === "secret") && open === true ? true : undefined,
    revealed: kind === "secret" && revealed === true ? true : undefined,
  };
}

/**
 * GM: changes a run's kind, style (null: the default) or one-way side. A new kind keeps only what it uses: a door
 * that becomes a wall forgets it was open, a secret door that becomes a door is closed, `side` stays only on one-way.
 */
export const update = gmMutation({
  args: {
    wallId: v.string(),
    kind: v.optional(wallKindValidator),
    style: v.optional(v.union(wallStyleValidator, v.null())),
    side: v.optional(wallSideValidator),
  },
  returns: v.null(),
  handler: async (ctx, { wallId, kind, style, side }) => {
    const { wall } = await editWall(ctx, ctx.campaign._id, wallId);
    if (kind === undefined && style === undefined && side === undefined) throw appError("INVALID", "Nothing to change.");
    const next = kind ?? wall.kind;
    const keep = next === wall.kind ? { open: wall.open, revealed: wall.revealed } : {};
    await ctx.db.patch("combatMapWalls", wall._id, {
      kind: next,
      ...kindFields(next, { side: side ?? wall.side, ...keep }),
      ...(style === undefined ? {} : { style: style ?? undefined }),
    });
    return null;
  },
});

/** GM: moves one point of a run (clamped onto the map). INVALID for an index that is not one of its points. */
export const moveVertex = gmMutation({
  args: { wallId: v.string(), index: v.number(), x: v.number(), y: v.number() },
  returns: v.null(),
  handler: async (ctx, { wallId, index, x, y }) => {
    const { wall, map } = await editWall(ctx, ctx.campaign._id, wallId);
    if (!Number.isInteger(index) || index < 0 || index >= wall.points.length) throw appError("INVALID", "That point isn't on the wall.");
    const points = wall.points.map((p, i) => (i === index ? wallPoint(x, y, map.w, map.h) : p));
    await ctx.db.patch("combatMapWalls", wall._id, { points: wallPoints(points, map.w, map.h) });
    return null;
  },
});

/**
 * GM: splits a run in two. Without `at`, at its point `index` (not the first or last). With `at`, a new point is put
 * between points `index` and `index + 1` (clamped onto the map) and the run splits there: the editor inserts a door
 * into a wall by splitting twice and changing the middle run's kind. The first part keeps the run's id; the second is a
 * new run with the same kind, style, side, open and revealed. COMBAT_WALL_LIMIT past MAX_WALL_RUNS.
 */
export const split = gmMutation({
  args: { wallId: v.string(), index: v.number(), at: v.optional(pointArgsValidator) },
  returns: v.object({ first: v.id("combatMapWalls"), second: v.id("combatMapWalls") }),
  handler: async (ctx, { wallId, index, at }) => {
    const { wall, map } = await editWall(ctx, ctx.campaign._id, wallId);
    const n = wall.points.length;
    let first: number[][];
    let second: number[][];
    if (at === undefined) {
      if (!Number.isInteger(index) || index < 1 || index > n - 2) throw appError("INVALID", "Split a wall at one of its inner points.");
      first = wall.points.slice(0, index + 1);
      second = wall.points.slice(index);
    } else {
      if (!Number.isInteger(index) || index < 0 || index > n - 2) throw appError("INVALID", "That segment isn't on the wall.");
      const p = wallPoint(at.x, at.y, map.w, map.h);
      first = [...wall.points.slice(0, index + 1), p];
      second = [p, ...wall.points.slice(index + 1)];
    }
    // Each part needs a segment of its own (INVALID when the split point coincides with the run's end).
    const a = wallPoints(first, map.w, map.h);
    const b = wallPoints(second, map.w, map.h);
    await assertCanAddWalls(ctx, map._id);
    await ctx.db.patch("combatMapWalls", wall._id, { points: a });
    const secondId: Id<"combatMapWalls"> = await ctx.db.insert("combatMapWalls", {
      mapId: wall.mapId,
      kind: wall.kind,
      points: b,
      ...defined({ open: wall.open, revealed: wall.revealed, side: wall.side, style: wall.style }),
    });
    // `first` is the id the caller named (a published run's id keeps naming its copy in the draft, ME5).
    return { first: ctx.db.normalizeId("combatMapWalls", wallId) ?? wall._id, second: secondId };
  },
});

/**
 * GM: puts an opening (a door, window or any other kind) into a run in one intent (map editor MF1): `from` and `to`
 * lie on segment `index` (the editor sends the segment's own point for an end at a corner). The run is cut in up to
 * three parts (`openingParts`): the part before the opening keeps the run's id (when the opening starts at the run's
 * first point, the part after it does), the opening and the part after it are new runs. The opening takes `kind`
 * (closed, hidden, the left side) and the run's style; the part after copies the run's fields. INVALID when the ends
 * are not on the segment, the opening has no length or it would be the whole run (change its kind instead);
 * COMBAT_WALL_LIMIT, before anything is written, when the new runs would pass MAX_WALL_RUNS.
 */
export const insertOpening = gmMutation({
  args: { wallId: v.string(), index: v.number(), from: pointArgsValidator, to: pointArgsValidator, kind: wallKindValidator },
  returns: v.object({ wallId: v.id("combatMapWalls"), opening: v.id("combatMapWalls"), after: v.union(v.id("combatMapWalls"), v.null()) }),
  handler: async (ctx, { wallId, index, from, to, kind }) => {
    const { wall, map } = await editWall(ctx, ctx.campaign._id, wallId);
    const parts = openingParts(wall.points, index, wallPoint(from.x, from.y, map.w, map.h), wallPoint(to.x, to.y, map.w, map.h));
    if (parts === null) throw appError("INVALID", "The opening has to lie along one segment of the wall.");
    const kept = parts.before ?? parts.after;
    if (kept === null) throw appError("INVALID", "The opening is the whole wall: change its kind instead.");
    const tail = parts.before === null ? null : parts.after;
    const keptPoints = wallPoints(kept, map.w, map.h);
    const openingPoints = wallPoints(parts.opening, map.w, map.h);
    const tailPoints = tail === null ? null : wallPoints(tail, map.w, map.h);
    await assertCanAddWalls(ctx, map._id, tailPoints === null ? 1 : 2);
    await ctx.db.patch("combatMapWalls", wall._id, { points: keptPoints });
    const opening = await ctx.db.insert("combatMapWalls", {
      mapId: wall.mapId,
      kind,
      points: openingPoints,
      ...defined({ ...kindFields(kind, {}), style: wall.style }),
    });
    const after =
      tailPoints === null
        ? null
        : await ctx.db.insert("combatMapWalls", {
            mapId: wall.mapId,
            kind: wall.kind,
            points: tailPoints,
            ...defined({ open: wall.open, revealed: wall.revealed, side: wall.side, style: wall.style }),
          });
    return { wallId: ctx.db.normalizeId("combatMapWalls", wallId) ?? wall._id, opening, after };
  },
});

/**
 * GM: replaces a run's points (clamped onto the map; 2 to MAX_WALL_POINTS, not all the same, else INVALID). The
 * editor's undo of a split or an opening uses it with the run's old points, so the run keeps its id and, in a draft,
 * the published run it rewrites at Publish (MF1).
 */
export const setPoints = gmMutation({
  args: { wallId: v.string(), points: v.array(pointValidator) },
  returns: v.null(),
  handler: async (ctx, { wallId, points }) => {
    const { wall, map } = await editWall(ctx, ctx.campaign._id, wallId);
    await ctx.db.patch("combatMapWalls", wall._id, { points: wallPoints(points, map.w, map.h) });
    return null;
  },
});

/** GM: deletes a run; returns the published run it was a draft copy of (MF3), so an undo can re-add it as that copy. */
export const remove = gmMutation({
  args: { wallId: v.string() },
  // MF3: the published run the deleted draft copy stood for (null: drawn in the draft), for the editor's undo (`add`).
  returns: v.object({ original: v.union(v.id("combatMapWalls"), v.null()) }),
  handler: async (ctx, { wallId }) => {
    const { wall } = await editWall(ctx, ctx.campaign._id, wallId);
    await ctx.db.delete("combatMapWalls", wall._id);
    return { original: wall.copyOf ?? null };
  },
});

/**
 * GM: reveals a secret door (`revealed` true: a door from then on, closed until someone opens it) or hides it again
 * (a wall to players; its open state is forgotten, so it is closed when revealed next). INVALID for any other kind.
 * Live play, not an edit (ME5): it changes the published run and its copy in the draft (or, given a draft run, the
 * published run it was copied from) together, and never creates a draft. Publish keeps the published `revealed`.
 */
export const setRevealed = gmMutation({
  args: { wallId: v.string(), revealed: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { wallId, revealed }) => {
    const { wall, map } = await loadWall(ctx, ctx.campaign._id, wallId);
    if (wall.kind !== "secret") throw appError("INVALID", "Only secret doors are revealed.");
    const twin = await wallTwin(ctx, wall, map);
    for (const row of twin === null ? [wall] : [wall, twin]) {
      if (row.kind !== "secret" || (row.revealed === true) === revealed) continue;
      await ctx.db.patch("combatMapWalls", row._id, { revealed: revealed ? true : undefined, open: undefined });
    }
    return null;
  },
});
