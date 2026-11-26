"use client";

import { useQuery } from "convex/react";
import { useEffect, useEffectEvent, useMemo, useRef, type PointerEvent as ReactPointerEvent } from "react";

import { cssScale } from "@/lib/css-zoom";
import { sightOf } from "@/lib/domain/combat-map/sight";
import type { WallView } from "../../../../convex/lib/combatMapWalls";

import { api } from "../../../../convex/_generated/api";
import type { CombatMapLayout } from "../../../../convex/combatMaps";
import { useMapView } from "../map-view/context";
import { useRenderScale } from "../map-view/map-canvas";
import type { MapLayerProps } from "../slots";
import { objectAt } from "./edit-model";
import { toolFor, useEditor, type EditTool } from "./editor-state";
import {
  boxSelect,
  clickSelect,
  dragSelection,
  IDLE,
  LONG_PRESS_MS,
  normRect,
  reduceGesture,
  selectAll,
  visibleSelection,
  wallAt,
  type GestureEffect,
  type GestureState,
  type GestureTool,
  type PointerKind,
  type Rect,
  type Selection,
  type SelectionItem,
} from "./selection";
import { isPaintTool, useTerrainStroke } from "./terrain-tools";
import { draftKey, useEditMutations } from "./use-edit-mutations";
import { useSpriteEditing, type SpriteEditing } from "./use-sprite-editing";
import { useWallTool } from "./wall-tools";
import { useAreaTool } from "./area-tools";
import { useFurnishTool } from "./furnish-panel";

/** The board's overlay colours. */
const COLORS = {
  block: "rgba(200,40,60,0.32)",
  blockEdge: "rgba(255,120,140,0.6)",
  outlineBlock: "rgba(255,90,110,0.9)",
  outlineCover: "rgba(120,200,255,0.9)",
  selected: "#e3b45a",
  box: "rgba(227,180,90,0.9)",
  boxFill: "rgba(227,180,90,0.12)",
};

/** Ctrl / Cmd + scroll zooms by this per notch (`useMapZoom`'s WHEEL_STEP): a pinch zooms in notches of it. */
const PINCH_NOTCH = 1.12;


type Overlay = {
  layout: CombatMapLayout;
  walls: readonly WallView[];
  block: ReadonlySet<string>;
  selection: Selection;
  /** The selection dragged this far (squares), drawn dashed where it will land. */
  ghost: { dx: number; dy: number } | null;
  /** A box being drawn (squares). */
  box: Rect | null;
  /** Backing-store pixels per square: the board's cell x the render scale `u` (HD1). */
  cell: number;
  /** The render scale: line widths, dashes and gaps are CSS pixels times this. */
  u: number;
  /** Sprite traits per object (D3: a sprite's manifest sight is its default). */
  traitsOf: SpriteEditing["traitsOf"];
  /** A tool's own overlay, drawn on top (the Walls tool, ME8). */
  extra?: ((ctx: CanvasRenderingContext2D, cell: number, u: number) => void) | null;
};

/**
 * Draws the edit overlay: painted sight blockers (red squares), every object's sight outline on painted maps
 * (solid red = blocks sight, dashed blue = cover only; R7), the selection (gold rings and runs; dashed where a drag
 * will drop them) and a box being drawn. Vector outlines only, so a full redraw is cheap; the painted map itself is
 * C3's canvas. Drawn at the map canvas's render scale, so it is as sharp as the map under it.
 */
