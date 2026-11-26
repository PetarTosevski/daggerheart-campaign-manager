"use client";

import { useRef, type RefObject } from "react";

import { BrandButton } from "@/components/brand/buttons";
import type { Terrain } from "@/lib/domain/combat-map/spec";
import type { WallRun } from "@/lib/domain/combat-map/walls";

import type { CombatMapLayout } from "../../../../convex/combatMaps";
import {
  BRUSH_KINDS,
  BRUSHES,
  brushSegment,
  fillKeys,
  fillRegion,
  lineSquares,
  minShapePoints,
  paintedAmong,
  previewShapePoints,
  rectSquares,
  RIVER_CHANNEL_MIN_WIDTH,
  shapeAreas,
  shapePoint,
  shapeSquares,
  shapeTap,
  type BrushKind,
  type PaintShape,
  type PaintValue,
  type ShapePoint,
  type TexturePaint,
} from "./edit-model";
import type { EditTool, useEditor } from "./editor-state";
import type { EditMutations } from "./use-edit-mutations";

/**
 * Terrain tools (map editor ME9, bead dcm-5rhs.13): brushes (square, round, soft; size 1-5), the fill bucket, the
 * rectangle, the polygon and the line (paths, rivers) for every paint tool: Terrain, Block sight, Erase terrain and
 * Clear sight (the fill bucket for Terrain only). A brush stroke, fill or rectangle is the squares it covers, sent as
 * one `paintCells` intent (`useEditMutations().paint`), so it is one undo step and movement still reads one terrain per
 * square. MF4 (bead dcm-5rhs.19): a Terrain polygon or line (Path, River) is stored as a layout area instead
 * (`combatMapAreaEdit.insert`, one undo step, undone by `remove`), so the Areas tool can select and reshape it; the
 * erasers, Block sight and texture shapes stay painted squares. The pure geometry lives in `edit-model.ts`.
 */

type Editor = ReturnType<typeof useEditor>;
/** What a paint tool lays down: a value of `paintCells`, or a texture (Sprites style). */
export type StrokePaint = PaintValue | TexturePaint;

/** The paint tools (the gesture reducer's "paint" family). */
const PAINT_TOOLS: ReadonlySet<EditTool> = new Set<EditTool>(["terrain", "block", "eraseTerrain", "eraseBlock"]);
export const isPaintTool = (tool: EditTool): boolean => PAINT_TOOLS.has(tool);

/** The shape a paint tool uses: the fill bucket is the Terrain tool's only; another tool falls back to the brush. */
export const shapeFor = (tool: EditTool, shape: PaintShape): PaintShape => (shape === "fill" && tool !== "terrain" ? "brush" : shape);

/** What the tool paints: the picked texture (Sprites style) or terrain, a sight blocker, or an eraser. */
export function paintFor(tool: EditTool, editor: Pick<Editor, "terrain" | "texture">, spritesActive: boolean): StrokePaint {
  if (tool === "terrain") return spritesActive && editor.texture !== null ? { layer: "texture", texture: editor.texture } : editor.terrain;
  return tool as PaintValue;
}

/** The edits the terrain tools send. */
export type TerrainEdits = Pick<EditMutations, "paint" | "paintTexture" | "addAreas">;
/** What the terrain tools read of the map: its size and painted layers (to erase what would hide a new area). */
type ShapeLayout = Pick<CombatMapLayout, "w" | "h" | "cells" | "textureCells">;

/** The undo step's name of a fill or shape. */
function shapeLabel(shape: PaintShape, paint: StrokePaint): string | undefined {
  switch (shape) {
    case "fill":
      return "Fill";
    case "rect":
      return "Rectangle";
    case "poly":
      return "Polygon";
    case "line":
      return paint === "path" ? "Path" : paint === "water" || paint === "deep" ? "River" : "Line";
    default:
      return undefined;
  }
}

/** Sends the squares as one intent and one undo step. */
export function commitPaint(edits: Pick<EditMutations, "paint" | "paintTexture">, paint: StrokePaint, squares: number[], shape: PaintShape): void {
  if (squares.length === 0) return;
  const label = shapeLabel(shape, paint);
  if (typeof paint === "string") edits.paint(squares, paint, label);
  else edits.paintTexture(squares, paint.texture, label);
}

