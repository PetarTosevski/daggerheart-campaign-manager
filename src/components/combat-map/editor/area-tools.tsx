"use client";

import { useMutation, useQuery } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import type { WallView } from "../../../../convex/lib/combatMapWalls";
import { COMBAT_TERRAINS, type CombatArea, type CombatTerrain, type SpriteRef } from "../../../../convex/lib/validators/combatMaps";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { CombatMapLayout } from "../../../../convex/combatMaps";
import {
  applyAreaCall,
  areaAt,
  areaFromBox,
  areaFromPoints,
  areaHandles,
  AREA_SHAPE_LABEL,
  DEFAULT_AREA_WIDTH,
  handleAt,
  MAX_AREA_VERTICES,
  MAX_AREA_WIDTH,
  MIN_AREA_WIDTH,
  MIN_VERTICES,
  movedArea,
  planResize,
  resizeTiles,
  vertexInsertion,
  widthAt,
  widthHandle,
  withHandleAt,
  withWidth,
  type AreaCall,
  type NewAreaShape,
  type Resize,
} from "./area-model";
import { PAINT_TERRAINS, sameRef } from "./edit-model";
import { useEditHistory, useEditor, type EditTarget } from "./editor-state";
import { newRef, recordOriginal, snapshotOf, stepOf, type Intent } from "./history";
import type { GestureEffect, PointerKind, SelectionItem } from "./selection";
import { paintSetting } from "../map-view/paint-spec";
import { spritePalette, type TextureItem } from "./sprite-palette";
import { draftKey } from "./use-edit-mutations";
import { useSpriteEditing, type SpriteEditing } from "./use-sprite-editing";

/**
 * The Areas tool (plan map-editor ME10): select one of a generated map's terrain areas, drag it to move it, drag a
 * white handle to reshape it (a rectangle's corners, an ellipse's radii, a polygon's or path's points), change its
 * terrain or texture, delete it. Every edit is one intent on one area id (`convex/combatMapAreaEdit.ts`, rules in
 * `area-model.ts`), applied optimistically to the draft the editor shows, and one undo step through the shared
 * history (`history.ts` undoes it with `areaInverse`). Mouse, pen and touch go through ME6's gesture machine; the
 * keyboard moves the selected area with the arrow keys and deletes it with Delete.
 *
 * MF3 (dcm-5rhs.21): **New area** draws a rectangle or an ellipse (drag a box) or a polygon (tap its corners; tap the
 * first corner, Enter or Finish closes it) of the picked terrain, inserted on top of the paint order. On a selected
 * polygon or path, tapping a white handle picks that point (it turns gold): **Add point** puts a point halfway to the
 * next one (or on the longest side when none is picked), **Remove point** removes the picked one. A path or border has
 * a round width handle (and − / + buttons). Each is one undo step.
 */

type Area = CombatMapLayout["areas"][number];

/** The overlay's colours. */
const COLORS = {
  outline: "rgba(240,240,240,0.35)",
  selected: "#e3b45a",
  ghost: "rgba(227,180,90,0.9)",
  handle: "#fff6e0",
  handleEdge: "rgba(20,16,10,0.85)",
};

/** Moves and handles snap to quarter squares. */
const SNAP = 4;
const snap = (n: number) => Math.round(n * SNAP) / SNAP;
/** How close (CSS px) a press must come to a handle to grab it; a finger gets more room. */
const HANDLE_PX: Readonly<Record<PointerKind, number>> = { mouse: 10, pen: 12, touch: 22 };

const TERRAIN_SWATCH: Readonly<Partial<Record<CombatTerrain, string>>> = Object.fromEntries(PAINT_TERRAINS.map((p) => [p.terrain, p.swatch]));
/** How far the − / + width buttons change a width (squares). */
const WIDTH_STEP = 0.5;
/** How close (squares) a polygon tap must come to its first corner to close it. */
const CLOSE_TOLERANCE = 0.4;

// ---------------------------------------------------------------- the tool's own state (MF3)

type Pt = [number, number];

/**
 * What the Areas tool's map layer and its card share (MF3): the New area shape being drawn (null: select and edit), its
 * terrain and the polygon corners placed so far, and the point picked on the selected polygon or path. Outside the
 * editor's context (owned by the editor shell), as a small store both sides subscribe to.
 */
type AreaToolState = {
  mapId: string | null;
  drawing: NewAreaShape | null;
  terrain: CombatTerrain;
  corners: Pt[];
  picked: { areaId: string; index: number } | null;
};

const INITIAL_TOOL: AreaToolState = { mapId: null, drawing: null, terrain: "grass", corners: [], picked: null };

