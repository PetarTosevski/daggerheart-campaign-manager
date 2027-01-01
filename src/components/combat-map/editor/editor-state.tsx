"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

import type { Terrain } from "@/lib/domain/combat-map/spec";
import type { FurnishRoom } from "@/lib/combat-map/furnish";
import type { SpriteRef } from "../../../../convex/lib/validators/combatMaps";

import type { Brush, PaintMode, PlaceableKind } from "./edit-core";
import { addAlias, createHistoryRunner, createHistoryStore, EMPTY_HISTORY, forMap, pushStep, resolveId, resetHistory, type HistoryState, type Intent, type ObjectSpec, type Step, type WallSpec } from "./history";
import { EMPTY_SELECTION, type Selection } from "./selection";
import { INITIAL_WALL_TOOL, type WallToolState } from "./wall-model";

/** The board's edit tools: move the view, select, paint terrain, place objects, paint sight blockers, erase painted
 * terrain, clear sight blockers (two tools, user 2026-10-20). Select (ME6) picks objects and wall runs. Walls (ME8)
 * draws and edits wall runs, on painted and image maps alike. Areas (ME10) selects, moves, reshapes, repaints and
 * deletes a generated map's terrain areas (painted maps only). Furnish (ME11) picks a room and lets Claude furnish it. */
export type EditTool = "pan" | "select" | "terrain" | "object" | "block" | "eraseTerrain" | "eraseBlock" | "wall" | "area" | "furnish";

/**
 * Tools for a painted map only: an uploaded image has no terrain or areas, and the server furnishes painted maps only.
 * Objects are drawn on an image too (UL2), so their tool works there.
 */
const PAINTED_MAP_TOOLS: ReadonlySet<EditTool> = new Set<EditTool>(["terrain", "eraseTerrain", "area", "furnish"]);

/** The tool in effect on a map: a painted-map tool on an image map falls back to moving the view. */
export function toolFor(tool: EditTool, isImage: boolean): EditTool {
  return isImage && PAINTED_MAP_TOOLS.has(tool) ? "pan" : tool;
}

/** Where an edit goes: the campaign and the published map's id (the server writes it to the map's draft, ME5). */
export type EditTarget = { campaignId: string; mapId: string };

/** Runs one intent on the server (`use-edit-mutations.ts`), as `history.ts`'s `Executor` plus the target. */
export type TargetExecutor = (intent: Intent, ids: { resolve: (id: string) => string; alias: (from: string, to: string) => void }, target: EditTarget) => Promise<void>;

/** Copied objects and runs (Ctrl + C), positions as on the map; pasting puts them back offset (`use-edit-mutations`). */
export type Clipboard = { objects: ObjectSpec[]; walls: WallSpec[] };

export type EditorState = {
  tool: EditTool;
  terrain: Terrain;
  brush: Brush;
  /** Terrain tools (ME9): brush footprint, shape, and the polygon or line being drawn. */
  paintMode: PaintMode;
  kind: PlaceableKind;
  /** Sprites style (P9): the object sprite to place; null = the picker's first sprite. */
  sprite: SpriteRef | null;
  /** Sprites style (P9): the texture to paint; null = paint `terrain` (a terrain without a texture). */
  texture: SpriteRef | null;
  /** The selected objects and wall runs (history names; `visibleSelection` resolves them). */
  selection: Selection;
  clipboard: Clipboard | null;
  /** The wall tool's mode, kind, style, snap and the run being drawn (ME8, `wall-model.ts`). */
  wall: WallToolState;
  /** The Areas tool's selected terrain area (its stable id, a history name; ME10). */
  areaId: string | null;
  /** The Furnish tool's room (ME11): a dragged rectangle, a closed wall run or an area, as a polygon. */
  furnishRoom: FurnishRoom | null;
  /** The last failed edit's message, shown in the Edit tools card. */
  error: string | null;
};

type EditorContextValue = EditorState & {
  setTool: (tool: EditTool) => void;
  setTerrain: (terrain: Terrain) => void;
  setBrush: (brush: Brush) => void;
  setPaintMode: (mode: PaintMode | ((current: PaintMode) => PaintMode)) => void;
  setKind: (kind: PlaceableKind) => void;
  setSprite: (sprite: SpriteRef) => void;
  /** Picks a texture to paint, or null to paint the plain `terrain`. */
  setTexture: (texture: SpriteRef | null) => void;
  select: (selection: Selection | ((current: Selection) => Selection)) => void;
  setClipboard: (clipboard: Clipboard | null) => void;
  setWall: (update: (current: WallToolState) => WallToolState) => void;
  setAreaId: (areaId: string | null) => void;
  setFurnishRoom: (room: FurnishRoom | null) => void;
  setError: (message: string | null) => void;
};

const EditorContext = createContext<EditorContextValue | null>(null);

/** The history shared by the panel (Undo / Redo buttons, draft bar) and the map layer (shortcuts). */
type HistoryContextValue = {
  store: ReturnType<typeof createHistoryStore>;
  runner: ReturnType<typeof createHistoryRunner>;
  /** Sets the target the runner's undo and redo act on (before each perform / undo / redo). */
  setTarget: (target: EditTarget) => void;
  /** Sets what runs an intent on the server; registered by the editor's hooks (`useRegisterExecutor`). */
  setExec: (exec: TargetExecutor) => void;
};

const HistoryContext = createContext<HistoryContextValue | null>(null);

/**
 * Holds the editor's tool, brush, terrain, object kind, selection, clipboard and undo history for the panel and the
 * map layer. Light on purpose: the page mounts it around everything, while the editor itself loads with Edit (NB3), so
 * the mutations register their executor from the editor's hooks (`useRegisterExecutor`).
 */