/** A plain terrain (not an eraser, a sight blocker or a texture): what a layout area can carry. */
const isAreaTerrain = (paint: StrokePaint): paint is Terrain => typeof paint === "string" && paint !== "block" && paint !== "eraseTerrain" && paint !== "eraseBlock";

/**
 * Sends a finished polygon or line (MF4). A plain terrain becomes layout areas (`shapeAreas`: a polygon, a path, and a
 * River's deep channel), with the painted squares under it erased (they are drawn over areas), in one undo step.
 * Anything else (an eraser, Block sight, a texture) stays the squares it covers, one `paintCells` intent.
 */
export function commitShape(edits: TerrainEdits, paint: StrokePaint, shape: "poly" | "line", points: readonly ShapePoint[], width: number, layout: ShapeLayout): void {
  const squares = shapeSquares(shape, points, width, layout.w, layout.h);
  if (squares.length === 0) return;
  if (isAreaTerrain(paint)) {
    const areas = shapeAreas(shape, points, width, paint);
    if (areas.length > 0) {
      edits.addAreas(areas, shapeLabel(shape, paint)!, paintedAmong(squares, layout.cells, layout.textureCells, layout.w));
      return;
    }
  }
  commitPaint(edits, paint, squares, shape);
}

// ---------------------------------------------------------------- the panel

const SHAPE_LABEL: Readonly<Record<PaintShape, string>> = { brush: "Brush", fill: "Fill", rect: "Rectangle", poly: "Polygon", line: "Line" };
const SHAPE_HINT: Readonly<Record<PaintShape, string>> = {
  brush: "Drag over the map to paint.",
  fill: "Click a square: every touching square of the same terrain is filled.",
  rect: "Drag from one corner to the other.",
  poly: "Click each corner; click the first corner, double-click or Done to finish.",
  line: "Click each point; double-click or Done to finish. Width is the size.",
};
const KIND_LABEL: Readonly<Record<BrushKind, string>> = { square: "Square", round: "Round", soft: "Soft" };

/**
 * Quick picks for a line: a path, a river. The River is a water line exactly as wide as gets a deep-water channel
 * (answer C4, bead dcm-5rhs.25), so finishing it adds the channel the same way any 3+ wide water line does
 * (`shapeAreas`).
 */
export const LINE_PRESETS: readonly { label: string; terrain: Terrain; width: (typeof BRUSHES)[number] }[] = [
  { label: "Path", terrain: "path", width: 2 },
  { label: "River", terrain: "water", width: RIVER_CHANNEL_MIN_WIDTH },
];

/**
 * The paint tools' options in the Edit tools card: shape, brush footprint and size (a line's width), the polygon or
 * line being drawn (Done, Undo point, Cancel) and, for Terrain, Path and River.
 */