function createToolStore() {
  let state = INITIAL_TOOL;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(update: (s: AreaToolState) => AreaToolState) {
      const next = update(state);
      if (next === state) return;
      state = next;
      for (const l of listeners) l();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const toolStore = createToolStore();

/** The Areas tool's state for one map (another map's state reads as the initial one). */
function useAreaToolState(mapId: string): [AreaToolState, (update: (s: AreaToolState) => AreaToolState) => void] {
  const raw = useSyncExternalStore(toolStore.subscribe, toolStore.get, () => INITIAL_TOOL);
  const state = raw.mapId === mapId ? raw : { ...INITIAL_TOOL, terrain: raw.terrain, mapId };
  const set = useCallback(
    (update: (s: AreaToolState) => AreaToolState) => toolStore.set((s) => update(s.mapId === mapId ? s : { ...INITIAL_TOOL, terrain: s.terrain, mapId })),
    [mapId],
  );
  return [state, set];
}

// ---------------------------------------------------------------- optimistic updates

/** Rewrites the draft layout the editor holds for (campaign, map). */
function patchLayout(store: OptimisticLocalStore, campaignId: Id<"campaigns">, mapId: string, update: (layout: CombatMapLayout) => CombatMapLayout | null) {
  const key = draftKey(campaignId, mapId);
  const layout = store.getQuery(api.combatMaps.get, key);
  if (!layout) return;
  const next = update(layout);
  if (next !== null) store.setQuery(api.combatMaps.get, key, next);
}

/** One area edit applied to the cached draft layout (nothing when the area is not there). */
function patchAreas(store: OptimisticLocalStore, campaignId: Id<"campaigns">, mapId: string, call: Exclude<AreaCall, { fn: "resize" }>) {
  patchLayout(store, campaignId, mapId, (layout) => {
    const out = applyAreaCall(layout.areas, call, () => `optimistic:${layout.areas.length}`);
    return out === null ? null : { ...layout, areas: out.areas };
  });
}

/** A resize applied to the cached draft layout and wall list, as the server does it. */
function patchResize(store: OptimisticLocalStore, campaignId: Id<"campaigns">, mapId: string, sides: Resize) {
  const key = draftKey(campaignId, mapId);
  const layout = store.getQuery(api.combatMaps.get, key);
  const list = store.getQuery(api.combatMapWalls.list, key);
  if (!layout || layout.source === "image") return;
  const plan = planResize(layout.w, layout.h, sides, { objects: layout.objects, walls: list?.walls ?? [], areas: layout.areas });
  const cells = (["terrain", "block", "fog"] as const).flatMap((layer) =>
    resizeTiles(
      layout.cells.filter((t) => t.layer === layer),
      layout.w,
      layout.h,
      sides,
    ).map((t) => ({ layer, ...t })),
  );
  const textureCells = layout.textureCells ? resizeTiles(layout.textureCells, layout.w, layout.h, sides) : undefined;
  store.setQuery(api.combatMaps.get, key, {
    ...layout,
    w: plan.w,
    h: plan.h,
    areas: plan.areas.kept,
    objects: plan.objects.kept.map(({ row, x, y, points }) => ({ ...row, x, y, ...(points === undefined ? {} : { points }) })),
    cells,
    ...(textureCells === undefined ? {} : { textureCells }),
  });
  if (list) store.setQuery(api.combatMapWalls.list, key, { ...list, walls: plan.walls.kept.map(({ row, points }) => ({ ...row, points })) });
}

// ---------------------------------------------------------------- the history's executor

type Ids = { resolve: (id: string) => string; alias: (from: string, to: string) => void };
/** The layout and runs the GM's client holds before an intent runs (`use-edit-mutations.ts` `local`). */
type Local = { layout: CombatMapLayout | null; walls: readonly WallView[] | null };

/**
 * Runs one area intent on the server (the history's executor calls it for `op: "area"`). Returns the objects and runs
 * it removed (a crop), so the first edit's draft ids pair up (`pairDraftIds`).
 */
export function useAreaExecutor() {
  const move = useMutation(api.combatMapAreaEdit.move).withOptimisticUpdate((store, a) => patchAreas(store, a.campaignId, a.mapId, { fn: "move", areaId: a.areaId, dx: a.dx, dy: a.dy }));
  const moveVertex = useMutation(api.combatMapAreaEdit.moveVertex).withOptimisticUpdate((store, a) =>
    patchAreas(store, a.campaignId, a.mapId, { fn: "vertex", areaId: a.areaId, index: a.index, x: a.x, y: a.y }),
  );
  const setTerrain = useMutation(api.combatMapAreaEdit.setTerrain).withOptimisticUpdate((store, a) =>
    patchAreas(store, a.campaignId, a.mapId, { fn: "terrain", areaId: a.areaId, terrain: a.terrain }),
  );
  const setTexture = useMutation(api.combatMapAreaEdit.setTexture).withOptimisticUpdate((store, a) =>
    patchAreas(store, a.campaignId, a.mapId, { fn: "texture", areaId: a.areaId, texture: a.texture }),
  );
  const remove = useMutation(api.combatMapAreaEdit.remove).withOptimisticUpdate((store, a) => patchAreas(store, a.campaignId, a.mapId, { fn: "remove", areaId: a.areaId }));
  const insert = useMutation(api.combatMapAreaEdit.insert).withOptimisticUpdate((store, a) =>
    patchAreas(store, a.campaignId, a.mapId, { fn: "insert", area: { ...a.area, id: a.area.id ?? "" }, index: a.index }),
  );
  const insertVertex = useMutation(api.combatMapAreaEdit.insertVertex).withOptimisticUpdate((store, a) =>
    patchAreas(store, a.campaignId, a.mapId, { fn: "insertVertex", areaId: a.areaId, index: a.index, x: a.x, y: a.y }),
  );
  const removeVertex = useMutation(api.combatMapAreaEdit.removeVertex).withOptimisticUpdate((store, a) =>
    patchAreas(store, a.campaignId, a.mapId, { fn: "removeVertex", areaId: a.areaId, index: a.index }),
  );
  const setWidth = useMutation(api.combatMapAreaEdit.setWidth).withOptimisticUpdate((store, a) =>
    patchAreas(store, a.campaignId, a.mapId, { fn: "width", areaId: a.areaId, width: a.width }),
  );
  const resize = useMutation(api.combatMapAreaEdit.resize).withOptimisticUpdate((store, a) =>
    patchResize(store, a.campaignId, a.mapId, { left: a.left, top: a.top, right: a.right, bottom: a.bottom }),
  );

  return async (call: AreaCall, target: EditTarget, ids: Ids, before: Local): Promise<{ added: string[]; removed: string[] }> => {
    const campaignId = target.campaignId as Id<"campaigns">;
    const mapId = target.mapId;
    const none = { added: [], removed: [] };
    switch (call.fn) {
      case "move":
        await move({ campaignId, mapId, areaId: ids.resolve(call.areaId), dx: call.dx, dy: call.dy });
        return none;
      case "vertex":
        await moveVertex({ campaignId, mapId, areaId: ids.resolve(call.areaId), index: call.index, x: call.x, y: call.y });
        return none;
      case "terrain":
        await setTerrain({ campaignId, mapId, areaId: ids.resolve(call.areaId), terrain: call.terrain });
        return none;
      case "texture":
        await setTexture({ campaignId, mapId, areaId: ids.resolve(call.areaId), texture: call.texture });
        return none;
      case "remove":
        await remove({ campaignId, mapId, areaId: ids.resolve(call.areaId) });
        return none;
      case "insert": {
        // A new area (MF3) goes by a `new:` name until the server numbers it; an undone one keeps its old id.
        const resolved = ids.resolve(call.area.id);
        const { areaId } = await insert({ campaignId, mapId, area: { ...call.area, id: resolved.startsWith("new:") ? "" : resolved }, index: call.index });
        ids.alias(call.area.id, areaId);
        return none;
      }
      case "insertVertex":
        await insertVertex({ campaignId, mapId, areaId: ids.resolve(call.areaId), index: call.index, x: call.x, y: call.y });
        return none;
      case "removeVertex":
        await removeVertex({ campaignId, mapId, areaId: ids.resolve(call.areaId), index: call.index });
        return none;
      case "width":
        await setWidth({ campaignId, mapId, areaId: ids.resolve(call.areaId), width: call.width });
        return none;
      case "resize": {
        // What the crop removes, by the ids the editor holds (for pairing a first edit's draft ids).
        const plan = before.layout ? planResize(before.layout.w, before.layout.h, call.sides, { objects: before.layout.objects, walls: before.walls ?? [], areas: before.layout.areas }) : null;
        const result = await resize({ campaignId, mapId, ...call.sides });
        // MF3: what the cropped draft copies stood for, so undoing the crop re-creates them as those copies.
        for (const o of result.originals ?? []) recordOriginal(ids, o.id, o.original);
        return { added: [], removed: plan ? [...plan.objects.removed.map((o) => o._id), ...plan.walls.removed.map((w) => w._id)] : [] };
      }
    }
  };
}

// ---------------------------------------------------------------- recording steps

/** The area edits of one map, each recorded as one undo step (the executor is registered by `useEditMutations`). */
export function useAreaEdits(campaignId: Id<"campaigns">, mapId: Id<"combatMaps">) {
  const { setError } = useEditor();
  const history = useEditHistory({ campaignId, mapId });
  const layout = useQuery(api.combatMaps.get, draftKey(campaignId, mapId));
  const list = useQuery(api.combatMapWalls.list, draftKey(campaignId, mapId));
  return {
    layout,
    walls: list?.walls,
    resolve: history.resolve,
    /** Records and runs one step of area calls (nothing while the map or its walls are still loading). */
    perform(label: string, calls: readonly AreaCall[]): Promise<void> {
      if (!layout || !list || calls.length === 0) return Promise.resolve();
      setError(null);
      const intents: Intent[] = calls.map((call) => ({ op: "area", call }));
      return history.perform(stepOf(label, intents, snapshotOf(layout, list.walls), history.resolve)).catch((e: unknown) => setError(errorMessage(e)));
    },
  };
}

/** The selected area as it is on the map now (its history name resolved), or null. */
function selectedArea(areas: readonly Area[], areaId: string | null, resolve: (id: string) => string): (Area & { id: string }) | null {
  if (areaId === null) return null;
  const id = resolve(areaId);
  return (areas.find((a) => a.id === id) as (Area & { id: string }) | undefined) ?? null;
}

// ---------------------------------------------------------------- the editor layer's side

/** What the editor layer calls while the Areas tool is in use (as the Walls tool's `WallToolLayer`). */
export type AreaToolLayer = {
  press: (clientX: number, clientY: number, pointer: PointerKind) => SelectionItem | null;
  effect: (fx: GestureEffect) => boolean;
  key: (e: KeyboardEvent) => boolean;
  draw: (ctx: CanvasRenderingContext2D, cell: number, u: number) => void;
};

/** What a press grabbed: the area (a move), one of its handles, or its width handle (MF3). */
type Grab = { areaId: string; handle: number | "width" | null; to: { x: number; y: number } | null; from: { x: number; y: number } };

/** Traces an area's outline (backing-store `cell` px per square). */
function traceArea(ctx: CanvasRenderingContext2D, area: CombatArea, cell: number, w: number, h: number) {
  ctx.beginPath();
  switch (area.shape) {
    case "rect":
      ctx.rect((area.x ?? 0) * cell, (area.y ?? 0) * cell, (area.w ?? 0) * cell, (area.h ?? 0) * cell);
      break;
    case "ellipse":
      ctx.ellipse((area.x ?? 0) * cell, (area.y ?? 0) * cell, Math.max(0, area.rx ?? 0) * cell, Math.max(0, area.ry ?? 0) * cell, 0, 0, Math.PI * 2);
      break;
    case "poly":
    case "path":
      areaHandles(area).forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x * cell, y * cell) : ctx.lineTo(x * cell, y * cell)));
      if (area.shape === "poly") ctx.closePath();
      break;
    case "border": {
      const b = area.width ?? 1;
      ctx.rect(b * cell, b * cell, (w - 2 * b) * cell, (h - 2 * b) * cell);
      break;
    }
  }
}

