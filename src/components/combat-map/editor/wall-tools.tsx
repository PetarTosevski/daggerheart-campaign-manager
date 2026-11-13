"use client";

import { useMutation, useQuery } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import { paintWalls, type WallLook } from "@/lib/combat-map/walls-painter";
import type { WallView } from "../../../../convex/lib/combatMapWalls";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { CombatMapLayout } from "../../../../convex/combatMaps";
import { useEditHistory, useEditor } from "./editor-state";
import { isOptimisticId, newRef, type Step } from "./history";
import { selectedIds, wallAt, type GestureEffect, type PointerKind, type Selection, type SelectionItem } from "./selection";
import { draftKey } from "./use-edit-mutations";
import {
  cancelRun,
  drawnPoints,
  finishRun,
  isOpenable,
  markerPoint,
  openingPreview,
  pickTolerance,
  placeWallPoint,
  popCorner,
  reduceWallEffect,
  snapOn,
  splitStep,
  updateStep,
  wallPress,
  wallSnapshot,
  WALL_KIND_LABEL,
  WALL_KIND_ORDER,
  WALL_STYLE_OPTIONS,
  type Pt,
  type VertexGrab,
  type WallEnv,
  type WallMode,
} from "./wall-model";

/**
 * The wall tools (plan map-editor ME8): drawing runs, doors and windows put into a wall, vertex drags and splits
 * (`wall-model.ts` holds the rules), the Walls tool's options and the selected walls' card in the Edit tools card,
 * and the overlay the editor layer draws while the tool is in use. Every edit is one undo step through the shared
 * history (`history.ts`); opening and closing a door and revealing a secret door are live play, not edits (ME5), so
 * they are not undone.
 */

/** The overlay's colours. */
const COLORS = {
  corner: "#e3b45a",
  cornerEdge: "rgba(20,16,10,0.85)",
  hover: "rgba(227,180,90,0.95)",
  handle: "#fff6e0",
  marker: "#e05a4a",
  ghost: "rgba(227,180,90,0.9)",
  door: "rgba(227,140,60,0.95)",
  window: "rgba(120,200,255,0.95)",
};

// ---------------------------------------------------------------- optimistic updates of live door state

/** Rewrites one run in every cached wall list holding it (the published and the draft lists alike). */
function patchWall(store: OptimisticLocalStore, wallId: string, update: (w: WallView) => WallView) {
  for (const { args, value } of store.getAllQueries(api.combatMapWalls.list)) {
    if (!value || !value.walls.some((w) => w._id === wallId)) continue;
    store.setQuery(api.combatMapWalls.list, args, { ...value, walls: value.walls.map((w) => (w._id === wallId ? update(w) : w)) });
  }
}

const withoutOpen = ({ open, ...rest }: WallView): WallView => {
  void open;
  return rest;
};

/**
 * The wall edits of one map: `perform` records a step in the shared history (the executor is registered by
 * `useEditMutations`, which the card and the layer both call), and the live door switches (`toggleDoor`,
 * `setRevealed`), each with an optimistic update.
 */
