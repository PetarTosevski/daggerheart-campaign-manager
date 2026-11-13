"use client";

import { useMutation, useQuery } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import { useCallback, useMemo, useRef } from "react";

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
  areaHandles,
  AREA_SHAPE_LABEL,
  handleAt,
  movedArea,
  planResize,
  resizeTiles,
  withHandleAt,
  type AreaCall,
  type Resize,
} from "./area-model";
import { PAINT_TERRAINS, sameRef } from "./edit-model";
import { useEditHistory, useEditor, type EditTarget } from "./editor-state";
import { snapshotOf, stepOf, type Intent } from "./history";
import type { GestureEffect, PointerKind, SelectionItem } from "./selection";
import type { TextureItem } from "./sprite-palette";
import { draftKey } from "./use-edit-mutations";
import { useSpriteEditing } from "./use-sprite-editing";

/**
 * The Areas tool (plan map-editor ME10): select one of a generated map's terrain areas, drag it to move it, drag a
 * white handle to reshape it (a rectangle's corners, an ellipse's radii, a polygon's or path's points), change its
 * terrain or texture, delete it. Every edit is one intent on one area id (`convex/combatMapAreaEdit.ts`, rules in
 * `area-model.ts`), applied optimistically to the draft the editor shows, and one undo step through the shared
 * history (`history.ts` undoes it with `areaInverse`). Mouse, pen and touch go through ME6's gesture machine; the
 * keyboard moves the selected area with the arrow keys and deletes it with Delete.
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
        const { areaId } = await insert({ campaignId, mapId, area: { ...call.area, id: ids.resolve(call.area.id) }, index: call.index });
        ids.alias(call.area.id, areaId);
        return none;
      }
      case "resize": {
        // What the crop removes, by the ids the editor holds (for pairing a first edit's draft ids).
        const plan = before.layout ? planResize(before.layout.w, before.layout.h, call.sides, { objects: before.layout.objects, walls: before.walls ?? [], areas: before.layout.areas }) : null;
        await resize({ campaignId, mapId, ...call.sides });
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

type Grab = { areaId: string; handle: number | null; to: { x: number; y: number } | null; from: { x: number; y: number } };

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
  return withHandleAt(area, g.handle, g.to.x, g.to.y) ?? area;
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
  const grab = useRef<Grab | null>(null);
  const areas = layout.areas;
  const current = selectedArea(areas, editor.areaId, edits.resolve);

  /** The press's area and what it grabbed: a handle of the selected area first, else the topmost area under it. */
  function press(clientX: number, clientY: number, pointer: PointerKind): SelectionItem | null {
    const p = toSquares(clientX, clientY);
    const tolerance = Math.max(0.15, HANDLE_PX[pointer] / Math.max(1, pxPerSquare));
    const handle = current ? handleAt(current, p.x, p.y, tolerance) : null;
    const hit = handle !== null ? current : areaAt(areas, p.x, p.y, layout.w, layout.h);
    grab.current = hit ? { areaId: hit.id, handle, to: null, from: p } : null;
    // The gesture machine only needs to know something was hit (a drag, not a box); the grab says what.
    return hit ? { type: "object", id: `area:${hit.id}` } : null;
  }

  function finishDrag(g: Grab) {
    const area = areas.find((a) => a.id === g.areaId);
    if (!area || g.to === null) return;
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
    switch (fx.type) {
      case "click":
      case "longpress": {
        const p = toSquares(fx.x, fx.y);
        const id = grab.current?.areaId ?? areaAt(areas, p.x, p.y, layout.w, layout.h)?.id ?? null;
        grab.current = null;
        setAreaId(id);
        redraw();
        return true;
      }
      case "drag": {
        const g = grab.current;
        if (g === null) return true;
        if (fx.phase === "start") setAreaId(g.areaId);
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
  const draw = useCallback(
    (ctx: CanvasRenderingContext2D, cell: number, u: number) => {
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
        for (const [x, y] of areaHandles(shown)) {
          const s = 4.5 * u;
          ctx.fillStyle = COLORS.handle;
          ctx.fillRect(x * cell - s, y * cell - s, 2 * s, 2 * s);
          ctx.lineWidth = 1.5 * u;
          ctx.strokeStyle = COLORS.handleEdge;
          ctx.strokeRect(x * cell - s, y * cell - s, 2 * s, 2 * s);
        }
      }
      ctx.restore();
    },
    [areas, selectedId, layout.w, layout.h],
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

/** The textures of a Sprites map for the selected area, and "No texture". */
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

/** The Areas tool's options in the Edit tools card: how to use it, and the selected area's card. */
export function AreaToolOptions({ campaignId, layout }: { campaignId: Id<"campaigns">; layout: CombatMapLayout }) {
  const editor = useEditor();
  const edits = useAreaEdits(campaignId, layout._id);
  const sprites = useSpriteEditing(campaignId, layout);
  const area = useMemo(() => selectedArea(layout.areas, editor.areaId, edits.resolve), [layout.areas, editor.areaId, edits.resolve]);
  const editable = layout.areas.some((a) => typeof a.id === "string" && a.id !== "");
  return (
    <div className="cm-ed-sub" data-testid="combat-area-tools">
      <span className="cm-muted cm-ed-note">
        {editable
          ? "Tap an area to select it · drag it to move it · drag a white handle to reshape it · arrow keys nudge it · Delete removes it."
          : "This map has no generated terrain areas to edit."}
      </span>
      {area ? (
        <div className="cm-ed-obj" role="group" aria-label={`Selected area: ${AREA_SHAPE_LABEL[area.shape]}, ${area.terrain}`} data-testid="combat-area-panel">
          <strong className="cm-ed-obj-name">
            {AREA_SHAPE_LABEL[area.shape]} · {area.terrain}
          </strong>
          <span className="cm-lbl">Terrain</span>
          <TerrainButtons
            picked={area.texture === undefined || !sprites.active ? area.terrain : null}
            onPick={(terrain) => {
              // A plain terrain replaces the texture (as with the Terrain brush); both are one step.
              const calls: AreaCall[] = [];
              if (terrain !== area.terrain) calls.push({ fn: "terrain", areaId: area.id, terrain });
              if (area.texture !== undefined) calls.push({ fn: "texture", areaId: area.id, texture: null });
              void edits.perform("Area terrain", calls);
            }}
          />
          {sprites.active ? (
            <>
              <span className="cm-lbl">Texture</span>
              <TextureButtons
                textures={sprites.palette.textures}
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
