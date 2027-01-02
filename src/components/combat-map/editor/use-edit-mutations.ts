"use client";

import { useConvex, useMutation, useQuery } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";

import { errorMessage } from "@/lib/convex-errors";
import { openingParts, type WallView } from "../../../../convex/lib/combatMapWalls";
import type { CombatArea, ObjectLight, SightMode, SpriteRef } from "../../../../convex/lib/validators/combatMaps";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { CombatMapLayout } from "../../../../convex/combatMaps";
import {
  builtinPlacement,
  builtinTextureTerrain,
  movePoint,
  objectRadius,
  objectRotation,
  paintLayoutCells,
  paintLayoutTextures,
  paletteSlot,
  PLACEABLE_OBJECTS,
  placePoint,
  strokeLayers,
  textureCode,
  uploadedPlacement,
  usedTextureCodes,
  type PaintValue,
  type PlaceableKind,
  type SpritePlacement,
} from "./edit-model";
import { useAreaExecutor } from "./area-tools";
import { useEditHistory, useEditor, useRegisterExecutor, type Clipboard, type EditTarget, type TargetExecutor } from "./editor-state";
import {
  isOptimisticId,
  needsMoveAfterAdd,
  newRef,
  originalOf,
  pairDraftIds,
  recordOriginal,
  snapshotOf,
  specOf,
  stepOf,
  wallSpecOf,
  type Intent,
  type ObjectSpec,
  type WallSpec,
} from "./history";
import { selectedIds, type Selection, type SelectionItem } from "./selection";

type LayoutObject = CombatMapLayout["objects"][number];

/**
 * The editor reads the map's draft (ME5): `combatMaps.get`, `combatMapWalls.list` and `combatMapStyle.spriteSources`
 * with `draft: true` (the published layout until the first edit makes a draft; ids stay the published map's).
 */
export const draftKey = (campaignId: string, mapId: string) => ({ campaignId: campaignId as Id<"campaigns">, mapId, draft: true as const });

// ---------------------------------------------------------------- optimistic updates

/** Rewrites, in every cached `combatMaps.get` layout holding the object, that object (or drops it when null). */
function updateObjectInLayouts(store: OptimisticLocalStore, objectId: string, update: (o: LayoutObject, layout: CombatMapLayout) => LayoutObject | null) {
  for (const { args, value } of store.getAllQueries(api.combatMaps.get)) {
    if (!value || !value.objects.some((o) => o._id === objectId)) continue;
    const objects: LayoutObject[] = [];
    for (const o of value.objects) {
      if (o._id !== objectId) objects.push(o);
      else {
        const next = update(o, value);
        if (next !== null) objects.push(next);
      }
    }
    store.setQuery(api.combatMaps.get, args, { ...value, objects });
  }
}

/** Rewrites, in every cached wall list holding the run, that run (or drops it when null). */
function updateWallInLists(store: OptimisticLocalStore, wallId: string, update: (w: WallView) => WallView | null) {
  for (const { args, value } of store.getAllQueries(api.combatMapWalls.list)) {
    if (!value || !value.walls.some((w) => w._id === wallId)) continue;
    const walls: WallView[] = [];
    for (const w of value.walls) {
      if (w._id !== wallId) walls.push(w);
      else {
        const next = update(w);
        if (next !== null) walls.push(next);
      }
    }
    store.setQuery(api.combatMapWalls.list, args, { ...value, walls });
  }
}

/** The uploaded sprite rows the GM's client holds for a map (P5's `spriteSources`), for optimistic sprite edits. */
function uploadedRows(store: OptimisticLocalStore, campaignId: Id<"campaigns">, mapId: string) {
  const sources = store.getQuery(api.combatMapStyle.spriteSources, draftKey(campaignId, mapId)) ?? store.getQuery(api.combatMapStyle.spriteSources, { campaignId, mapId });
  return sources?.view === "gm" ? sources.sprites : [];
}

/** The placement of a sprite as the server will store it (P9): from the catalog or the cached uploaded row. */
function placementOf(store: OptimisticLocalStore, campaignId: Id<"campaigns">, mapId: string, ref: SpriteRef): SpritePlacement | null {
  if ("builtin" in ref) return builtinPlacement(ref.builtin);
  const row = uploadedRows(store, campaignId, mapId).find((r) => r._id === ref.uploaded);
  return row && row.category === "object" ? uploadedPlacement(row) : null;
}