export function useWallEdits(campaignId: Id<"campaigns">, mapId: Id<"combatMaps">) {
  const { setError } = useEditor();
  const history = useEditHistory({ campaignId, mapId });
  const layout = useQuery(api.combatMaps.get, draftKey(campaignId, mapId));
  const list = useQuery(api.combatMapWalls.list, draftKey(campaignId, mapId));
  const walls = useMemo(() => list?.walls ?? [], [list]);
  const fail = (e: unknown) => setError(errorMessage(e));
  const toggleDoor = useMutation(api.combatVision.toggleDoor).withOptimisticUpdate((store, { objectId, open }) =>
    patchWall(store, objectId, (w) => (open ? { ...w, open: true } : withoutOpen(w))),
  );
  const setRevealed = useMutation(api.combatMapWalls.setRevealed).withOptimisticUpdate((store, { wallId, revealed }) =>
    patchWall(store, wallId, (w) => {
      const { revealed: was, ...rest } = withoutOpen(w);
      void was;
      return revealed ? { ...rest, revealed: true } : rest;
    }),
  );

  return {
    walls,
    snapshot: () => wallSnapshot(layout?.w ?? 0, layout?.h ?? 0, walls),
    /** Records and runs one step; resolves once it has settled (a refusal lands in the error line). */
    perform(step: Step | null): Promise<void> {
      if (step === null || step.items.length === 0 || !layout) return Promise.resolve();
      setError(null);
      return history.perform(step).catch(fail);
    },
    /** Opens or closes a door in a wall (live play: players see it at once on the published map). */
    setOpen(wallId: string, open: boolean) {
      if (isOptimisticId(wallId)) return;
      setError(null);
      toggleDoor({ campaignId, objectId: wallId, open }).catch(fail);
    },
    /** Reveals a secret door to players, or hides it again (live play). */
    setRevealed(wallId: string, revealed: boolean) {
      if (isOptimisticId(wallId)) return;
      setError(null);
      setRevealed({ campaignId, wallId, revealed }).catch(fail);
    },
  };
}

// ---------------------------------------------------------------- the editor layer's side

/** What the editor layer calls while the Walls tool is in use. */
export type WallToolLayer = {
  /** A press: what it hits (Edit points: a vertex of a selected run or a run), for the gesture machine. */
  press: (clientX: number, clientY: number, pointer: PointerKind) => SelectionItem | null;
  /** One gesture effect; false leaves it to the layer's Select behaviour. */
  effect: (fx: GestureEffect) => boolean;
  /** The pointer moved with nothing pressed (the corner preview). */
  hover: (clientX: number, clientY: number, shift: boolean) => void;
  /** A key while the tool is in use; true when the tool used it. */
  key: (e: KeyboardEvent) => boolean;
  /** Draws the tool's part of the edit overlay (backing-store `cell` px per square, render scale `u`). */
  draw: (ctx: CanvasRenderingContext2D, cell: number, u: number) => void;
};

type LayerArgs = {
  campaignId: Id<"campaigns">;
  layout: CombatMapLayout;
  walls: readonly WallView[];
  selection: Selection;
  /** CSS px per square at the current zoom. */
  pxPerSquare: number;
  toSquares: (clientX: number, clientY: number) => { x: number; y: number };
  select: (next: Selection) => void;
  /** Redraws the whole edit overlay (it calls `draw`). */
  redraw: () => void;
};