export function EditorStateProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<EditorState>({
    tool: "pan",
    terrain: "stone",
    brush: 1,
    paintMode: { brushKind: "square", shape: "brush", points: [] },
    kind: "tree",
    sprite: null,
    texture: null,
    selection: EMPTY_SELECTION,
    clipboard: null,
    wall: INITIAL_WALL_TOOL,
    areaId: null,
    furnishRoom: null,
    error: null,
  });
  const [history] = useState<HistoryContextValue>(() => {
    const store = createHistoryStore();
    let target: EditTarget | null = null;
    let exec: TargetExecutor | null = null;
    const runner = createHistoryRunner(store, (intent, ids) => {
      if (target === null || exec === null) return Promise.reject(new Error("The map editor is not open."));
      return exec(intent, ids, target);
    });
    return {
      store,
      runner,
      setTarget: (next) => {
        target = next;
      },
      setExec: (next) => {
        exec = next;
      },
    };
  });
  const value = useMemo<EditorContextValue>(
    () => ({
      ...state,
      // Picking a tool keeps the selection (Figma), but drops a stale error.
      // A polygon or line half drawn is dropped with its tool (ME9).
      setTool: (tool) => setState((s) => ({ ...s, tool, error: null, paintMode: s.tool === tool ? s.paintMode : { ...s.paintMode, points: [] } })),
      // A plain terrain replaces the picked texture (Sprites style).
      setTerrain: (terrain) => setState((s) => ({ ...s, terrain, texture: null })),
      setBrush: (brush) => setState((s) => ({ ...s, brush })),
      setPaintMode: (mode) => setState((s) => ({ ...s, paintMode: typeof mode === "function" ? mode(s.paintMode) : mode })),
      setKind: (kind) => setState((s) => ({ ...s, kind })),
      setSprite: (sprite) => setState((s) => ({ ...s, sprite })),
      setTexture: (texture) => setState((s) => ({ ...s, texture })),
      select: (selection) => setState((s) => ({ ...s, selection: typeof selection === "function" ? selection(s.selection) : selection })),
      setClipboard: (clipboard) => setState((s) => ({ ...s, clipboard })),
      setWall: (update) => setState((s) => ({ ...s, wall: update(s.wall) })),
      setAreaId: (areaId) => setState((s) => ({ ...s, areaId })),
      setFurnishRoom: (furnishRoom) => setState((s) => ({ ...s, furnishRoom })),
      setError: (error) => setState((s) => ({ ...s, error })),
    }),
    [state],
  );
  return (
    <HistoryContext.Provider value={history}>
      <EditorContext.Provider value={value}>{children}</EditorContext.Provider>
    </HistoryContext.Provider>
  );
}

export function useEditor(): EditorContextValue {
  const value = useContext(EditorContext);
  if (value === null) throw new Error("useEditor() is only available inside EditorProvider.");
  return value;
}

/**
 * Hands the history the latest executor (its mutations are new functions each render). The panel and the map layer
 * both register; either one runs the same mutations.
 */
export function useRegisterExecutor(exec: TargetExecutor): void {
  const ctx = useContext(HistoryContext);
  if (ctx === null) throw new Error("useRegisterExecutor() is only available inside EditorProvider.");
  const { setExec } = ctx;
  useLayoutEffect(() => {
    setExec(exec);
  });
}

/** The undo history of one map: its state, and perform / undo / redo / reset bound to the map. */
export type EditHistory = {
  canUndo: boolean;
  canRedo: boolean;
  /** The step Undo would take back, for its label. */
  undoLabel: string | null;
  redoLabel: string | null;
  /** Shown after an edit that cannot be undone cleared the history. */
  notice: string | null;
  /** The id a history name stands for now. */
  resolve: (id: string) => string;
  perform: (step: Step) => Promise<void>;
  /**
   * Records a step the server already carried out (ME11: a furnishing written in one mutation), with the ids its
   * history names now stand for, without running it again.
   */
  record: (step: Step, aliases: readonly (readonly [string, string])[]) => void;
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
  /** Ends the history (Publish, Discard). */
  reset: () => void;
  /** Resolves once every edit in flight has settled. */
  settled: () => Promise<void>;
};

export function useEditHistory(target: EditTarget): EditHistory {
  const ctx = useContext(HistoryContext);
  if (ctx === null) throw new Error("useEditHistory() is only available inside EditorProvider.");
  const { store, runner, setTarget } = ctx;
  const raw = useSyncExternalStore(store.subscribe, store.get, () => EMPTY_HISTORY);
  // Another map's history reads as empty (it is replaced on this map's first edit).
  const state: HistoryState = forMap(raw, target.mapId);
  const { campaignId, mapId } = target;
  return useMemo<EditHistory>(() => {
    const bind = () => {
      setTarget({ campaignId, mapId });
      store.set((s) => forMap(s, mapId));
    };
    return {
      canUndo: state.past.length > 0,
      canRedo: state.future.length > 0,
      undoLabel: state.past.at(-1)?.label ?? null,
      redoLabel: state.future.at(-1)?.label ?? null,
      notice: state.notice,
      resolve: (id) => resolveId(state.aliases, id),
      perform: (step) => {
        bind();
        return runner.perform(mapId, step);
      },
      record: (step, aliases) => {
        bind();
        store.set((s) => aliases.reduce((acc, [from, to]) => addAlias(acc, from, to), pushStep(s, mapId, step)));
      },
      undo: () => {
        bind();
        return runner.undo();
      },
      redo: () => {
        bind();
        return runner.redo();
      },
      reset: () => store.set(() => resetHistory(mapId)),
      settled: runner.settled,
    };
  }, [setTarget, store, runner, state, campaignId, mapId]);
}