const clampTo = (n: number, hi: number) => Math.min(hi, Math.max(0, n));

/**
 * The edit mutations, each applied optimistically to the draft layout (and wall list) the editor shows, and an
 * executor that runs one history intent with them. `useEditMutations` registers it with the history.
 *
 * The first edit of a map makes its draft, whose copies have new ids (ME5). The executor then pairs the published ids
 * the editor held with the draft's (`pairDraftIds`) and records them as aliases, so the selection and the history
 * keep naming the same objects and runs.
 */
export function useEditExecutor(): TargetExecutor {
  const convex = useConvex();

  const paintCells = useMutation(api.combatMapEdit.paintCells).withOptimisticUpdate((store, args) => {
    const key = draftKey(args.campaignId, args.mapId);
    const layout = store.getQuery(api.combatMaps.get, key);
    if (!layout) return;
    const paint = args.paint;
    if (typeof paint === "string") {
      const cells = paintLayoutCells(layout.cells, layout.w, args.squares, paint);
      // Painting or erasing terrain clears the texture under the brush (the server's strokeLayers).
      const clearsTexture = strokeLayers(paint).some((l) => l.layer === "texture");
      const textureCells = clearsTexture && layout.textureCells ? paintLayoutTextures(layout.textureCells, layout.w, args.squares, ".") : layout.textureCells;
      store.setQuery(api.combatMaps.get, key, { ...layout, cells, ...(textureCells === undefined ? {} : { textureCells }) });
      return;
    }
    // A texture (P9): its palette slot, the texture layer and its terrain class, as the server stores them.
    const ref = paint.texture;
    const terrain =
      "builtin" in ref ? builtinTextureTerrain(ref.builtin) : (uploadedRows(store, args.campaignId, args.mapId).find((r) => r._id === ref.uploaded)?.terrain ?? null);
    const slot = paletteSlot(layout.texturePalette ?? [], ref, usedTextureCodes(layout.textureCells ?? []));
    if (terrain === null || slot === null) return;
    store.setQuery(api.combatMaps.get, key, {
      ...layout,
      cells: paintLayoutCells(layout.cells, layout.w, args.squares, terrain),
      textureCells: paintLayoutTextures(layout.textureCells ?? [], layout.w, args.squares, textureCode(slot.index)),
      texturePalette: slot.palette,
    });
  });
  const clearPaint = useMutation(api.combatMapEdit.clearPaint).withOptimisticUpdate((store, args) => {
    const key = draftKey(args.campaignId, args.mapId);
    const layout = store.getQuery(api.combatMaps.get, key);
    if (!layout) return;
    const cells = layout.cells.filter((t) => t.layer !== args.layer);
    if (args.layer !== "terrain") {
      store.setQuery(api.combatMaps.get, key, { ...layout, cells });
      return;
    }
    // "Undo all painting" also clears the textures and the palette (P9).
    const { textureCells, texturePalette, ...rest } = layout;
    void textureCells;
    void texturePalette;
    store.setQuery(api.combatMaps.get, key, { ...rest, cells });
  });
  const addObject = useMutation(api.combatMapEdit.addObject).withOptimisticUpdate((store, args) => {
    const key = draftKey(args.campaignId, args.mapId);
    const layout = store.getQuery(api.combatMaps.get, key);
    if (!layout) return;
    const placement: SpritePlacement | null = args.sprite
      ? placementOf(store, args.campaignId, args.mapId, args.sprite)
      : args.kind
        ? { kind: args.kind, r: PLACEABLE_OBJECTS[args.kind].r }
        : null;
    if (placement === null) return;
    const at = placePoint(args.x, args.y, layout.w, layout.h);
    // A placeholder id until the server's row arrives (never sent back to the server).
    const _id = `optimistic:${layout.objects.length}:${args.x},${args.y}` as Id<"combatMapObjects">;
    const object: LayoutObject = {
      _id,
      kind: placement.kind,
      ...(placement.variant === undefined ? {} : { variant: placement.variant }),
      x: at.x,
      y: at.y,
      r: placement.r,
      rot: 0,
      ...(args.sprite ? { sprite: args.sprite } : {}),
      ...(args.dimReach === undefined ? {} : { dimReach: args.dimReach }),
    };
    store.setQuery(api.combatMaps.get, key, { ...layout, objects: [...layout.objects, object] });
  });
  const moveObject = useMutation(api.combatMapEdit.moveObject).withOptimisticUpdate((store, args) =>
    updateObjectInLayouts(store, args.objectId, (o, layout) => ({ ...o, ...movePoint(args.x, args.y, layout.w, layout.h) })),
  );
  const removeObject = useMutation(api.combatMapEdit.removeObject).withOptimisticUpdate((store, args) =>
    updateObjectInLayouts(store, args.objectId, () => null),
  );
  const setObjectSight = useMutation(api.combatMapEdit.setObjectSight).withOptimisticUpdate((store, args) =>
    updateObjectInLayouts(store, args.objectId, (o) => {
      const { sight, ...rest } = o;
      void sight;
      return args.sight === "default" ? rest : { ...rest, sight: args.sight };
    }),
  );
  // Plan lanes-2 E4.4 (dcm-bxp.84): a sprite object's light override; "default" drops it.
  const setObjectLight = useMutation(api.combatVision.setObjectLight).withOptimisticUpdate((store, args) =>
    updateObjectInLayouts(store, args.objectId, (o) => {
      const { light, ...rest } = o;
      void light;
      return args.light === "default" ? rest : { ...rest, light: args.light };
    }),
  );
  const updateObject = useMutation(api.combatMapEdit.updateObject).withOptimisticUpdate((store, args) =>
    updateObjectInLayouts(store, args.objectId, (o) => ({
      ...o,
      ...(args.r === undefined ? {} : { r: objectRadius(args.r) }),
      ...(args.rot === undefined ? {} : { rot: objectRotation(args.rot) }),
      // Only the light switch sends `lit`, and the panel offers it for lights only (the server checks the traits).
      ...(args.lit === undefined ? {} : { lit: args.lit }),
    })),
  );
  // MF1: puts a deleted object back with every field (the undo of a delete).
  const restoreObject = useMutation(api.combatMapEdit.restoreObject).withOptimisticUpdate((store, args) => {
    const key = draftKey(args.campaignId, args.mapId);
    const layout = store.getQuery(api.combatMaps.get, key);
    if (!layout) return;
    const { open, ...rest } = args.object;
    const object: LayoutObject = {
      ...rest,
      _id: `optimistic:${layout.objects.length}:${args.object.x},${args.object.y}` as Id<"combatMapObjects">,
      x: clampTo(args.object.x, layout.w),
      y: clampTo(args.object.y, layout.h),
      ...(open === true ? { open } : {}),
    };
    store.setQuery(api.combatMaps.get, key, { ...layout, objects: [...layout.objects, object] });
  });
  const addWall = useMutation(api.combatMapWalls.add).withOptimisticUpdate((store, args) => {
    const key = draftKey(args.campaignId, args.mapId);
    const list = store.getQuery(api.combatMapWalls.list, key);
    const layout = store.getQuery(api.combatMaps.get, key);
    if (!list || !layout) return;
    const wall: WallView = {
      _id: `optimistic:${list.walls.length}` as Id<"combatMapWalls">,
      kind: args.kind,
      points: args.points.map((p) => [clampTo(p[0] ?? 0, layout.w), clampTo(p[1] ?? 0, layout.h)]),
      ...(args.style === undefined ? {} : { style: args.style }),
      ...(args.kind === "oneway" && args.side === "right" ? { side: "right" as const } : {}),
      ...((args.kind === "door" || args.kind === "secret") && args.open === true ? { open: true } : {}),
      ...(args.kind === "secret" && args.revealed === true ? { revealed: true } : {}),
    };
    store.setQuery(api.combatMapWalls.list, key, { ...list, walls: [...list.walls, wall] });
    // MF1: before the map has a draft the map canvas reads the published list (`layout.draft` is false), so the first
    // run shows there too until the draft arrives with it.
    if (layout.draft !== true) {
      const publishedKey = { campaignId: args.campaignId, mapId: args.mapId };
      const published = store.getQuery(api.combatMapWalls.list, publishedKey);
      if (published) store.setQuery(api.combatMapWalls.list, publishedKey, { ...published, walls: [...published.walls, wall] });
    }
  });
  const updateWall = useMutation(api.combatMapWalls.update).withOptimisticUpdate((store, args) =>
    updateWallInLists(store, args.wallId, (w) => {
      const kind = args.kind ?? w.kind;
      const { style, side, open, revealed, ...rest } = w;
      const keep = kind === w.kind;
      const nextSide = args.side ?? side;
      const nextStyle = args.style === undefined ? style : (args.style ?? undefined);
      return {
        ...rest,
        kind,
        ...(nextStyle === undefined ? {} : { style: nextStyle }),
        ...(kind === "oneway" && nextSide === "right" ? { side: "right" as const } : {}),
        ...(keep && open !== undefined ? { open } : {}),
        ...(keep && revealed !== undefined ? { revealed } : {}),
      };
    }),
  );
  const moveVertex = useMutation(api.combatMapWalls.moveVertex).withOptimisticUpdate((store, args) =>
    updateWallInLists(store, args.wallId, (w) => ({ ...w, points: w.points.map((p, i) => (i === args.index ? [args.x, args.y] : p)) })),
  );
  const splitWall = useMutation(api.combatMapWalls.split);
  // MF1: the run's points as given (the undo of a split or an opening).
  const setWallPoints = useMutation(api.combatMapWalls.setPoints).withOptimisticUpdate((store, args) =>
    updateWallInLists(store, args.wallId, (w) => ({ ...w, points: args.points })),
  );
  // MF1: one opening, cut as the server cuts it (`openingParts`), shown at once in every list holding the run.
  const insertOpening = useMutation(api.combatMapWalls.insertOpening).withOptimisticUpdate((store, args) => {
    for (const { args: key, value } of store.getAllQueries(api.combatMapWalls.list)) {
      const run = value?.walls.find((w) => w._id === args.wallId);
      if (!value || !run) continue;
      const parts = openingParts(run.points, args.index, [args.from.x, args.from.y], [args.to.x, args.to.y]);
      const kept = parts?.before ?? parts?.after;
      if (!parts || !kept) continue;
      const { open, revealed, side, ...plain } = run;
      void open;
      void revealed;
      void side;
      const opening: WallView = { ...plain, _id: `optimistic:${value.walls.length}` as Id<"combatMapWalls">, kind: args.kind, points: parts.opening };
      const tail = parts.before !== null && parts.after !== null ? [{ ...run, _id: `optimistic:${value.walls.length + 1}` as Id<"combatMapWalls">, points: parts.after }] : [];
      const walls = value.walls.map((w) => (w._id === args.wallId ? { ...w, points: kept } : w));
      store.setQuery(api.combatMapWalls.list, key, { ...value, walls: [...walls, opening, ...tail] });
    }
  });
  const removeWall = useMutation(api.combatMapWalls.remove).withOptimisticUpdate((store, args) => updateWallInLists(store, args.wallId, () => null));
  // Terrain areas and resizing (ME10, area-tools.tsx).
  const runArea = useAreaExecutor();

  /** The layout and runs the GM's client holds right now (the draft view), for pairing ids. */
  function local(target: EditTarget) {
    const key = draftKey(target.campaignId, target.mapId);
    return {
      layout: convex.watchQuery(api.combatMaps.get, key).localQueryResult() ?? null,
      walls: convex.watchQuery(api.combatMapWalls.list, key).localQueryResult()?.walls ?? null,
    };
  }

  /** Runs one intent; returns the rows it created and removed (for pairing the draft's ids). */
  async function run(intent: Intent, resolve: (id: string) => string, alias: (from: string, to: string) => void, target: EditTarget) {
    const campaignId = target.campaignId as Id<"campaigns">;
    const mapId = target.mapId;
    const added: string[] = [];
    const removed: string[] = [];
    switch (intent.op) {
      case "paint":
        await paintCells({ campaignId, mapId, squares: intent.squares, paint: intent.paint });
        break;
      case "clearPaint":
        await clearPaint({ campaignId, mapId, layer: intent.layer });
        break;
      case "addObject": {
        const spec = intent.spec;
        const { objectId } = await addObject({ campaignId, mapId, ...spec.place, x: spec.x, y: spec.y, ...(spec.dimReach === undefined ? {} : { dimReach: spec.dimReach }) });
        alias(intent.ref, objectId);
        added.push(objectId);
        const layout = local(target).layout;
        if (layout && needsMoveAfterAdd(spec, layout.w, layout.h)) await moveObject({ campaignId, objectId, x: spec.x, y: spec.y });
        const patch = { ...(spec.r === undefined ? {} : { r: spec.r }), ...(spec.rot ? { rot: spec.rot } : {}), ...(spec.lit === false ? { lit: false } : {}) };
        if (Object.keys(patch).length > 0) await updateObject({ campaignId, objectId, ...patch });
        if (spec.sight !== undefined) await setObjectSight({ campaignId, objectId, sight: spec.sight });
        if (spec.light !== undefined) await setObjectLight({ campaignId, objectId, light: spec.light });
        break;
      }
      case "restoreObject": {
        // `original`: the published object the deleted copy stood for (MF3, kept when it was deleted), else the history
        // name when it is a server id; the server keeps it as the copy's original only when it is one (MF1).
        const original = originalOf({ resolve, alias }, intent.ref);
        const { objectId } = await restoreObject({ campaignId, mapId, object: intent.object, ...(original === undefined ? {} : { original }) });
        alias(intent.ref, objectId);
        added.push(objectId);
        break;
      }
      case "moveObject":
        await moveObject({ campaignId, objectId: resolve(intent.id), x: intent.x, y: intent.y });
        break;
      case "removeObject": {
        const objectId = resolve(intent.id);
        removed.push(objectId);
        const { original } = await removeObject({ campaignId, objectId });
        recordOriginal({ resolve, alias }, intent.id, original);
        break;
      }
      case "updateObject": {
        const { op, id, ...patch } = intent;
        void op;
        await updateObject({ campaignId, objectId: resolve(id), ...patch });
        break;
      }
      case "setSight":
        await setObjectSight({ campaignId, objectId: resolve(intent.id), sight: intent.sight });
        break;
      case "setLight":
        await setObjectLight({ campaignId, objectId: resolve(intent.id), light: intent.light });
        break;
      case "addWall": {
        // MF3: an undo of a delete re-adds the run as the copy of the published run it stood for (`originalOf`).
        const original = originalOf({ resolve, alias }, intent.ref);
        const { wallId } = await addWall({ campaignId, mapId, ...intent.wall, ...(original === undefined ? {} : { original }) });
        alias(intent.ref, wallId);
        added.push(wallId);
        break;
      }
      case "removeWall": {
        const wallId = resolve(intent.id);
        removed.push(wallId);
        const { original } = await removeWall({ campaignId, wallId });
        recordOriginal({ resolve, alias }, intent.id, original);
        break;
      }
      case "updateWall": {
        const { op, id, ...patch } = intent;
        void op;
        await updateWall({ campaignId, wallId: resolve(id), ...patch });
        break;
      }
      case "moveVertex":
        await moveVertex({ campaignId, wallId: resolve(intent.id), index: intent.index, x: intent.x, y: intent.y });
        break;
      case "splitWall": {
        const { second } = await splitWall({ campaignId, wallId: resolve(intent.id), index: intent.index, ...(intent.at ? { at: intent.at } : {}) });
        alias(intent.secondRef, second);
        added.push(second);
        break;
      }
      case "setWallPoints":
        await setWallPoints({ campaignId, wallId: resolve(intent.id), points: intent.points });
        break;
      case "insertOpening": {
        const { opening, after } = await insertOpening({ campaignId, wallId: resolve(intent.id), index: intent.index, from: intent.from, to: intent.to, kind: intent.kind });
        alias(intent.openingRef, opening);
        added.push(opening);
        if (after !== null) {
          if (intent.afterRef !== null) alias(intent.afterRef, after);
          added.push(after);
        }
        break;
      }
      case "area": {
        const rows = await runArea(intent.call, target, { resolve, alias }, local(target));
        added.push(...rows.added);
        removed.push(...rows.removed);
        break;
      }
    }
    return { added, removed };
  }

  return async (intent, ids, target) => {
    const before = local(target);
    const firstEdit = before.layout !== null && before.layout.draft !== true;
    const { added, removed } = await run(intent, ids.resolve, ids.alias, target);
    if (!firstEdit || before.layout === null) return;
    // The draft now exists: the editor's published ids become the draft copies' ids.
    const after = local(target);
    const real = <T extends { _id: string }>(rows: readonly T[]) => rows.filter((r) => !isOptimisticId(r._id));
    const pairs = [
      after.layout?.draft === true ? pairDraftIds(real(before.layout.objects), real(after.layout.objects), new Set(removed), new Set(added)) : null,
      before.walls && after.walls ? pairDraftIds(real(before.walls), real(after.walls), new Set(removed), new Set(added)) : null,
    ];
    for (const map of pairs) for (const [from, to] of map ?? []) ids.alias(from, to);
  };
}