export function TerrainToolOptions({
  tool,
  editor,
  edits,
  layout,
  spritesActive,
}: {
  tool: EditTool;
  editor: Editor;
  edits: TerrainEdits;
  layout: ShapeLayout;
  spritesActive: boolean;
}) {
  const mode = editor.paintMode;
  const shape = shapeFor(tool, mode.shape);
  const shapes = (Object.keys(SHAPE_LABEL) as PaintShape[]).filter((s) => s !== "fill" || tool === "terrain");
  const drawing = (shape === "poly" || shape === "line") && mode.points.length > 0;
  const finish = () => finishShape(tool, editor, edits, layout, spritesActive);
  return (
    <div className="cm-ed-sub" data-testid="combat-terrain-tools">
      <div className="cm-row cm-ed-brushes" role="group" aria-label="Shape">
        <span className="cm-lbl">Shape</span>
        {shapes.map((s) => (
          <BrandButton key={s} type="button" variant="tool" size="sm" aria-pressed={shape === s} onClick={() => editor.setPaintMode({ ...mode, shape: s, points: [] })}>
            {SHAPE_LABEL[s]}
          </BrandButton>
        ))}
      </div>
      <span className="cm-muted cm-ed-note">{SHAPE_HINT[shape]}</span>
      {(shape === "poly" || shape === "line") && isAreaTerrain(paintFor(tool, editor, spritesActive)) ? (
        <span className="cm-muted cm-ed-note">It becomes a terrain area: reshape it later with ⬠ Areas.</span>
      ) : null}
      {shape === "brush" ? (
        <div className="cm-row cm-ed-brushes" role="group" aria-label="Brush shape">
          <span className="cm-lbl">Tip</span>
          {BRUSH_KINDS.map((k) => (
            <BrandButton key={k} type="button" variant="tool" size="sm" aria-pressed={mode.brushKind === k} onClick={() => editor.setPaintMode({ ...mode, brushKind: k })}>
              {KIND_LABEL[k]}
            </BrandButton>
          ))}
        </div>
      ) : null}
      {shape === "brush" || shape === "line" ? (
        <div className="cm-row cm-ed-brushes" role="group" aria-label={shape === "line" ? "Line width" : "Brush size"}>
          <span className="cm-lbl">{shape === "line" ? "Width" : "Size"}</span>
          {BRUSHES.map((n) => (
            <BrandButton
              key={n}
              type="button"
              variant="tool"
              size="sm"
              icon
              aria-pressed={editor.brush === n}
              aria-label={
                shape === "line" ? `Width ${n} ${n === 1 ? "square" : "squares"}` : mode.brushKind === "square" ? `Brush ${n} × ${n} squares` : `Brush radius ${n}`
              }
              onClick={() => editor.setBrush(n)}
            >
              {n}
            </BrandButton>
          ))}
        </div>
      ) : null}
      {shape === "line" && tool === "terrain" ? (
        <div className="cm-row cm-ed-brushes" role="group" aria-label="Line presets">
          {LINE_PRESETS.map((p) => (
            <BrandButton
              key={p.label}
              type="button"
              variant="neutral"
              size="sm"
              aria-pressed={editor.texture === null && editor.terrain === p.terrain && editor.brush === p.width}
              onClick={() => {
                editor.setTerrain(p.terrain);
                editor.setBrush(p.width);
              }}
            >
              {p.label}
            </BrandButton>
          ))}
        </div>
      ) : null}
      {drawing ? (
        <div className="cm-row cm-ed-brushes" role="group" aria-label={shape === "poly" ? "Polygon" : "Line"}>
          <span className="cm-lbl" aria-live="polite">
            {mode.points.length} {mode.points.length === 1 ? "point" : "points"}
          </span>
          <BrandButton type="button" variant="neutral" size="sm" disabled={mode.points.length < minShapePoints(shape)} title="Done (Enter)" onClick={finish}>
            Done
          </BrandButton>
          <BrandButton type="button" variant="neutral" size="sm" title="Undo point (Backspace)" onClick={() => editor.setPaintMode({ ...mode, points: mode.points.slice(0, -1) })}>
            Undo point
          </BrandButton>
          <BrandButton type="button" variant="cancel" size="sm" title="Cancel (Esc)" onClick={() => editor.setPaintMode({ ...mode, points: [] })}>
            Cancel
          </BrandButton>
        </div>
      ) : null}
    </div>
  );
}

/** Paints the polygon or line being drawn and clears it (nothing while it has too few points). */
function finishShape(
  tool: EditTool,
  editor: Editor,
  edits: TerrainEdits,
  layout: ShapeLayout,
  spritesActive: boolean,
): boolean {
  const mode = editor.paintMode;
  const shape = shapeFor(tool, mode.shape);
  if ((shape !== "poly" && shape !== "line") || mode.points.length < minShapePoints(shape)) return false;
  const paint = paintFor(tool, editor, spritesActive);
  commitShape(edits, paint, shape, mode.points, editor.brush, layout);
  editor.setPaintMode({ ...mode, points: [] });
  return true;
}

// ---------------------------------------------------------------- the map layer

/** Overlay colours of a stroke or shape being drawn (the editor layer's). */
const COLORS = {
  terrain: "rgba(227,180,90,0.45)",
  block: "rgba(200,40,60,0.4)",
  erase: "rgba(240,240,240,0.35)",
  outline: "rgba(227,180,90,0.95)",
  /** A River's deep-water channel, over the terrain colour. */
  channel: "rgba(34,80,140,0.45)",
};

const colorOf = (paint: StrokePaint) => (paint === "block" ? COLORS.block : paint === "eraseTerrain" || paint === "eraseBlock" ? COLORS.erase : COLORS.terrain);