/** The area as a drag in progress would leave it. */
function dragged(area: Area, g: Grab): Area {
  if (g.to === null) return area;
  if (g.handle === null) return movedArea(area, g.to.x - g.from.x, g.to.y - g.from.y);
  if (g.handle === "width") {
    const width = widthAt(area, g.to.x, g.to.y);
    return width === null ? area : (withWidth(area, snap(width)) ?? area);
  }
  return withHandleAt(area, g.handle, g.to.x, g.to.y) ?? area;
}

/** Draws a round handle (the width handle) or a square one, gold when picked. */
function drawHandle(ctx: CanvasRenderingContext2D, x: number, y: number, u: number, look: "square" | "round" | "picked") {
  const s = 4.5 * u;
  ctx.fillStyle = look === "picked" ? COLORS.selected : COLORS.handle;
  ctx.lineWidth = 1.5 * u;
  ctx.strokeStyle = COLORS.handleEdge;
  if (look === "round") {
    ctx.beginPath();
    ctx.arc(x, y, s, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    return;
  }
  ctx.fillRect(x - s, y - s, 2 * s, 2 * s);
  ctx.strokeRect(x - s, y - s, 2 * s, 2 * s);
}

type LayerArgs = {
  campaignId: Id<"campaigns">;
  layout: CombatMapLayout;
  /** CSS px per square at the current zoom. */
  pxPerSquare: number;
  toSquares: (clientX: number, clientY: number) => { x: number; y: number };
  /** Redraws the whole edit overlay (it calls `draw`). */
  redraw: () => void;
};

/** The Areas tool's pointer, keyboard and overlay handling for the editor layer. */
export function useAreaTool({ campaignId, layout, pxPerSquare, toSquares, redraw }: LayerArgs): AreaToolLayer {
  const editor = useEditor();
  const { setAreaId } = editor;
  const edits = useAreaEdits(campaignId, layout._id);
  const [tool, setTool] = useAreaToolState(layout._id);
  const grab = useRef<Grab | null>(null);
  /** The New area box being dragged (squares), drawn until the drag ends. */
  const box = useRef<{ x0: number; y0: number; x: number; y: number } | null>(null);
  const areas = layout.areas;
  const current = selectedArea(areas, editor.areaId, edits.resolve);
  const picked = current !== null && tool.picked !== null && edits.resolve(tool.picked.areaId) === current.id ? tool.picked.index : null;

  /** The press's area and what it grabbed: a handle of the selected area first, else the topmost area under it. */
  function press(clientX: number, clientY: number, pointer: PointerKind): SelectionItem | null {
    // Drawing a new area: a drag is a box and a tap a corner, never a grab.
    if (tool.drawing !== null) {
      grab.current = null;
      return null;
    }
    const p = toSquares(clientX, clientY);
    const tolerance = Math.max(0.15, HANDLE_PX[pointer] / Math.max(1, pxPerSquare));
    const wh = current ? widthHandle(current, layout.h) : null;
    const onWidth = wh !== null && Math.hypot(p.x - wh[0], p.y - wh[1]) <= tolerance;
    const handle: Grab["handle"] = onWidth ? "width" : current ? handleAt(current, p.x, p.y, tolerance) : null;
    const hit = handle !== null ? current : areaAt(areas, p.x, p.y, layout.w, layout.h);
    grab.current = hit ? { areaId: hit.id, handle, to: null, from: p } : null;
    // The gesture machine only needs to know something was hit (a drag, not a box); the grab says what.
    return hit ? { type: "object", id: `area:${hit.id}` } : null;
  }

  /** Records and runs one New area step and selects the area (MF3). */
  function addArea(area: CombatArea | null) {
    if (area === null) return;
    const ref = newRef();
    void edits.perform("New area", [{ fn: "insert", area: { ...area, id: ref }, index: areas.length }]);
    setAreaId(ref);
    setTool((s) => ({ ...s, drawing: null, corners: [], picked: null }));
  }

  /** A polygon corner placed at (x, y); a tap on the first corner closes the polygon (3 or more). */
  function placeCorner(x: number, y: number) {
    const at: Pt = [snap(x), snap(y)];
    const first = tool.corners[0];
    if (first && tool.corners.length >= MIN_VERTICES.poly && Math.hypot(at[0] - first[0], at[1] - first[1]) <= CLOSE_TOLERANCE) {
      addArea(areaFromPoints(tool.terrain, tool.corners));
      return;
    }
    if (tool.corners.length >= MAX_AREA_VERTICES) return;
    setTool((s) => ({ ...s, corners: [...s.corners, at] }));
  }

  function drawEffect(fx: GestureEffect): boolean {
    const shape = tool.drawing;
    if (shape === null) return false;
    if (fx.type === "box" && shape !== "poly") {
      const a = toSquares(fx.x0, fx.y0);
      const b = toSquares(fx.x, fx.y);
      box.current = fx.phase === "move" ? { x0: a.x, y0: a.y, x: b.x, y: b.y } : null;
      if (fx.phase === "end") addArea(areaFromBox(shape, tool.terrain, snap(a.x), snap(a.y), snap(b.x), snap(b.y)));
      redraw();
      return true;
    }
    if ((fx.type === "click" || fx.type === "longpress") && shape === "poly") {
      const p = toSquares(fx.x, fx.y);
      placeCorner(p.x, p.y);
      redraw();
      return true;
    }
    return fx.type === "box" || fx.type === "click" || fx.type === "longpress" || fx.type === "drag";
  }

  function finishDrag(g: Grab) {
    const area = areas.find((a) => a.id === g.areaId);
    if (!area || g.to === null) return;
    if (g.handle === "width") {
      const width = widthAt(area, g.to.x, g.to.y);
      const next = width === null ? null : snap(width);
      if (next !== null && next !== (area.width ?? DEFAULT_AREA_WIDTH)) void edits.perform("Area width", [{ fn: "width", areaId: g.areaId, width: next }]);
      return;
    }
    if (g.handle === null) {
      const dx = snap(g.to.x - g.from.x);
      const dy = snap(g.to.y - g.from.y);
      if (dx !== 0 || dy !== 0) void edits.perform("Move area", [{ fn: "move", areaId: g.areaId, dx, dy }]);
      return;
    }
    const was = areaHandles(area)[g.handle];
    const x = snap(g.to.x);
    const y = snap(g.to.y);
    if (was && (was[0] !== x || was[1] !== y)) void edits.perform("Reshape area", [{ fn: "vertex", areaId: g.areaId, index: g.handle, x, y }]);
  }

  function effect(fx: GestureEffect): boolean {
    if (drawEffect(fx)) return true;
    switch (fx.type) {
      case "click":
      case "longpress": {
        const p = toSquares(fx.x, fx.y);
        const g = grab.current;
        const id = g?.areaId ?? areaAt(areas, p.x, p.y, layout.w, layout.h)?.id ?? null;
        grab.current = null;
        setAreaId(id);
        // A tap on a polygon's or path's point picks it for Remove point / Add point (MF3).
        const area = id === null ? undefined : areas.find((a) => a.id === id);
        const pickable = g !== null && typeof g.handle === "number" && (area?.shape === "poly" || area?.shape === "path");
        setTool((s) => ({ ...s, picked: pickable && id !== null ? { areaId: id, index: g.handle as number } : null }));
        redraw();
        return true;
      }
      case "drag": {
        const g = grab.current;
        if (g === null) return true;
        if (fx.phase === "start") {
          setAreaId(g.areaId);
          const area = areas.find((a) => a.id === g.areaId);
          const pickable = typeof g.handle === "number" && (area?.shape === "poly" || area?.shape === "path");
          setTool((s) => ({ ...s, picked: pickable ? { areaId: g.areaId, index: g.handle as number } : null }));
        }
        else if (fx.phase === "move") {
          g.to = toSquares(fx.x, fx.y);
          redraw();
        } else {
          grab.current = null;
          if (fx.phase === "end") {
            g.to = toSquares(fx.x, fx.y);
            finishDrag(g);
          }
          redraw();
        }
        return true;
      }
      case "box":
        // An empty-map drag selects nothing here (areas are picked one at a time).
        return true;
      default:
        return false;
    }
  }

  function key(e: KeyboardEvent): boolean {
    if (tool.drawing !== null && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Drawing a new area (MF3): Enter closes a polygon, Backspace takes its last corner back, Esc stops.
      if (e.key === "Enter" && tool.drawing === "poly") addArea(areaFromPoints(tool.terrain, tool.corners));
      else if ((e.key === "Backspace" || e.key === "Delete") && tool.drawing === "poly") setTool((s) => ({ ...s, corners: s.corners.slice(0, -1) }));
      else if (e.key === "Escape") setTool((s) => ({ ...s, drawing: null, corners: [] }));
      else return false;
      e.preventDefault();
      redraw();
      return true;
    }
    if (current === null || e.ctrlKey || e.metaKey || e.altKey) return false;
    const step = e.shiftKey ? 1 / SNAP : 1;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const arrow = arrows[e.key];
    if (arrow && current.shape !== "border") void edits.perform("Move area", [{ fn: "move", areaId: current.id, dx: arrow[0], dy: arrow[1] }]);
    else if (e.key === "Delete" || e.key === "Backspace") {
      void edits.perform("Delete area", [{ fn: "remove", areaId: current.id }]);
      setAreaId(null);
    } else if (e.key === "Escape") setAreaId(null);
    else return false;
    e.preventDefault();
    return true;
  }

  const selectedId = current?.id ?? null;
  const { drawing, corners, terrain } = tool;
  const draw = useCallback(
    (ctx: CanvasRenderingContext2D, cell: number, u: number) => {
      // The New area being drawn (MF3): the dragged box's shape, or the polygon's corners so far.
      const b = box.current;
      const preview = drawing === "rect" || drawing === "ellipse" ? (b ? areaFromBox(drawing, terrain, b.x0, b.y0, b.x, b.y) : null) : null;
      if (preview !== null || (drawing === "poly" && corners.length > 0)) {
        ctx.save();
        ctx.setLineDash([8 * u, 6 * u]);
        ctx.lineWidth = 3 * u;
        ctx.strokeStyle = COLORS.ghost;
        if (preview !== null) traceArea(ctx, preview, cell, layout.w, layout.h);
        else {
          ctx.beginPath();
          corners.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x * cell, y * cell) : ctx.lineTo(x * cell, y * cell)));
        }
        ctx.stroke();
        ctx.setLineDash([]);
        corners.forEach(([x, y], i) => drawHandle(ctx, x * cell, y * cell, u, i === 0 && corners.length >= MIN_VERTICES.poly ? "picked" : "square"));
        ctx.restore();
      }
      ctx.save();
      ctx.lineWidth = 1.5 * u;
      ctx.setLineDash([4 * u, 4 * u]);
      ctx.strokeStyle = COLORS.outline;
      for (const a of areas) {
        if (typeof a.id !== "string" || a.id === selectedId) continue;
        traceArea(ctx, a, cell, layout.w, layout.h);
        ctx.stroke();
      }
      const chosen = areas.find((a) => a.id === selectedId);
      if (chosen) {
        const g = grab.current;
        const shown = g !== null && g.areaId === chosen.id ? dragged(chosen, g) : chosen;
        ctx.setLineDash(shown === chosen ? [] : [8 * u, 6 * u]);
        ctx.lineWidth = 3 * u;
        ctx.strokeStyle = shown === chosen ? COLORS.selected : COLORS.ghost;
        traceArea(ctx, shown, cell, layout.w, layout.h);
        ctx.stroke();
        ctx.setLineDash([]);
        areaHandles(shown).forEach(([x, y], i) => drawHandle(ctx, x * cell, y * cell, u, i === picked ? "picked" : "square"));
        const wh = widthHandle(shown, layout.h);
        if (wh) drawHandle(ctx, wh[0] * cell, wh[1] * cell, u, "round");
      }
      ctx.restore();
    },
    // `box` and `grab` are refs: a change to them redraws through `redraw`.
    [areas, selectedId, picked, layout.w, layout.h, drawing, corners, terrain],
  );

  return { press, effect, key, draw };
}

