/**
 * The map editor's one selection model and its pointer gestures (plan map-editor ME6). Pure: no React, no DOM, so
 * every rule is unit-tested with mouse, pen and touch input.
 *
 * Selection: objects and wall runs, by id. Click selects one; Shift + click (or a touch long-press) adds or takes
 * one away; dragging over empty map draws a box that selects what lies inside it (with Shift / after a long-press
 * it adds to the selection). Ids are history names (`history.ts`), so the selection follows an object that undo
 * re-created; `visibleSelection` keeps only what is on the map now.
 *
 * Gestures (`reduceGesture`): one pointer paints, places, selects, drags the selection or draws a box, depending on
 * the tool; a second finger turns the touch into a two-finger pan and pinch zoom, cancelling what the first finger
 * started. Mouse right / middle buttons, and mouse or pen with the Move view tool, are left to the map board (it pans).
 */

// ---------------------------------------------------------------- selection

export type SelectionKind = "object" | "wall";
export type SelectionItem = { readonly type: SelectionKind; readonly id: string };
export type Selection = readonly SelectionItem[];

export const EMPTY_SELECTION: Selection = [];

const same = (a: SelectionItem, b: SelectionItem) => a.type === b.type && a.id === b.id;

export const isSelected = (sel: Selection, item: SelectionItem): boolean => sel.some((s) => same(s, item));

/** A click (`additive`: Shift + click or a long-press) on an item, or on empty map (`item` null). */
export function clickSelect(sel: Selection, item: SelectionItem | null, additive: boolean): Selection {
  if (item === null) return additive ? sel : EMPTY_SELECTION;
  if (!additive) return [item];
  return isSelected(sel, item) ? sel.filter((s) => !same(s, item)) : [...sel, item];
}

/** What a drag that starts on `item` moves: the selection when the item is in it, else the item alone. */
export function dragSelection(sel: Selection, item: SelectionItem): Selection {
  return isSelected(sel, item) ? sel : [item];
}

export type Rect = { x0: number; y0: number; x1: number; y1: number };

/** A rectangle with its corners in order. */
export function normRect(r: Rect): Rect {
  return { x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1), x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1) };
}

const inRect = (r: Rect, x: number, y: number) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;

type Placed = { readonly _id: string; readonly x: number; readonly y: number; readonly kind?: string };
type Run = { readonly _id: string; readonly points: readonly (readonly number[])[] };

/**
 * A box drawn in map squares: the objects whose centre lies in it and the runs that lie in it whole (Figma's rule,
 * so a long wall is not grabbed by a box touching one end). `additive` adds them to `sel`. A ship hull is never
 * picked, as with a click (`objectAt`).
 */
export function boxSelect(sel: Selection, rect: Rect, objects: readonly Placed[], walls: readonly Run[], additive: boolean): Selection {
  const r = normRect(rect);
  const picked: SelectionItem[] = [
    ...objects.filter((o) => o.kind !== "hull" && inRect(r, o.x, o.y)).map((o) => ({ type: "object" as const, id: o._id })),
    ...walls.filter((w) => w.points.length > 0 && w.points.every((p) => inRect(r, p[0]!, p[1]!))).map((w) => ({ type: "wall" as const, id: w._id })),
  ];
  if (!additive) return picked;
  return [...sel, ...picked.filter((p) => !isSelected(sel, p))];
}

/** Every object and run on the map (Ctrl + A). */
export function selectAll(objects: readonly Placed[], walls: readonly Run[]): Selection {
  return [...objects.filter((o) => o.kind !== "hull").map((o) => ({ type: "object" as const, id: o._id })), ...walls.map((w) => ({ type: "wall" as const, id: w._id }))];
}

/**
 * The selection as it is on the map now: each id resolved through the history's aliases (`resolve`), and only the
 * items the map still holds.
 */
export function visibleSelection(sel: Selection, resolve: (id: string) => string, objectIds: ReadonlySet<string>, wallIds: ReadonlySet<string>): Selection {
  const out: SelectionItem[] = [];
  for (const s of sel) {
    const id = resolve(s.id);
    const item = { type: s.type, id };
    if ((s.type === "object" ? objectIds : wallIds).has(id) && !isSelected(out, item)) out.push(item);
  }
  return out;
}