/** Fills squares on the overlay. */
function drawSquares(canvas: HTMLCanvasElement, squares: readonly number[], w: number, cell: number, color: string) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = color;
  for (const s of squares) ctx.fillRect((s % w) * cell, Math.floor(s / w) * cell, cell, cell);
}

/**
 * Draws a polygon's or line's points and the squares it would paint: the whole shape, filled polygon or full-width
 * line, with a water line's deep channel (answer C6). `points` include the pointer's (`previewShapePoints`).
 */
function drawShape(canvas: HTMLCanvasElement, shape: "poly" | "line", points: readonly ShapePoint[], width: number, w: number, h: number, cell: number, u: number, paint: StrokePaint) {
  const ctx = canvas.getContext("2d");
  if (!ctx || points.length === 0) return;
  drawSquares(canvas, shapeSquares(shape, points, width, w, h), w, cell, colorOf(paint));
  if (shape === "line" && isAreaTerrain(paint)) {
    // The deep channel `shapeAreas` adds to a water line 3+ wide (the areas after the line itself).
    for (const a of shapeAreas(shape, points, width, paint).slice(1)) drawSquares(canvas, lineSquares(points, a.width ?? 0, w, h), w, cell, COLORS.channel);
  }
  ctx.strokeStyle = COLORS.outline;
  ctx.fillStyle = COLORS.outline;
  ctx.lineWidth = 2 * u;
  ctx.setLineDash([6 * u, 4 * u]);
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x * cell, y * cell) : ctx.lineTo(x * cell, y * cell)));
  if (shape === "poly" && points.length > 2) ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);
  for (const [x, y] of points) {
    ctx.beginPath();
    ctx.arc(x * cell, y * cell, 4 * u, 0, Math.PI * 2);
    ctx.fill();
  }
}

type Square = { x: number; y: number };

/** A stroke or shape in progress: what it paints, where it started, the last point and the squares so far. */
type Active = { paint: StrokePaint; shape: PaintShape; start: Square; last: Square; seed: number; squares: Set<number> };

export type TerrainStroke = {
  /** A paint gesture's stroke effect at a point (squares). */
  onStroke: (phase: "start" | "add" | "end" | "cancel", p: Square) => void;
  /** Draws the polygon or line being drawn over the overlay (after the overlay itself), up to the pointer. */
  drawPending: (canvas: HTMLCanvasElement) => void;
  /**
   * The pointer moved over the map (squares) with no button down, or left it (null): the polygon or line being drawn
   * is previewed up to it (answer C6). A press-and-drag moves the preview through `onStroke` itself.
   */
  hover: (p: Square | null) => void;
  /** Enter finishes a polygon or line, Backspace takes its last point back, Escape drops it; true when handled. */
  onKey: (e: KeyboardEvent) => boolean;
};

/**
 * The paint tools on the map (editor layer): brush strokes stamped along the pointer's path, the fill bucket (stopped
 * by `walls`, answer C3), the rectangle dragged out, and polygons and lines clicked point by point, previewed whole up
 * to the pointer (answer C6). `redraw` repaints the overlay (dropping any preview). Works the same with mouse, pen and
 * touch: it acts on the gesture reducer's stroke effects only, so a second finger (pinch) cancels a stroke or
 * rectangle and adds no point.
 */