// ---------------------------------------------------------------- the Edit tools card

/** The terrain buttons of the selected area's card (every terrain an area can be). */
function TerrainButtons({ picked, onPick }: { picked: CombatTerrain | null; onPick: (terrain: CombatTerrain) => void }) {
  return (
    <div className="cm-ed-terrains" role="group" aria-label="Area terrain">
      {COMBAT_TERRAINS.map((terrain) => (
        <BrandButton key={terrain} type="button" variant="tool" size="sm" className="cm-ed-terrain" aria-pressed={picked === terrain} onClick={() => onPick(terrain)}>
          {TERRAIN_SWATCH[terrain] ? <span aria-hidden="true" className="cm-ed-swatch" style={{ background: TERRAIN_SWATCH[terrain] }} /> : null}
          {terrain}
        </BrandButton>
      ))}
    </div>
  );
}

/** The textures of a Sprites or Classic map (RB19) for the selected area, and "No texture". */
function TextureButtons({ textures, picked, onPick }: { textures: readonly TextureItem[]; picked: SpriteRef | null; onPick: (item: TextureItem | null) => void }) {
  return (
    <div className="cm-ed-sprites" role="group" aria-label="Area texture">
      <BrandButton type="button" variant="tool" size="sm" className="cm-ed-sprite" aria-pressed={picked === null} onClick={() => onPick(null)}>
        <span className="cm-ed-sprite-name">No texture</span>
      </BrandButton>
      {textures.map((item) => (
        <BrandButton
          key={item.key}
          type="button"
          variant="tool"
          size="sm"
          className="cm-ed-sprite"
          aria-pressed={picked !== null && sameRef(picked, item.ref)}
          title={`${item.name} · ${item.terrain}`}
          onClick={() => onPick(item)}
        >
          {item.thumb ? (
            // eslint-disable-next-line @next/next/no-img-element -- a cut sprite (static /sprite-packs file or the GM's upload), drawn at thumbnail size
            <img className="cm-ed-thumb" src={item.thumb} alt="" width={40} height={40} loading="lazy" decoding="async" />
          ) : (
            <span aria-hidden="true" className="cm-ed-thumb cm-ed-thumb-missing" />
          )}
          <span className="cm-ed-sprite-name">{item.name}</span>
        </BrandButton>
      ))}
    </div>
  );
}