// ---------------------------------------------------------------- the editor's edits

/** How far a pasted copy lands from its original when no point is given (one square right and down). */
const PASTE_OFFSET = 1;

/** The centre of what a clipboard holds (objects' centres and runs' points). */
function clipboardCentre(clip: Clipboard): { x: number; y: number } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const o of clip.objects) {
    xs.push(o.x);
    ys.push(o.y);
  }
  for (const w of clip.walls) {
    for (const p of w.points) {
      xs.push(p[0]);
      ys.push(p[1]);
    }
  }
  if (xs.length === 0) return null;
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/**
 * The editor's edits for one map, each recorded as one undoable step (`history.ts`) and applied optimistically to
 * the draft the editor shows. Failures land in the editor's error line.
 */
export function useEditMutations(campaignId: Id<"campaigns">, mapId: Id<"combatMaps">) {
  const { setError, select } = useEditor();
  useRegisterExecutor(useEditExecutor());
  const history = useEditHistory({ campaignId, mapId });
  const layout = useQuery(api.combatMaps.get, draftKey(campaignId, mapId));
  const wallList = useQuery(api.combatMapWalls.list, draftKey(campaignId, mapId));
  const walls = wallList?.walls ?? [];
  const fail = (e: unknown) => setError(errorMessage(e));

  /** Records and runs one step (nothing while the map is still loading). */
  function perform(label: string, intents: Intent[]) {
    if (!layout || intents.length === 0) return;
    setError(null);
    history.perform(stepOf(label, intents, snapshotOf(layout, walls), history.resolve)).catch(fail);
  }

  const objectById = (id: string) => layout?.objects.find((o) => o._id === id) ?? null;
  const wallById = (id: string) => walls.find((w) => w._id === id) ?? null;
  const isReal = (id: string) => !isOptimisticId(id);

  /** Places copies of objects and runs moved by (dx, dy); returns the history names they will go by (to select them). */
  function pasteSpecs(objects: readonly ObjectSpec[], runs: readonly WallSpec[], dx: number, dy: number, label: string): SelectionItem[] {
    if (!layout) return [];
    const items: SelectionItem[] = [];
    const intents: Intent[] = [];
    for (const spec of objects) {
      const ref = newRef();
      items.push({ type: "object", id: ref });
      intents.push({ op: "addObject", ref, spec: { ...spec, x: clampTo(spec.x + dx, layout.w), y: clampTo(spec.y + dy, layout.h) } });
    }
    for (const wall of runs) {
      const ref = newRef();
      items.push({ type: "wall", id: ref });
      intents.push({ op: "addWall", ref, wall: { ...wall, points: wall.points.map(([x, y]) => [clampTo(x + dx, layout.w), clampTo(y + dy, layout.h)]) } });
    }
    perform(label, intents);
    return items;
  }

  return {
    history,
    /** One brush stroke, fill or shape (ME9: `label` names the step, e.g. "Fill"). */
    paint(squares: number[], paint: PaintValue, label?: string) {
      if (squares.length === 0) return;
      perform(label ?? (paint === "block" ? "Block sight" : paint === "eraseBlock" ? "Clear sight" : paint === "eraseTerrain" ? "Erase terrain" : "Paint"), [{ op: "paint", squares, paint }]);
    },
    /** One texture stroke, fill or shape (Sprites style, P9). */
    paintTexture(squares: number[], texture: SpriteRef, label?: string) {
      if (squares.length === 0) return;
      perform(label ?? "Paint texture", [{ op: "paint", squares, paint: { layer: "texture", texture } }]);
    },
    /**
     * A Terrain polygon or line stored as layout areas (MF4): each inserted on top of the paint order, and the painted
     * squares in `erase` (they would hide it) erased, all in one undo step. Returns the areas' history names.
     */
    addAreas(areas: readonly CombatArea[], label: string, erase: readonly number[]): string[] {
      if (!layout || areas.length === 0) return [];
      const refs = areas.map(() => newRef());
      const intents: Intent[] = areas.map((area, i) => ({ op: "area", call: { fn: "insert", area: { ...area, id: refs[i]! }, index: layout.areas.length + i } }));
      if (erase.length > 0) intents.push({ op: "paint", squares: [...erase], paint: "eraseTerrain" });
      perform(label, intents);
      return refs;
    },
    clearPaint(layer: "terrain" | "block") {
      perform(layer === "terrain" ? "Undo all painting" : "Clear all sight blockers", [{ op: "clearPaint", layer }]);
    },
    /** Places an object (a kind, or a sprite in the Sprites style) and selects it. */
    place(what: { kind: PlaceableKind } | { sprite: SpriteRef }, x: number, y: number) {
      if (!layout) return;
      const ref = newRef();
      // Where the server puts a click (half squares), so the step's spec is the object as placed.
      perform("Place object", [{ op: "addObject", ref, spec: { place: what, ...placePoint(x, y, layout.w, layout.h) } }]);
      select([{ type: "object", id: ref }]);
    },
    /** Moves the selected objects and runs by (dx, dy) squares as one step. */
    moveBy(selection: Selection, dx: number, dy: number) {
      if (!layout || (dx === 0 && dy === 0)) return;
      const intents: Intent[] = [];
      for (const id of selectedIds(selection, "object")) {
        const o = objectById(id);
        if (!o || !isReal(id)) continue;
        const to = movePoint(o.x + dx, o.y + dy, layout.w, layout.h);
        if (to.x !== o.x || to.y !== o.y) intents.push({ op: "moveObject", id, ...to });
      }
      for (const id of selectedIds(selection, "wall")) {
        const w = wallById(id);
        if (!w || !isReal(id)) continue;
        w.points.forEach((p, index) => intents.push({ op: "moveVertex", id, index, x: clampTo(p[0]! + dx, layout.w), y: clampTo(p[1]! + dy, layout.h) }));
      }
      const n = intents.length;
      perform(n === 1 && intents[0]!.op === "moveObject" ? "Move object" : "Move selection", intents);
    },
    /** Deletes the selected objects and runs as one step. */
    removeSelection(selection: Selection) {
      const intents: Intent[] = [
        ...selectedIds(selection, "object")
          .filter(isReal)
          .map((id): Intent => ({ op: "removeObject", id })),
        ...selectedIds(selection, "wall")
          .filter(isReal)
          .map((id): Intent => ({ op: "removeWall", id })),
      ];
      const label = intents.length === 1 ? (intents[0]!.op === "removeObject" ? `Deleting ${objectById(intents[0]!.id)?.kind ?? "the object"}` : "Deleting the wall") : `Deleting ${intents.length} items`;
      perform(label, intents);
      select([]);
    },
    /** What Ctrl + C copies: the selected objects that can be re-created and the selected runs. */
    copy(selection: Selection): Clipboard {
      const objects = selectedIds(selection, "object")
        .map(objectById)
        .flatMap((o) => (o === null ? [] : [specOf(o)]))
        .filter((s): s is ObjectSpec => s !== null);
      const runs = selectedIds(selection, "wall").flatMap((id) => {
        const w = wallById(id);
        return w === null ? [] : [wallSpecOf(w)];
      });
      return { objects, walls: runs };
    },
    /** Pastes a clipboard centred on `at` (squares), or one square off its originals; selects the copies. */
    paste(clip: Clipboard, at: { x: number; y: number } | null) {
      const centre = clipboardCentre(clip);
      if (centre === null) return;
      const dx = at === null ? PASTE_OFFSET : at.x - centre.x;
      const dy = at === null ? PASTE_OFFSET : at.y - centre.y;
      const items = pasteSpecs(clip.objects, clip.walls, dx, dy, clip.objects.length + clip.walls.length === 1 ? "Paste" : `Paste ${clip.objects.length + clip.walls.length} items`);
      if (items.length > 0) select(items);
    },
    setSight(objectId: string, sight: SightMode | "default") {
      if (isReal(objectId)) perform("Sight", [{ op: "setSight", id: objectId, sight }]);
    },
    /** A sprite object's light (none / faint glow / torch / campfire), or "default" for the sprite's own. */
    setLight(objectId: string, light: ObjectLight | "default") {
      if (isReal(objectId)) perform("Light", [{ op: "setLight", id: objectId, light }]);
    },
    update(objectId: string, patch: { r?: number; rot?: number; lit?: boolean }) {
      if (!isReal(objectId)) return;
      perform(patch.lit !== undefined ? (patch.lit ? "Light it" : "Put it out") : patch.r !== undefined ? "Resize" : "Rotate", [{ op: "updateObject", id: objectId, ...patch }]);
    },
    undo() {
      setError(null);
      history.undo().catch(fail);
    },
    redo() {
      setError(null);
      history.redo().catch(fail);
    },
  };
}

export type EditMutations = ReturnType<typeof useEditMutations>;