export function useTerrainStroke({
  tool,
  editor,
  edits,
  layout,
  cells,
  walls,
  spritesActive,
  canvas,
  cell,
  u,
  redraw,
}: {
  tool: EditTool;
  editor: Editor;
  edits: TerrainEdits;
  layout: Pick<CombatMapLayout, "w" | "h" | "base" | "areas" | "cells" | "textureCells">;
  /** Painted terrain by square key (the map view's decoded cells). */
  cells: { paint: Readonly<Record<string, string>> };
  /** The map's drawn wall runs (the GM's view): the fill bucket stops at those that block movement. */
  walls?: readonly WallRun[];
  spritesActive: boolean;
  canvas: RefObject<HTMLCanvasElement | null>;
  cell: number;
  u: number;
  redraw: () => void;
}): TerrainStroke {
  const active = useRef<Active | null>(null);
  /** When the last point of a polygon or line was added (a quick second tap on it finishes the shape). */
  const lastTap = useRef<number | null>(null);
  /** Where the pointer is (snapped like a shape point), for the preview; null off the map. */
  const pointer = useRef<ShapePoint | null>(null);
  const { w, h } = layout;
  const mode = editor.paintMode;
  const shape = shapeFor(tool, mode.shape);
  const drawing = (shape === "poly" || shape === "line") && mode.points.length > 0 && isPaintTool(tool);

  function drawPending(c: HTMLCanvasElement) {
    if (drawing) drawShape(c, shape, previewShapePoints(mode.points, pointer.current), editor.brush, w, h, cell, u, paintFor(tool, editor, spritesActive));
  }

  /** Moves the preview's pointer; repaints when a shape is being drawn and the snapped point changed. */
  function movePointer(p: Square | null) {
    const next = p === null || p.x < 0 || p.y < 0 || p.x > w || p.y > h ? null : shapePoint(p.x, p.y, w, h);
    const before = pointer.current;
    pointer.current = next;
    if (!drawing || (before === null ? next === null : next !== null && before[0] === next[0] && before[1] === next[1])) return;
    redraw();
  }

  function onStroke(phase: "start" | "add" | "end" | "cancel", p: Square) {
    const c = canvas.current;
    if (shape === "poly" || shape === "line") movePointer(phase === "cancel" ? null : p);
    if (phase === "start") {
      const paint = paintFor(tool, editor, spritesActive);
      const a: Active = { paint, shape, start: p, last: p, seed: (Math.random() * 0x7fffffff) | 0, squares: new Set() };
      active.current = a;
      if (shape === "brush") {
        const added = brushSegment(null, p, editor.brush, w, h, mode.brushKind, a.seed);
        for (const s of added) a.squares.add(s);
        if (c) drawSquares(c, added, w, cell, colorOf(paint));
      }
      return;
    }
    const a = active.current;
    if (!a) return;
    if (phase === "add") {
      if (a.shape === "brush") {
        const added = brushSegment(a.last, p, editor.brush, w, h, mode.brushKind, a.seed).filter((s) => !a.squares.has(s));
        for (const s of added) a.squares.add(s);
        if (added.length > 0 && c) drawSquares(c, added, w, cell, colorOf(a.paint));
      } else if (a.shape === "rect") {
        redraw();
        if (c) drawSquares(c, rectSquares(a.start.x, a.start.y, p.x, p.y, w, h), w, cell, colorOf(a.paint));
      }
      a.last = p;
      return;
    }
    active.current = null;
    if (phase === "cancel") {
      redraw();
      return;
    }
    switch (a.shape) {
      case "brush":
        // One write per stroke: every touched square in one intent and one undo step.
        commitPaint(edits, a.paint, [...a.squares], "brush");
        break;
      case "fill":
        commitPaint(edits, a.paint, fillRegion(fillKeys(layout, cells.paint, layout.textureCells), a.start.x, a.start.y, w, h, walls ?? null), "fill");
        break;
      case "rect":
        commitPaint(edits, a.paint, rectSquares(a.start.x, a.start.y, p.x, p.y, w, h), "rect");
        break;
      case "poly":
      case "line": {
        const at = shapePoint(p.x, p.y, w, h);
        const now = performance.now();
        const action = shapeTap(a.shape, mode.points, at, now, lastTap.current);
        if (action === "finish") {
          lastTap.current = null;
          finishShape(tool, editor, edits, layout, spritesActive);
        } else if (action === "add") {
          lastTap.current = now;
          editor.setPaintMode({ ...mode, points: [...mode.points, at] });
        }
        break;
      }
    }
    redraw();
  }

  function onKey(e: KeyboardEvent): boolean {
    if ((shape !== "poly" && shape !== "line") || mode.points.length === 0 || !isPaintTool(tool)) return false;
    if (e.key === "Enter") {
      e.preventDefault();
      finishShape(tool, editor, edits, layout, spritesActive);
      return true;
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      editor.setPaintMode({ ...mode, points: mode.points.slice(0, -1) });
      return true;
    }
    if (e.key === "Escape") {
      editor.setPaintMode({ ...mode, points: [] });
      return true;
    }
    return false;
  }

  return { onStroke, drawPending, hover: movePointer, onKey };
}