/** The Walls tool's pointer, keyboard and overlay handling for the editor layer. */
export function useWallTool({ campaignId, layout, walls, selection, pxPerSquare, toSquares, select, redraw }: LayerArgs): WallToolLayer {
  const editor = useEditor();
  const edits = useWallEdits(campaignId, layout._id);
  const tool = editor.wall;
  const { setWall } = editor;
  /** The tool state as of the last effect (the editor state lags a render behind within one gesture). */
  const live = useRef(tool);
  useLayoutEffect(() => {
    live.current = tool;
  }, [tool]);
  const grab = useRef<VertexGrab | null>(null);
  const pointer = useRef<PointerKind>("mouse");
  /** The pointer over the map (squares) and whether Shift was held. */
  const hovered = useRef<{ x: number; y: number; shift: boolean } | null>(null);
  /** Openings sent but not settled yet, drawn as they will look. */
  const pending = useRef<{ key: number; points: [Pt, Pt]; kind: "door" | "window" }[]>([]);
  const pendingKey = useRef(0);
  const look: WallLook = layout.source !== "image" && layout.style === "sprites" ? "sprites" : "classic";
  const mapId = layout._id;

  const env = (): WallEnv => ({ mapId, w: layout.w, h: layout.h, walls, selection, pointer: pointer.current, pxPerSquare, now: performance.now(), toSquares, newRef });

  function setTool(next: typeof tool) {
    if (next === live.current) return;
    live.current = next;
    setWall(() => next);
  }

  function run(step: Step | null, opening: { points: [Pt, Pt]; kind: "door" | "window" } | null) {
    if (step === null) return;
    if (opening === null) {
      void edits.perform(step);
      return;
    }
    const key = ++pendingKey.current;
    pending.current = [...pending.current, { key, ...opening }];
    void edits.perform(step).finally(() => {
      pending.current = pending.current.filter((p) => p.key !== key);
      redraw();
    });
  }

  function effect(fx: GestureEffect): boolean {
    const current = live.current;
    if (fx.type === "box" && fx.phase === "move" && current.mode === "draw") {
      hovered.current = { ...toSquares(fx.x, fx.y), shift: fx.additive };
      redraw();
    }
    const out = reduceWallEffect(current, grab.current, fx, env());
    const grabbed = grab.current !== out.grab;
    grab.current = out.grab;
    setTool(out.tool);
    if (out.select !== null) select(out.select);
    let opening: { points: [Pt, Pt]; kind: "door" | "window" } | null = null;
    if (out.step !== null && (current.mode === "door" || current.mode === "window") && (fx.type === "click" || fx.type === "longpress")) {
      const p = toSquares(fx.x, fx.y);
      const target = wallAt(walls, p.x, p.y, pickTolerance(pointer.current, pxPerSquare));
      const points = target ? openingPreview(target, p.x, p.y, current.mode, snapOn(current.snap, fx.type === "click" && fx.additive)) : null;
      if (points) opening = { points, kind: current.mode };
    }
    run(out.step, opening);
    if (grabbed || out.step !== null) redraw();
    return out.handled;
  }

  function finish() {
    const done = finishRun(live.current, mapId, newRef);
    setTool(done.tool);
    run(done.step, null);
    if (done.ref !== null) select([{ type: "wall", id: done.ref }]);
  }

  function key(e: KeyboardEvent): boolean {
    const current = live.current;
    if (drawnPoints(current, mapId).length === 0) return false;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Enter") finish();
    else if (e.key === "Escape") setTool(cancelRun(current));
    else if (e.key === "Backspace" || e.key === "Delete" || (mod && e.key.toLowerCase() === "z" && !e.shiftKey)) setTool(popCorner(current));
    else return false;
    e.preventDefault();
    return true;
  }

  function hover(clientX: number, clientY: number, shift: boolean) {
    const mode = live.current.mode;
    if (mode === "edit") return;
    const p = toSquares(clientX, clientY);
    const inside = p.x >= 0 && p.y >= 0 && p.x <= layout.w && p.y <= layout.h;
    const before = hovered.current;
    hovered.current = inside ? { ...p, shift } : null;
    if (before === null && hovered.current === null) return;
    redraw();
  }

  const draw = useCallback(
    (ctx: CanvasRenderingContext2D, cell: number, u: number) => {
      const current = live.current;
      const at = (p: readonly number[]) => [p[0]! * cell, p[1]! * cell] as const;
      const dot = (p: readonly number[], r: number, fill: string) => {
        const [x, y] = at(p);
        ctx.beginPath();
        ctx.arc(x, y, r * u, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = 1.5 * u;
        ctx.strokeStyle = COLORS.cornerEdge;
        ctx.stroke();
      };
      const line = (points: readonly (readonly number[])[], color: string, width: number, dash: number[]) => {
        if (points.length < 2) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = width * u;
        ctx.lineCap = "round";
        ctx.setLineDash(dash.map((d) => d * u));
        ctx.beginPath();
        points.forEach((p, i) => {
          const [x, y] = at(p);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
      };
      ctx.save();
      for (const p of pending.current) {
        ctx.globalAlpha = 0.85;
        paintWalls(ctx, [{ kind: p.kind, points: p.points }], { cell, look });
        ctx.globalAlpha = 1;
      }
      const hov = hovered.current;
      if (current.mode === "draw") {
        const points = drawnPoints(current, mapId);
        const next = hov ? placeWallPoint(hov.x, hov.y, layout.w, layout.h, snapOn(current.snap, hov.shift)) : null;
        const shown = next && points.length > 0 ? [...points, next] : points;
        if (shown.length >= 2) {
          ctx.globalAlpha = 0.75;
          paintWalls(ctx, [{ kind: current.kind, points: shown, side: current.side, style: current.style }], { cell, look });
          ctx.globalAlpha = 1;
          line(shown, COLORS.ghost, 1.5, [6, 4]);
        }
        points.forEach((p, i) => dot(p, i === 0 && points.length >= 3 ? 6 : 4, COLORS.corner));
        if (next) dot(next, 3.5, COLORS.hover);
      } else if ((current.mode === "door" || current.mode === "window") && hov) {
        const target = wallAt(
          walls.filter((r) => !isOptimisticId(r._id)),
          hov.x,
          hov.y,
          pickTolerance(pointer.current, pxPerSquare),
        );
        const span = target ? openingPreview(target, hov.x, hov.y, current.mode, snapOn(current.snap, hov.shift)) : null;
        if (span) line(span, current.mode === "door" ? COLORS.door : COLORS.window, 7, []);
      } else if (current.mode === "edit") {
        const chosen = new Set(selectedIds(selection, "wall"));
        const g = grab.current;
        for (const w of walls) {
          if (!chosen.has(w._id)) continue;
          if (g !== null && g.wallId === w._id && g.to !== null) {
            const moved = w.points.map((p, i) => (i === g.index ? g.to! : p));
            line(moved, COLORS.ghost, 3, [8, 6]);
          }
          for (const p of w.points) {
            const [x, y] = at(p);
            const s = 4.5 * u;
            ctx.fillStyle = COLORS.handle;
            ctx.fillRect(x - s, y - s, 2 * s, 2 * s);
            ctx.lineWidth = 1.5 * u;
            ctx.strokeStyle = COLORS.cornerEdge;
            ctx.strokeRect(x - s, y - s, 2 * s, 2 * s);
          }
          if (current.marker !== null && current.marker.wallId === w._id) {
            const m = markerPoint(w, current.marker);
            if (m) dot(m, 5, COLORS.marker);
          }
        }
      }
      ctx.restore();
    },
    // `live`, `pending`, `hovered` and `grab` are refs: a change to them redraws through `redraw` (`tool` renews it).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `tool` is read through `live`, which is fresher
    [tool, mapId, layout.w, layout.h, look, walls, selection, pxPerSquare],
  );

  return {
    press(clientX, clientY, kind) {
      pointer.current = kind;
      const out = wallPress(live.current, env(), clientX, clientY);
      grab.current = out.grab;
      return out.hit;
    },
    effect,
    hover,
    key,
    draw,
  };
}

// ---------------------------------------------------------------- the Edit tools card

const MODES: readonly { mode: WallMode; label: string; help: string }[] = [
  { mode: "draw", label: "Draw", help: "Click or tap each corner · double-click, double-tap or Done to finish · tap the first corner to close a room · drag for one straight wall · Esc cancels." },
  { mode: "door", label: "Add door", help: "Tap a wall to put a one-square door into it." },
  { mode: "window", label: "Add window", help: "Tap a wall to put a one-square window into it." },
  { mode: "edit", label: "Edit points", help: "Tap a wall to select it and mark a split point · drag a white handle to move a corner · drag the wall to move it." },
];

/** Kind, style and one-way side buttons (for the next run, or for the selected runs). */
function KindStyle({
  kind,
  style,
  side,
  onKind,
  onStyle,
  onSide,
}: {
  kind: WallView["kind"] | null;
  style: WallView["style"] | null | undefined;
  side: "left" | "right" | null;
  onKind: (kind: WallView["kind"]) => void;
  onStyle: (style: NonNullable<WallView["style"]> | null) => void;
  onSide: (side: "left" | "right") => void;
}) {
  return (
    <>
      <div className="cm-ed-kinds" role="group" aria-label="Wall kind">
        {WALL_KIND_ORDER.map((k) => (
          <BrandButton key={k} type="button" variant="tool" size="sm" aria-pressed={kind === k} onClick={() => onKind(k)}>
            {WALL_KIND_LABEL[k]}
          </BrandButton>
        ))}
      </div>
      <div className="cm-ed-kinds" role="group" aria-label="Wall style">
        {WALL_STYLE_OPTIONS.map((o) => (
          <BrandButton key={o.label} type="button" variant="tool" size="sm" aria-pressed={style !== undefined && (style ?? null) === o.style} onClick={() => onStyle(o.style)}>
            {o.label}
          </BrandButton>
        ))}
      </div>
      {side !== null ? (
        <div className="cm-ed-row" role="group" aria-label="Open side">
          <span className="cm-lbl">Sight passes from the</span>
          <BrandButton type="button" variant="tool" size="sm" aria-pressed={side === "left"} onClick={() => onSide("left")}>
            Left
          </BrandButton>
          <BrandButton type="button" variant="tool" size="sm" aria-pressed={side === "right"} onClick={() => onSide("right")}>
            Right
          </BrandButton>
          <span className="cm-muted cm-ed-note">as drawn (amber chevrons)</span>
        </div>
      ) : null}
    </>
  );
}

/** The Walls tool's options in the Edit tools card: mode, kind, style, side, Snap, and the run being drawn. */
export function WallToolOptions({ campaignId, layout }: { campaignId: Id<"campaigns">; layout: CombatMapLayout }) {
  const editor = useEditor();
  const edits = useWallEdits(campaignId, layout._id);
  const tool = editor.wall;
  const points = drawnPoints(tool, layout._id);
  const set = (patch: Partial<typeof tool>) => editor.setWall((s) => ({ ...s, ...patch }));
  const mode = MODES.find((m) => m.mode === tool.mode) ?? MODES[0]!;
  function finish() {
    const done = finishRun(tool, layout._id, newRef);
    editor.setWall(() => done.tool);
    void edits.perform(done.step);
    if (done.ref !== null) editor.select([{ type: "wall", id: done.ref }]);
  }
  return (
    <div className="cm-ed-sub" data-testid="combat-wall-tools">
      <div className="cm-ed-kinds" role="group" aria-label="Wall tool">
        {MODES.map((m) => (
          <BrandButton key={m.mode} type="button" variant="tool" size="sm" aria-pressed={tool.mode === m.mode} onClick={() => set({ mode: m.mode, marker: null })}>
            {m.label}
          </BrandButton>
        ))}
      </div>
      <span className="cm-muted cm-ed-note">{mode.help}</span>
      {tool.mode === "draw" ? (
        <KindStyle
          kind={tool.kind}
          style={tool.style}
          side={tool.kind === "oneway" ? tool.side : null}
          onKind={(kind) => set({ kind })}
          onStyle={(style) => set({ style })}
          onSide={(side) => set({ side })}
        />
      ) : null}
      <div className="cm-ed-row">
        <BrandButton type="button" variant="tool" size="sm" aria-pressed={tool.snap} title="Snap to square corners and edge midpoints (hold Shift to flip)" onClick={() => set({ snap: !tool.snap })}>
          Snap
        </BrandButton>
        <span className="cm-muted cm-ed-note">{tool.snap ? "Corners and edge midpoints · Shift draws freely" : "Freeform · Shift snaps"}</span>
      </div>
      {points.length > 0 ? (
        <div className="cm-ed-row" role="group" aria-label="Wall being drawn">
          <span className="cm-lbl" aria-live="polite">
            {points.length === 1 ? "1 corner" : `${points.length} corners`}
          </span>
          <BrandButton type="button" variant="confirm" size="sm" disabled={points.length < 2} onClick={finish}>
            Done
          </BrandButton>
          <BrandButton type="button" variant="neutral" size="sm" onClick={() => editor.setWall(popCorner)}>
            Undo corner
          </BrandButton>
          <BrandButton type="button" variant="cancel" size="sm" onClick={() => editor.setWall(cancelRun)}>
            Cancel
          </BrandButton>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The selected walls' card: kind, style, one-way side, open / close a door, reveal a secret door, split at the marked
 * point, delete. Kind, style and side edits are undo steps; doors and reveals are live play.
 */
export function WallPanel({
  campaignId,
  layout,
  wallIds,
  onDelete,
  onDone,
}: {
  campaignId: Id<"campaigns">;
  layout: CombatMapLayout;
  /** The selected runs (ids as on the map now). */
  wallIds: readonly string[];
  onDelete: () => void;
  onDone: () => void;
}) {
  const editor = useEditor();
  const edits = useWallEdits(campaignId, layout._id);
  const runs = edits.walls.filter((w) => wallIds.includes(w._id));
  if (runs.length === 0) return null;
  const one = runs.length === 1 ? runs[0]! : null;
  const same = <T,>(f: (w: WallView) => T): T | null => (runs.every((w) => f(w) === f(runs[0]!)) ? f(runs[0]!) : null);
  const kind = same((w) => w.kind);
  const style = same((w) => w.style ?? null);
  const side = kind === "oneway" ? same((w) => w.side ?? "left") : null;
  const marker = one && editor.wall.marker?.wallId === one._id ? editor.wall.marker : null;
  const pendingRun = runs.some((w) => isOptimisticId(w._id));
  const update = (patch: Parameters<typeof updateStep>[1]) => void edits.perform(updateStep(runs, patch, edits.snapshot()));
  return (
    <div className="cm-ed-obj" role="group" aria-label={one ? `Selected wall: ${WALL_KIND_LABEL[one.kind]}` : `${runs.length} walls selected`} data-testid="combat-wall-panel">
      <strong className="cm-ed-obj-name">{one ? WALL_KIND_LABEL[one.kind] : `${runs.length} walls`}</strong>
      <KindStyle
        kind={kind}
        style={same((w) => w.style ?? null) === null && runs.some((w) => w.style !== undefined) ? undefined : style}
        side={side}
        onKind={(k) => update({ kind: k })}
        onStyle={(s) => update({ style: s })}
        onSide={(s) => update({ side: s })}
      />
      {one && isOpenable(one) ? (
        <BrandButton type="button" variant="neutral" size="sm" className="cm-ed-start" disabled={pendingRun} aria-pressed={one.open === true} onClick={() => edits.setOpen(one._id, one.open !== true)}>
          🚪 {one.open === true ? "Open · click to close" : "Closed · click to open"}
        </BrandButton>
      ) : null}
      {one && one.kind === "secret" ? (
        <>
          <BrandButton type="button" variant="neutral" size="sm" className="cm-ed-start" disabled={pendingRun} aria-pressed={one.revealed === true} onClick={() => edits.setRevealed(one._id, one.revealed !== true)}>
            {one.revealed === true ? "Revealed · click to hide again" : "Hidden · click to reveal"}
          </BrandButton>
          <span className="cm-muted cm-ed-note">Players see a wall until you reveal it; revealing and doors take effect at once, not on Publish.</span>
        </>
      ) : one && isOpenable(one) ? (
        <span className="cm-muted cm-ed-note">Opening and closing takes effect at once and is not undone.</span>
      ) : null}
      <div className="cm-ed-row">
        {one ? (
          <BrandButton
            type="button"
            variant="neutral"
            size="sm"
            disabled={marker === null || pendingRun}
            title={marker === null ? "Mark a point with Walls · Edit points first" : "Split the wall at the red point"}
            onClick={() => {
              if (marker === null) return;
              editor.setWall((s) => ({ ...s, marker: null }));
              void edits.perform(splitStep(marker, edits.snapshot(), newRef));
            }}
          >
            Split here
          </BrandButton>
        ) : null}
        <BrandButton type="button" variant="cancel" size="sm" onClick={onDone}>
          Done
        </BrandButton>
        <BrandButton type="button" variant="danger" size="sm" onClick={onDelete}>
          Delete
        </BrandButton>
      </div>
    </div>
  );
}