const NO_TEXTURES: readonly TextureItem[] = [];

/**
 * The textures an area may draw (RB19, answer E6): a Sprites map's palette; on a Classic map the same built-in
 * textures (the setting the map would draw in, and common) plus the campaign's uploaded ones, read from
 * `combatMapStyle.spriteSources` (the draft's, labelled for the GM). None on an uploaded-image map.
 */
function useAreaTextures(campaignId: Id<"campaigns">, layout: CombatMapLayout, sprites: SpriteEditing): readonly TextureItem[] {
  const classic = layout.source !== "image" && !sprites.active;
  const sources = useQuery(api.combatMapStyle.spriteSources, classic ? draftKey(campaignId, layout._id) : "skip");
  const folder = classic ? paintSetting(layout) : "";
  return useMemo(() => {
    if (sprites.active) return sprites.palette.textures;
    if (!classic) return NO_TEXTURES;
    return spritePalette(folder, sources?.view === "gm" ? sources.sprites : []).textures;
  }, [sprites, classic, folder, sources]);
}

/** New area (MF3): the shape to draw, its terrain, and for a polygon Finish / Cancel. */
function NewAreaCard({ mapId, onFinish }: { mapId: string; onFinish: (area: CombatArea | null) => void }) {
  const [tool, setTool] = useAreaToolState(mapId);
  const shapes: { shape: NewAreaShape; label: string }[] = [
    { shape: "rect", label: "Rectangle" },
    { shape: "ellipse", label: "Ellipse" },
    { shape: "poly", label: "Polygon" },
  ];
  const hint =
    tool.drawing === "poly"
      ? `Tap each corner (${tool.corners.length} so far) · tap the first corner, press Enter or Finish to close it · Backspace takes a corner back.`
      : tool.drawing !== null
        ? "Drag across the map to draw it · Esc stops."
        : null;
  return (
    <div className="cm-ed-obj" role="group" aria-label="New area" data-testid="combat-area-new">
      <span className="cm-lbl">New area</span>
      <div className="cm-ed-row" role="group" aria-label="New area shape">
        {shapes.map(({ shape, label }) => (
          <BrandButton
            key={shape}
            type="button"
            variant="tool"
            size="sm"
            aria-pressed={tool.drawing === shape}
            onClick={() => setTool((s) => ({ ...s, drawing: s.drawing === shape ? null : shape, corners: [], picked: null }))}
          >
            {label}
          </BrandButton>
        ))}
      </div>
      {tool.drawing !== null ? (
        <>
          <span className="cm-muted cm-ed-note">{hint}</span>
          <span className="cm-lbl">Terrain</span>
          <TerrainButtons picked={tool.terrain} onPick={(terrain) => setTool((s) => ({ ...s, terrain }))} />
          <div className="cm-ed-row">
            {tool.drawing === "poly" ? (
              <BrandButton type="button" variant="confirm" size="sm" disabled={tool.corners.length < MIN_VERTICES.poly} onClick={() => onFinish(areaFromPoints(tool.terrain, tool.corners))}>
                Finish
              </BrandButton>
            ) : null}
            <BrandButton type="button" variant="cancel" size="sm" onClick={() => setTool((s) => ({ ...s, drawing: null, corners: [] }))}>
              Cancel
            </BrandButton>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** The Areas tool's options in the Edit tools card: how to use it, and the selected area's card. */
export function AreaToolOptions({ campaignId, layout }: { campaignId: Id<"campaigns">; layout: CombatMapLayout }) {
  const editor = useEditor();
  const edits = useAreaEdits(campaignId, layout._id);
  const sprites = useSpriteEditing(campaignId, layout);
  const textures = useAreaTextures(campaignId, layout, sprites);
  // Sprites and Classic maps draw an area's texture (RB19); an uploaded-image map has no textures.
  const textured = layout.source !== "image";
  const [tool, setTool] = useAreaToolState(layout._id);
  const area = useMemo(() => selectedArea(layout.areas, editor.areaId, edits.resolve), [layout.areas, editor.areaId, edits.resolve]);
  const editable = layout.areas.some((a) => typeof a.id === "string" && a.id !== "");
  const picked = area !== null && tool.picked !== null && edits.resolve(tool.picked.areaId) === area.id ? tool.picked.index : null;
  const pointed = area !== null && (area.shape === "poly" || area.shape === "path") ? area : null;
  const widened = area !== null && (area.shape === "path" || area.shape === "border") ? area : null;
  const width = widened?.width ?? DEFAULT_AREA_WIDTH;

  function finishNew(next: CombatArea | null) {
    if (next === null) return;
    const ref = newRef();
    void edits.perform("New area", [{ fn: "insert", area: { ...next, id: ref }, index: layout.areas.length }]);
    editor.setAreaId(ref);
    setTool((s) => ({ ...s, drawing: null, corners: [], picked: null }));
  }

  return (
    <div className="cm-ed-sub" data-testid="combat-area-tools">
      <span className="cm-muted cm-ed-note">
        {editable
          ? "Tap an area to select it · drag it to move it · drag a white handle to reshape it · arrow keys nudge it · Delete removes it."
          : "This map has no terrain areas yet: draw one with New area."}
      </span>
      <NewAreaCard mapId={layout._id} onFinish={finishNew} />
      {area && tool.drawing === null ? (
        <div className="cm-ed-obj" role="group" aria-label={`Selected area: ${AREA_SHAPE_LABEL[area.shape]}, ${area.terrain}`} data-testid="combat-area-panel">
          <strong className="cm-ed-obj-name">
            {AREA_SHAPE_LABEL[area.shape]} · {area.terrain}
          </strong>
          <span className="cm-lbl">Terrain</span>
          <TerrainButtons
            picked={area.texture === undefined || !textured ? area.terrain : null}
            onPick={(terrain) => {
              // A plain terrain replaces the texture (as with the Terrain brush); both are one step.
              const calls: AreaCall[] = [];
              if (terrain !== area.terrain) calls.push({ fn: "terrain", areaId: area.id, terrain });
              if (area.texture !== undefined) calls.push({ fn: "texture", areaId: area.id, texture: null });
              void edits.perform("Area terrain", calls);
            }}
          />
          {textured ? (
            <>
              <span className="cm-lbl">Texture</span>
              <TextureButtons
                textures={textures}
                picked={area.texture ?? null}
                onPick={(item) => {
                  if (item === null) {
                    if (area.texture !== undefined) void edits.perform("Area texture", [{ fn: "texture", areaId: area.id, texture: null }]);
                    return;
                  }
                  // A texture brings its terrain class, so vision and Classic stay right.
                  const calls: AreaCall[] = [{ fn: "texture", areaId: area.id, texture: item.ref }];
                  if (item.terrain !== area.terrain) calls.push({ fn: "terrain", areaId: area.id, terrain: item.terrain });
                  void edits.perform("Area texture", calls);
                }}
              />
            </>
          ) : null}
          {pointed ? (
            <>
              <span className="cm-lbl">Points</span>
              <span className="cm-muted cm-ed-note">
                {picked === null ? "Tap a white handle to pick a point." : `Point ${picked + 1} of ${(pointed.points ?? []).length} picked.`}
              </span>
              <div className="cm-ed-row" role="group" aria-label="Area points">
                <BrandButton
                  type="button"
                  variant="neutral"
                  size="sm"
                  disabled={(pointed.points ?? []).length >= MAX_AREA_VERTICES}
                  onClick={() => {
                    const at = vertexInsertion(pointed, picked);
                    if (at === null) return;
                    void edits.perform("Add point", [{ fn: "insertVertex", areaId: pointed.id, index: at.index, x: snap(at.x), y: snap(at.y) }]);
                    setTool((s) => ({ ...s, picked: { areaId: pointed.id, index: at.index } }));
                  }}
                >
                  Add point
                </BrandButton>
                <BrandButton
                  type="button"
                  variant="neutral"
                  size="sm"
                  disabled={picked === null || (pointed.points ?? []).length <= MIN_VERTICES[pointed.shape as "poly" | "path"]}
                  onClick={() => {
                    if (picked === null) return;
                    void edits.perform("Remove point", [{ fn: "removeVertex", areaId: pointed.id, index: picked }]);
                    setTool((s) => ({ ...s, picked: null }));
                  }}
                >
                  Remove point
                </BrandButton>
              </div>
            </>
          ) : null}
          {widened ? (
            <>
              <span className="cm-lbl">Width</span>
              <div className="cm-ed-row" role="group" aria-label="Area width">
                <BrandButton
                  type="button"
                  variant="neutral"
                  size="sm"
                  aria-label="Narrower"
                  disabled={width - WIDTH_STEP < MIN_AREA_WIDTH}
                  onClick={() => void edits.perform("Area width", [{ fn: "width", areaId: widened.id, width: width - WIDTH_STEP }])}
                >
                  −
                </BrandButton>
                <span className="cm-muted" data-testid="combat-area-width">
                  {width} {width === 1 ? "square" : "squares"}
                </span>
                <BrandButton
                  type="button"
                  variant="neutral"
                  size="sm"
                  aria-label="Wider"
                  disabled={width + WIDTH_STEP > MAX_AREA_WIDTH}
                  onClick={() => void edits.perform("Area width", [{ fn: "width", areaId: widened.id, width: width + WIDTH_STEP }])}
                >
                  +
                </BrandButton>
              </div>
              <span className="cm-muted cm-ed-note">Or drag the round handle.</span>
            </>
          ) : null}
          <div className="cm-ed-row">
            <BrandButton type="button" variant="cancel" size="sm" onClick={() => editor.setAreaId(null)}>
              Done
            </BrandButton>
            <BrandButton
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                void edits.perform("Delete area", [{ fn: "remove", areaId: area.id }]);
                editor.setAreaId(null);
              }}
            >
              Delete area
            </BrandButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}