function drawOverlay(canvas: HTMLCanvasElement, { layout, walls, block, selection, ghost, box, cell, u, traitsOf, extra }: Overlay) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (canvas.width !== layout.w * cell || canvas.height !== layout.h * cell) {
    canvas.width = layout.w * cell;
    canvas.height = layout.h * cell;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 1.5 * u;
  for (const key of block) {
    const [x, y] = key.split(",").map(Number) as [number, number];
    ctx.fillStyle = COLORS.block;
    ctx.fillRect(x * cell, y * cell, cell, cell);
    ctx.strokeStyle = COLORS.blockEdge;
    ctx.strokeRect(x * cell + u, y * cell + u, cell - 2 * u, cell - 2 * u);
  }
  const isImage = layout.source === "image";
  const chosen = new Set(selection.map((s) => `${s.type}:${s.id}`));
  const off = ghost ?? { dx: 0, dy: 0 };
  for (const o of layout.objects) {
    const picked = chosen.has(`object:${o._id}`);
    const x = picked ? o.x + off.dx : o.x;
    const y = picked ? o.y + off.dy : o.y;
    const mode = sightOf({ kind: o.kind, sight: o.sight ?? null, traits: traitsOf(o), open: o.open ?? null });
    if (!isImage && mode !== "none") {
      ctx.strokeStyle = mode === "block" ? COLORS.outlineBlock : COLORS.outlineCover;
      ctx.setLineDash(mode === "block" ? [] : [6 * u, 5 * u]);
      ctx.lineWidth = 2 * u;
      ctx.beginPath();
      ctx.arc(x * cell, y * cell, o.r * cell * 0.8, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (picked) {
      ctx.strokeStyle = COLORS.selected;
      ctx.setLineDash(ghost ? [8 * u, 6 * u] : []);
      ctx.lineWidth = 3 * u;
      ctx.beginPath();
      ctx.arc(x * cell, y * cell, Math.max(0.6, o.r) * cell * 0.95 + 4 * u, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  // Selected runs: a gold band along the run (the runs themselves are the map canvas's, ME7).
  for (const w of walls) {
    if (!chosen.has(`wall:${w._id}`) || w.points.length < 2) continue;
    ctx.strokeStyle = COLORS.selected;
    ctx.setLineDash(ghost ? [8 * u, 6 * u] : []);
    ctx.lineWidth = 5 * u;
    ctx.lineCap = "round";
    ctx.beginPath();
    w.points.forEach((p, i) => {
      const px = (p[0]! + off.dx) * cell;
      const py = (p[1]! + off.dy) * cell;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }
  if (box) {
    const r = normRect(box);
    ctx.setLineDash([6 * u, 4 * u]);
    ctx.lineWidth = 1.5 * u;
    ctx.strokeStyle = COLORS.box;
    ctx.fillStyle = COLORS.boxFill;
    ctx.fillRect(r.x0 * cell, r.y0 * cell, (r.x1 - r.x0) * cell, (r.y1 - r.y0) * cell);
    ctx.strokeRect(r.x0 * cell, r.y0 * cell, (r.x1 - r.x0) * cell, (r.y1 - r.y0) * cell);
  }
  ctx.setLineDash([]);
  extra?.(ctx, cell, u);
}

type ToolDraw = (ctx: CanvasRenderingContext2D, cell: number, u: number) => void;

/**
 * The tool overlay drawn on top of the edit overlay: only the tool in use draws one, so the Walls tool's corner
 * handles (on every run, B7), corner preview and opening preview show only while Walls is the tool.
 */
export function toolOverlay(tool: EditTool, draws: { wall: ToolDraw; area: ToolDraw; furnish: ToolDraw }): ToolDraw | null {
  if (tool === "wall") return draws.wall;
  if (tool === "area") return draws.area;
  if (tool === "furnish") return draws.furnish;
  return null;
}

/** The gesture family of a tool. */
function gestureTool(tool: EditTool): GestureTool {
  if (tool === "pan" || tool === "select" || tool === "object") return tool;
  // Walls (ME8): taps, drags and boxes as with Select; the wall tool answers them first (`wall-tools.tsx`).
  if (tool === "wall") return "select";
  // Areas (ME10): the same; the area tool answers them (`area-tools.tsx`).
  if (tool === "area") return "select";
  // Furnish (ME11): a tap picks a room, a box draws one (`furnish-panel.tsx`).
  if (tool === "furnish") return "select";
  return "paint";
}

const pointerKind = (type: string): PointerKind => (type === "touch" ? "touch" : type === "pen" ? "pen" : "mouse");

/** Whether a key press belongs to a text field (shortcuts leave it alone). */
function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return el !== null && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
}

/**
 * Map area in Edit (slot `EditorLayer`): the tools' pointer handling through one gesture machine (`reduceGesture`):
 * paint strokes, placing, selecting (click, Shift + click, box, touch long-press), dragging the selection, and on
 * touch a two-finger pan and pinch zoom in every tool. With Move view a mouse or pen press goes to the map board (it
 * pans), as does the right button in every tool. Keyboard shortcuts: Ctrl / Cmd + Z undo, + Shift + Z or + Y redo,
 * + C / X / V / D copy, cut, paste and duplicate, + A select all, Delete removes, Escape drops the selection, and
 * V / H / B / O / W pick Select, Move view, Terrain, Objects and Walls. The Walls tool (ME8) answers its gestures,
 * the corner preview and Enter / Escape / Backspace while drawing first (`wall-tools.tsx`).
 */
export function EditorLayer({ campaignId, map, viewport, onSelectToken }: MapLayerProps) {
  const { layout, cells } = useMapView();
  const editor = useEditor();
  const edits = useEditMutations(campaignId, map._id);
  const sprites = useSpriteEditing(campaignId, layout);
  const wallList = useQuery(api.combatMapWalls.list, draftKey(campaignId, map._id));
  const walls = useMemo(() => wallList?.walls ?? [], [wallList]);
  const layer = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<GestureState>(IDLE);
  /** The items a drag moves, and how far (squares) it has moved them. */
  const drag = useRef<{ items: Selection; dx: number; dy: number } | null>(null);
  const longPress = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The pinch's zoom not yet turned into wheel notches. */
  const pinch = useRef(1);
  /** The last pointer position over the map (squares), where Ctrl + V pastes. */
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const { zoom, w, h, pad } = viewport;
  // The overlay draws at the map canvas's render scale (HD1): `cell` is backing-store pixels per square.
  const u = useRenderScale(w * viewport.cell, h * viewport.cell, zoom);
  const cell = viewport.cell * u;
  const isImage = layout.source === "image";
  const tool = toolFor(editor.tool, isImage);

  const objectIds = useMemo(() => new Set<string>(layout.objects.map((o) => o._id)), [layout.objects]);
  const wallIds = useMemo(() => new Set<string>(walls.map((wl) => wl._id)), [walls]);
  const resolve = edits.history.resolve;
  const selection = useMemo(() => visibleSelection(editor.selection, resolve, objectIds, wallIds), [editor.selection, resolve, objectIds, wallIds]);

  const traitsOf = sprites.traitsOf;
  const wallTool = useWallTool({
    campaignId,
    layout,
    walls,
    selection,
    pxPerSquare: viewport.cell * zoom,
    toSquares: viewport.toSquares,
    select,
    redraw: redrawOverlay,
  });
  const areaTool = useAreaTool({ campaignId, layout, pxPerSquare: viewport.cell * zoom, toSquares: viewport.toSquares, redraw: redrawOverlay });
  const furnishTool = useFurnishTool({ campaignId, layout, walls, toSquares: viewport.toSquares, redraw: redrawOverlay });
  const wallDraw = toolOverlay(tool, { wall: wallTool.draw, area: areaTool.draw, furnish: furnishTool.draw });
  const overlay = (extra: Partial<Overlay> = {}): Overlay => ({ layout, walls, block: cells.block, selection, ghost: null, box: null, cell, u, traitsOf, extra: wallDraw, ...extra });

  function redrawOverlay() {
    if (canvas.current) drawOverlay(canvas.current, overlay());
  }

  const terrain = useTerrainStroke({
    tool,
    editor,
    edits,
    layout,
    cells,
    // RB12 (answer C3): Fill stops at drawn walls and closed doors / windows.
    walls,
    spritesActive: sprites.active,
    canvas,
    cell,
    u,
    redraw: () => {
      if (!canvas.current) return;
      drawOverlay(canvas.current, overlay());
      terrain.drawPending(canvas.current);
    },
  });
  const drawPending = useEffectEvent((c: HTMLCanvasElement) => terrain.drawPending(c));

  useEffect(() => {
    if (!canvas.current) return;
    drawOverlay(canvas.current, { layout, walls, block: cells.block, selection, ghost: null, box: null, cell, u, traitsOf, extra: wallDraw });
    drawPending(canvas.current);
  }, [layout, walls, cells.block, selection, cell, u, traitsOf, wallDraw, editor.paintMode, editor.brush, tool]);

  useEffect(
    () => () => {
      if (longPress.current !== null) clearTimeout(longPress.current);
    },
    [],
  );

  function select(next: Selection) {
    editor.select(next);
    if (next.length > 0) onSelectToken(null);
  }

  /** The object or run under a point (squares): objects first, as they sit on top. */
  function hitAt(x: number, y: number): SelectionItem | null {
    const o = objectAt(layout.objects, x, y);
    if (o) return { type: "object", id: o._id };
    const wl = wallAt(walls, x, y);
    return wl ? { type: "wall", id: wl._id } : null;
  }

  function viewportEl(): HTMLElement | null {
    return layer.current?.closest<HTMLElement>('[data-testid="combat-viewport"]') ?? null;
  }

  function apply(effects: readonly GestureEffect[]) {
    for (const fx of effects) {
      if (tool === "wall" && fx.type !== "pan" && fx.type !== "zoom" && wallTool.effect(fx)) continue;
      if (tool === "area" && fx.type !== "pan" && fx.type !== "zoom" && areaTool.effect(fx)) continue;
      if (tool === "furnish" && fx.type !== "pan" && fx.type !== "zoom" && furnishTool.effect(fx)) continue;
      switch (fx.type) {
        case "stroke":
          // Brushes, fill, rectangle, polygon and line (ME9): each one intent and one undo step.
          terrain.onStroke(fx.phase, viewport.toSquares(fx.x, fx.y));
          break;
        case "click": {
          if (fx.item !== null) {
            select(clickSelect(selection, fx.item, fx.additive));
            break;
          }
          if (tool === "object") {
            const p = viewport.toSquares(fx.x, fx.y);
            // Sprites style (P9): the picked sprite, else the picker's first one; Classic: the picked kind.
            const sprite = sprites.active ? (editor.sprite ?? sprites.palette.objects[0]?.ref ?? null) : null;
            edits.place(sprite !== null ? { sprite } : { kind: editor.kind }, p.x, p.y);
            onSelectToken(null);
          } else select(clickSelect(selection, null, fx.additive));
          break;
        }
        case "longpress":
          if (fx.item !== null) select(clickSelect(selection, fx.item, true));
          break;
        case "drag": {
          const a = viewport.toSquares(fx.x0, fx.y0);
          const b = viewport.toSquares(fx.x, fx.y);
          if (fx.phase === "start") {
            const items = fx.additive ? clickSelect(selection, fx.item, true) : dragSelection(selection, fx.item);
            const moved = items.some((s) => s.type === fx.item.type && s.id === fx.item.id) ? items : [...items, fx.item];
            select(moved);
            drag.current = { items: moved, dx: 0, dy: 0 };
          } else if (fx.phase === "move" && drag.current) {
            drag.current = { ...drag.current, dx: b.x - a.x, dy: b.y - a.y };
            if (canvas.current) drawOverlay(canvas.current, overlay({ selection: drag.current.items, ghost: { dx: drag.current.dx, dy: drag.current.dy } }));
          } else {
            const d = drag.current;
            drag.current = null;
            if (d && fx.phase === "end") edits.moveBy(d.items, b.x - a.x, b.y - a.y);
            if (canvas.current) drawOverlay(canvas.current, overlay());
          }
          break;
        }
        case "box": {
          const a = viewport.toSquares(fx.x0, fx.y0);
          const b = viewport.toSquares(fx.x, fx.y);
          const rect = { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
          if (fx.phase === "move") {
            if (canvas.current) drawOverlay(canvas.current, overlay({ box: rect }));
          } else {
            if (fx.phase === "end") select(boxSelect(selection, rect, layout.objects, walls, fx.additive));
            if (canvas.current) drawOverlay(canvas.current, overlay());
          }
          break;
        }
        case "pan": {
          const vp = viewportEl();
          if (!vp) break;
          const scale = cssScale(vp);
          vp.scrollLeft -= fx.dx / scale;
          vp.scrollTop -= fx.dy / scale;
          break;
        }
        case "zoom": {
          // The board zooms on Ctrl + scroll, anchored at the pointer (`useMapZoom`); a pinch sends it notches.
          const vp = viewportEl();
          if (!vp) break;
          pinch.current *= fx.factor;
          while (pinch.current >= PINCH_NOTCH || pinch.current <= 1 / PINCH_NOTCH) {
            const zoomIn = pinch.current >= PINCH_NOTCH;
            pinch.current = zoomIn ? pinch.current / PINCH_NOTCH : pinch.current * PINCH_NOTCH;
            vp.dispatchEvent(new WheelEvent("wheel", { deltaY: zoomIn ? -100 : 100, ctrlKey: true, clientX: fx.cx, clientY: fx.cy, bubbles: true, cancelable: true }));
          }
          break;
        }
      }
    }
  }

  function dispatch(input: Parameters<typeof reduceGesture>[1]): boolean {
    const out = reduceGesture(gesture.current, input, gestureTool(tool));
    const wasPinch = gesture.current.mode === "pinch";
    gesture.current = out.state;
    if (out.state.mode === "pinch" && !wasPinch) pinch.current = 1;
    if (out.state.mode !== "press" && longPress.current !== null) {
      clearTimeout(longPress.current);
      longPress.current = null;
    }
    apply(out.effects);
    return out.handled;
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    const p = viewport.toSquares(e.clientX, e.clientY);
    const kind = pointerKind(e.pointerType);
    const handled = dispatch({
      type: "down",
      id: e.pointerId,
      pointer: kind,
      button: e.button,
      x: e.clientX,
      y: e.clientY,
      t: performance.now(),
      shift: e.shiftKey,
      hit:
        tool === "wall"
          ? wallTool.press(e.clientX, e.clientY, kind)
          : tool === "area"
            ? areaTool.press(e.clientX, e.clientY, kind)
            : tool === "select" || tool === "object" ? hitAt(p.x, p.y) : null,
    });
    if (!handled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (gesture.current.mode === "press" && kind === "touch") {
      longPress.current = setTimeout(() => {
        longPress.current = null;
        dispatch({ type: "tick", t: performance.now() });
      }, LONG_PRESS_MS);
    }
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const p = viewport.toSquares(e.clientX, e.clientY);
    pointer.current = p.x >= 0 && p.y >= 0 && p.x <= w && p.y <= h ? p : null;
    if (gesture.current.mode === "idle") {
      if (tool === "wall") wallTool.hover(e.clientX, e.clientY, e.shiftKey);
      // RB12 (answer C6): the polygon / line / path / river being drawn previews its full shape through the pointer.
      else if (isPaintTool(tool)) terrain.hover(pointer.current);
      return;
    }
    dispatch({ type: "move", id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() });
  }

  function onPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (gesture.current.mode === "idle") return;
    dispatch({ type: "up", id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() });
  }

  function onPointerCancel(e: ReactPointerEvent<HTMLDivElement>) {
    if (gesture.current.mode === "idle") return;
    dispatch({ type: "cancel", id: e.pointerId });
    if (canvas.current) drawOverlay(canvas.current, overlay());
  }

  // The editor's shortcuts (Figma / Dungeondraft conventions).
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (typing(e.target)) return;
    if (tool === "wall" && wallTool.key(e)) return;
    if (tool === "area" && areaTool.key(e)) return;
    // A polygon or line being drawn takes Enter, Backspace / Delete and Escape first (ME9).
    if (!e.ctrlKey && !e.metaKey && terrain.onKey(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === "z") {
      e.preventDefault();
      if (e.shiftKey) edits.redo();
      else edits.undo();
      return;
    }
    if (mod && key === "y") {
      e.preventDefault();
      edits.redo();
      return;
    }
    if (mod && key === "a") {
      e.preventDefault();
      select(selectAll(layout.objects, walls));
      return;
    }
    if (mod && (key === "c" || key === "x")) {
      if (selection.length === 0) return;
      e.preventDefault();
      editor.setClipboard(edits.copy(selection));
      if (key === "x") edits.removeSelection(selection);
      return;
    }
    if (mod && key === "v") {
      if (editor.clipboard === null) return;
      e.preventDefault();
      edits.paste(editor.clipboard, pointer.current);
      return;
    }
    if (mod && key === "d") {
      e.preventDefault();
      if (selection.length > 0) edits.paste(edits.copy(selection), null);
      return;
    }
    if (mod || e.altKey) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      if (selection.length === 0) return;
      e.preventDefault();
      edits.removeSelection(selection);
    } else if (e.key === "Escape") editor.select([]);
    else if (key === "v") editor.setTool("select");
    else if (key === "h") editor.setTool("pan");
    else if (key === "b" && !isImage) editor.setTool("terrain");
    else if (key === "o" && !isImage) editor.setTool("object");
    else if (key === "w") editor.setTool("wall");
    else if (key === "a" && !isImage) editor.setTool("area");
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const step = viewport.cell * zoom;
  return (
    <div
      ref={layer}
      className={`cm-ed-layer cm-ed-tool-${tool}`}
      data-testid="combat-editor-layer"
      style={{ left: pad * step, top: pad * step, width: w * step, height: h * step }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={() => terrain.hover(null)}
    >
      <canvas ref={canvas} className="cm-ed-canvas" aria-hidden="true" />
    </div>
  );
}