export const selectedIds = (sel: Selection, type: SelectionKind): string[] => sel.filter((s) => s.type === type).map((s) => s.id);

/** How close (squares) a press must come to a run to pick it. */
export const WALL_PICK_SQUARES = 0.3;

/** Distance from (x, y) to the segment a-b. */
function segmentDistance(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/** The run under a point (squares), nearest first, within `tolerance` squares; null when none is that close. */
export function wallAt<T extends Run>(walls: readonly T[], x: number, y: number, tolerance = WALL_PICK_SQUARES): T | null {
  let best: T | null = null;
  let bestD = tolerance;
  for (const w of walls) {
    for (let i = 0; i + 1 < w.points.length; i++) {
      const a = w.points[i]!;
      const b = w.points[i + 1]!;
      const d = segmentDistance(x, y, a[0]!, a[1]!, b[0]!, b[1]!);
      if (d <= bestD) {
        bestD = d;
        best = w;
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------- gestures

export type PointerKind = "mouse" | "pen" | "touch";

/** How the editor layer treats a single pointer: the tool's family. */
export type GestureTool = "pan" | "select" | "object" | "paint";

/** Client pixels a pointer may wander before a press becomes a drag (a finger wanders more). */
export const SLOP_PX: Readonly<Record<PointerKind, number>> = { mouse: 3, pen: 4, touch: 8 };
/** How long a still finger becomes a long-press (adds to the selection, as Shift + click does). */
export const LONG_PRESS_MS = 500;

export type GestureInput =
  | { type: "down"; id: number; pointer: PointerKind; button: number; x: number; y: number; t: number; shift: boolean; hit: SelectionItem | null }
  | { type: "move"; id: number; x: number; y: number; t: number }
  | { type: "up"; id: number; x: number; y: number; t: number }
  | { type: "cancel"; id: number }
  | { type: "tick"; t: number };

/** What the layer does in answer. Positions are client pixels; the layer turns them into squares. */
export type GestureEffect =
  | { type: "stroke"; phase: "start" | "add" | "end" | "cancel"; x: number; y: number }
  | { type: "click"; item: SelectionItem | null; additive: boolean; x: number; y: number }
  | { type: "drag"; phase: "start" | "move" | "end" | "cancel"; item: SelectionItem; additive: boolean; x0: number; y0: number; x: number; y: number }
  | { type: "box"; phase: "move" | "end" | "cancel"; additive: boolean; x0: number; y0: number; x: number; y: number }
  | { type: "longpress"; item: SelectionItem | null; x: number; y: number }
  | { type: "pan"; dx: number; dy: number }
  | { type: "zoom"; factor: number; cx: number; cy: number };

type Point = { id: number; x: number; y: number };

export type GestureState =
  | { mode: "idle" }
  /** A press that has not moved past the slop yet. */
  | { mode: "press"; id: number; pointer: PointerKind; x0: number; y0: number; t0: number; hit: SelectionItem | null; additive: boolean; longPressed: boolean }
  /** `x`, `y`: the pointer's last position (a pinch starts from it). */
  | { mode: "stroke"; id: number; pointer: PointerKind; x: number; y: number }
  | { mode: "drag"; id: number; pointer: PointerKind; item: SelectionItem; additive: boolean; x0: number; y0: number; x: number; y: number }
  | { mode: "box"; id: number; pointer: PointerKind; additive: boolean; x0: number; y0: number; x: number; y: number }
  | { mode: "pan"; id: number; x: number; y: number }
  | { mode: "pinch"; a: Point; b: Point }
  /** After a pinch: the fingers still down are ignored until they lift (no stray stroke). */
  | { mode: "rest"; ids: number[] };

export const IDLE: GestureState = { mode: "idle" };

export type GestureResult = { state: GestureState; effects: GestureEffect[]; handled: boolean };

const result = (state: GestureState, effects: GestureEffect[] = [], handled = true): GestureResult => ({ state, effects, handled });

/** The pointer id(s) a state is following. */
function pointerIds(s: GestureState): number[] {
  switch (s.mode) {
    case "idle":
      return [];
    case "pinch":
      return [s.a.id, s.b.id];
    case "rest":
      return s.ids;
    default:
      return [s.id];
  }
}

/** Stops what one pointer started, so a second finger can pinch: nothing is committed. */
function cancelEffects(s: GestureState): GestureEffect[] {
  switch (s.mode) {
    case "stroke":
      return [{ type: "stroke", phase: "cancel", x: s.x, y: s.y }];
    case "drag":
      return [{ type: "drag", phase: "cancel", item: s.item, additive: s.additive, x0: s.x0, y0: s.y0, x: s.x, y: s.y }];
    case "box":
      return [{ type: "box", phase: "cancel", additive: s.additive, x0: s.x0, y0: s.y0, x: s.x, y: s.y }];
    default:
      return [];
  }
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * The editor layer's pointer state machine. `tool` decides what one pointer does:
 * - `paint` (terrain, sight blockers, erasers): a stroke from press to release.
 * - `select` and `object`: a press on an item then a drag moves the selection; on empty map a drag draws a box; a press
 *   released in place is a click (the layer selects, or with `object` on empty map places the picked object).
 * - `pan` (Move view): a finger pans the map; mouse and pen are left to the map board (`handled: false`).
 * In every tool a second finger turns the gesture into a two-finger pan and pinch zoom.
 */
export function reduceGesture(state: GestureState, input: GestureInput, tool: GestureTool): GestureResult {
  switch (input.type) {
    case "down": {
      const busy = pointerIds(state);
      if (busy.length > 0) {
        // A second finger: pinch. Anything else while busy (a second mouse button, a palm) is ignored.
        if (input.pointer === "touch" && busy.length === 1 && state.mode !== "rest" && state.mode !== "pinch") {
          const first = firstPoint(state);
          if (first === null) return result(state);
          return result({ mode: "pinch", a: first, b: { id: input.id, x: input.x, y: input.y } }, cancelEffects(state));
        }
        if (state.mode === "rest" && input.pointer === "touch") return result({ mode: "rest", ids: [...state.ids, input.id] });
        return result(state);
      }
      if (input.pointer === "mouse" && input.button !== 0) return result(state, [], false);
      if (tool === "pan") {
        if (input.pointer !== "touch") return result(state, [], false);
        return result({ mode: "pan", id: input.id, x: input.x, y: input.y });
      }
      if (tool === "paint") {
        return result({ mode: "stroke", id: input.id, pointer: input.pointer, x: input.x, y: input.y }, [{ type: "stroke", phase: "start", x: input.x, y: input.y }]);
      }
      return result({ mode: "press", id: input.id, pointer: input.pointer, x0: input.x, y0: input.y, t0: input.t, hit: input.hit, additive: input.shift, longPressed: false });
    }
    case "move": {
      switch (state.mode) {
        case "stroke":
          return input.id === state.id ? result({ ...state, x: input.x, y: input.y }, [{ type: "stroke", phase: "add", x: input.x, y: input.y }]) : result(state);
        case "pan": {
          if (input.id !== state.id) return result(state);
          return result({ ...state, x: input.x, y: input.y }, [{ type: "pan", dx: input.x - state.x, dy: input.y - state.y }]);
        }
        case "pinch": {
          const a = state.a.id === input.id ? { ...state.a, x: input.x, y: input.y } : state.a;
          const b = state.b.id === input.id ? { ...state.b, x: input.x, y: input.y } : state.b;
          if (a === state.a && b === state.b) return result(state);
          const m0 = mid(state.a, state.b);
          const m1 = mid(a, b);
          const d0 = dist(state.a, state.b);
          const d1 = dist(a, b);
          const effects: GestureEffect[] = [];
          if (m1.x !== m0.x || m1.y !== m0.y) effects.push({ type: "pan", dx: m1.x - m0.x, dy: m1.y - m0.y });
          if (d0 > 0 && d1 > 0 && d1 !== d0) effects.push({ type: "zoom", factor: d1 / d0, cx: m1.x, cy: m1.y });
          return result({ mode: "pinch", a, b }, effects);
        }
        case "press": {
          if (input.id !== state.id) return result(state);
          if (Math.hypot(input.x - state.x0, input.y - state.y0) <= SLOP_PX[state.pointer]) return result(state);
          if (state.hit !== null) {
            const drag = { mode: "drag" as const, id: state.id, pointer: state.pointer, item: state.hit, additive: state.additive, x0: state.x0, y0: state.y0, x: input.x, y: input.y };
            return result(drag, [
              { type: "drag", phase: "start", item: state.hit, additive: state.additive, x0: state.x0, y0: state.y0, x: input.x, y: input.y },
              { type: "drag", phase: "move", item: state.hit, additive: state.additive, x0: state.x0, y0: state.y0, x: input.x, y: input.y },
            ]);
          }
          const box = { mode: "box" as const, id: state.id, pointer: state.pointer, additive: state.additive, x0: state.x0, y0: state.y0, x: input.x, y: input.y };
          return result(box, [{ type: "box", phase: "move", additive: state.additive, x0: state.x0, y0: state.y0, x: input.x, y: input.y }]);
        }
        case "drag":
          return input.id === state.id
            ? result({ ...state, x: input.x, y: input.y }, [{ type: "drag", phase: "move", item: state.item, additive: state.additive, x0: state.x0, y0: state.y0, x: input.x, y: input.y }])
            : result(state);
        case "box":
          return input.id === state.id ? result({ ...state, x: input.x, y: input.y }, [{ type: "box", phase: "move", additive: state.additive, x0: state.x0, y0: state.y0, x: input.x, y: input.y }]) : result(state);
        default:
          return result(state, [], state.mode !== "idle");
      }
    }
    case "up": {
      switch (state.mode) {
        case "stroke":
          return input.id === state.id ? result(IDLE, [{ type: "stroke", phase: "end", x: input.x, y: input.y }]) : result(state);
        case "pan":
          return input.id === state.id ? result(IDLE) : result(state);
        case "press": {
          if (input.id !== state.id) return result(state);
          // A long-press already toggled the item: lifting the finger does nothing more.
          if (state.longPressed) return result(IDLE);
          return result(IDLE, [{ type: "click", item: state.hit, additive: state.additive, x: state.x0, y: state.y0 }]);
        }
        case "drag":
          return input.id === state.id
            ? result(IDLE, [{ type: "drag", phase: "end", item: state.item, additive: state.additive, x0: state.x0, y0: state.y0, x: input.x, y: input.y }])
            : result(state);
        case "box":
          return input.id === state.id ? result(IDLE, [{ type: "box", phase: "end", additive: state.additive, x0: state.x0, y0: state.y0, x: input.x, y: input.y }]) : result(state);
        case "pinch": {
          if (input.id !== state.a.id && input.id !== state.b.id) return result(state);
          const other = input.id === state.a.id ? state.b.id : state.a.id;
          return result({ mode: "rest", ids: [other] });
        }
        case "rest": {
          const ids = state.ids.filter((id) => id !== input.id);
          return result(ids.length === 0 ? IDLE : { mode: "rest", ids });
        }
        default:
          return result(state, [], false);
      }
    }
    case "cancel": {
      if (!pointerIds(state).includes(input.id)) return result(state, [], state.mode !== "idle");
      if (state.mode === "pinch") return result({ mode: "rest", ids: [state.a.id === input.id ? state.b.id : state.a.id] });
      if (state.mode === "rest") {
        const ids = state.ids.filter((id) => id !== input.id);
        return result(ids.length === 0 ? IDLE : { mode: "rest", ids });
      }
      return result(IDLE, cancelEffects(state));
    }
    case "tick": {
      // A finger held still: a long-press adds the item under it to the selection (or takes it away), and a box drawn
      // after it adds to the selection too.
      if (state.mode !== "press" || state.pointer !== "touch" || state.longPressed || input.t - state.t0 < LONG_PRESS_MS) return result(state);
      return result({ ...state, longPressed: true, additive: true }, [{ type: "longpress", item: state.hit, x: state.x0, y: state.y0 }]);
    }
  }
}

/** The one pointer a single-pointer state follows, as a point for a pinch. */
function firstPoint(s: GestureState): Point | null {
  switch (s.mode) {
    case "press":
      return { id: s.id, x: s.x0, y: s.y0 };
    case "pan":
      return { id: s.id, x: s.x, y: s.y };
    case "stroke":
    case "drag":
    case "box":
      return { id: s.id, x: s.x, y: s.y };
    default:
      return null;
  }
}
