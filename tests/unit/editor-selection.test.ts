import { describe, expect, it } from "vitest";

import {
  boxSelect,
  clickSelect,
  dragSelection,
  IDLE,
  LONG_PRESS_MS,
  reduceGesture,
  selectAll,
  SLOP_PX,
  visibleSelection,
  wallAt,
  type GestureEffect,
  type GestureInput,
  type GestureState,
  type GestureTool,
  type PointerKind,
  type SelectionItem,
} from "../../src/components/combat-map/editor/selection";

const obj = (id: string): SelectionItem => ({ type: "object", id });
const run = (id: string): SelectionItem => ({ type: "wall", id });

describe("selection model", () => {
  it("click selects one, Shift + click adds and takes away, a click on empty map clears", () => {
    let sel = clickSelect([], obj("a"), false);
    expect(sel).toEqual([obj("a")]);
    sel = clickSelect(sel, run("w"), true);
    expect(sel).toEqual([obj("a"), run("w")]);
    sel = clickSelect(sel, obj("a"), true);
    expect(sel).toEqual([run("w")]);
    expect(clickSelect(sel, null, true)).toEqual(sel);
    expect(clickSelect(sel, null, false)).toEqual([]);
    expect(clickSelect([obj("a"), obj("b")], obj("b"), false)).toEqual([obj("b")]);
  });

  it("a drag moves the whole selection when it starts on a selected item, else that item alone", () => {
    expect(dragSelection([obj("a"), obj("b")], obj("b"))).toEqual([obj("a"), obj("b")]);
    expect(dragSelection([obj("a")], obj("c"))).toEqual([obj("c")]);
  });

  it("a box picks objects by their centre and runs that lie in it whole; Shift adds", () => {
    const objects = [
      { _id: "in", kind: "tree", x: 2, y: 2 },
      { _id: "out", kind: "rock", x: 9, y: 9 },
      { _id: "hull", kind: "hull", x: 3, y: 3 },
    ];
    const walls = [
      { _id: "inside", points: [[1, 1], [4, 1]] },
      { _id: "across", points: [[1, 1], [8, 1]] },
    ];
    expect(boxSelect([obj("x")], { x0: 5, y0: 5, x1: 0, y1: 0 }, objects, walls, false)).toEqual([obj("in"), run("inside")]);
    expect(boxSelect([obj("x")], { x0: 0, y0: 0, x1: 5, y1: 5 }, objects, walls, true)).toEqual([obj("x"), obj("in"), run("inside")]);
    expect(selectAll(objects, walls)).toEqual([obj("in"), obj("out"), run("inside"), run("across")]);
  });

  it("shows the selection through the history's aliases and drops what is gone", () => {
    const resolve = (id: string) => ({ "new:1": "o9", p1: "d1" })[id] ?? id;
    const sel = [obj("new:1"), obj("p1"), obj("gone"), run("w1"), obj("d1")];
    expect(visibleSelection(sel, resolve, new Set(["o9", "d1"]), new Set(["w1"]))).toEqual([obj("o9"), obj("d1"), run("w1")]);
  });

  it("picks the nearest run within reach of a press", () => {
    const walls = [
      { _id: "a", points: [[0, 0], [4, 0]] },
      { _id: "b", points: [[0, 0.5], [4, 0.5]] },
    ];
    expect(wallAt(walls, 2, 0.1)?._id).toBe("a");
    expect(wallAt(walls, 2, 0.4)?._id).toBe("b");
    expect(wallAt(walls, 2, 2)).toBeNull();
  });
});

// ---------------------------------------------------------------- gestures

/** Feeds inputs through the reducer; returns every effect and the final state. */
function play(tool: GestureTool, inputs: GestureInput[], start: GestureState = IDLE) {
  let state = start;
  const effects: GestureEffect[] = [];
  const handled: boolean[] = [];
  for (const input of inputs) {
    const out = reduceGesture(state, input, tool);
    state = out.state;
    effects.push(...out.effects);
    handled.push(out.handled);
  }
  return { state, effects, handled, types: effects.map((e) => `${e.type}${"phase" in e ? `:${e.phase}` : ""}`) };
}

const down = (pointer: PointerKind, x: number, y: number, hit: SelectionItem | null = null, extra: Partial<Extract<GestureInput, { type: "down" }>> = {}): GestureInput => ({
  type: "down",
  id: extra.id ?? 1,
  pointer,
  button: 0,
  x,
  y,
  t: 0,
  shift: false,
  hit,
  ...extra,
});
const move = (x: number, y: number, id = 1, t = 10): GestureInput => ({ type: "move", id, x, y, t });
const up = (x: number, y: number, id = 1): GestureInput => ({ type: "up", id, x, y, t: 20 });

const POINTERS: PointerKind[] = ["mouse", "pen", "touch"];

describe("every tool works with mouse, pen and touch", () => {
  for (const pointer of POINTERS) {
    describe(pointer, () => {
      it("paint tools: press, drag, release is one stroke", () => {
        const r = play("paint", [down(pointer, 10, 10), move(30, 10), move(50, 10), up(50, 10)]);
        expect(r.types).toEqual(["stroke:start", "stroke:add", "stroke:add", "stroke:end"]);
        expect(r.handled.every(Boolean)).toBe(true);
        expect(r.state).toEqual(IDLE);
      });

      it("select: a tap on an item is a click; Shift + tap adds", () => {
        expect(play("select", [down(pointer, 10, 10, obj("a")), up(10, 10)]).effects).toEqual([{ type: "click", item: obj("a"), additive: false, x: 10, y: 10 }]);
        expect(play("select", [down(pointer, 10, 10, obj("a"), { shift: true }), up(10, 10)]).effects).toEqual([{ type: "click", item: obj("a"), additive: true, x: 10, y: 10 }]);
      });

      it("select: a small wobble stays a click (the pointer's slop)", () => {
        const wobble = SLOP_PX[pointer];
        expect(play("select", [down(pointer, 10, 10, obj("a")), move(10 + wobble, 10), up(10 + wobble, 10)]).types).toEqual(["click"]);
      });

      it("select and object: a drag from an item moves the selection", () => {
        for (const tool of ["select", "object"] as const) {
          const r = play(tool, [down(pointer, 10, 10, obj("a")), move(40, 10), move(60, 30), up(60, 30)]);
          expect(r.types).toEqual(["drag:start", "drag:move", "drag:move", "drag:end"]);
          expect(r.effects.at(-1)).toMatchObject({ item: obj("a"), x0: 10, y0: 10, x: 60, y: 30 });
        }
      });

      it("select and object: a drag over empty map draws a box", () => {
        for (const tool of ["select", "object"] as const) {
          const r = play(tool, [down(pointer, 10, 10), move(40, 40), up(80, 60)]);
          expect(r.types).toEqual(["box:move", "box:end"]);
          expect(r.effects.at(-1)).toMatchObject({ x0: 10, y0: 10, x: 80, y: 60, additive: false });
        }
      });

      it("object: a tap on empty map is a click with no item (the layer places the picked object)", () => {
        expect(play("object", [down(pointer, 10, 10), up(10, 10)]).effects).toEqual([{ type: "click", item: null, additive: false, x: 10, y: 10 }]);
      });
    });
  }
});

describe("touch", () => {
  it("a second finger cancels the stroke and pinches: pan by the midpoint, zoom by the spread", () => {
    const r = play("paint", [
      down("touch", 100, 100, null, { id: 1 }),
      move(110, 100, 1),
      down("touch", 200, 100, null, { id: 2 }),
      move(80, 100, 1), // fingers spread: 120 -> 120 + ... and the midpoint moves left
      move(240, 100, 2),
    ]);
    expect(r.types).toEqual(["stroke:start", "stroke:add", "stroke:cancel", "pan", "zoom", "pan", "zoom"]);
    const zooms = r.effects.filter((e): e is Extract<GestureEffect, { type: "zoom" }> => e.type === "zoom");
    expect(zooms[0]!.factor).toBeCloseTo(120 / 90);
    expect(zooms[1]!.factor).toBeCloseTo(160 / 120);
    expect(r.state.mode).toBe("pinch");
  });

  it("a second finger cancels a drag or a box, and nothing is committed", () => {
    const drag = play("select", [down("touch", 10, 10, obj("a"), { id: 1 }), move(40, 10, 1), down("touch", 90, 10, null, { id: 2 })]);
    expect(drag.types).toEqual(["drag:start", "drag:move", "drag:cancel"]);
    const box = play("select", [down("touch", 10, 10, null, { id: 1 }), move(40, 40, 1), down("touch", 90, 10, null, { id: 2 })]);
    expect(box.types).toEqual(["box:move", "box:cancel"]);
  });

  it("after a pinch the finger left down does nothing until it lifts", () => {
    const r = play("paint", [
      down("touch", 100, 100, null, { id: 1 }),
      down("touch", 200, 100, null, { id: 2 }),
      up(200, 100, 2),
      move(150, 150, 1),
      up(150, 150, 1),
      down("touch", 10, 10, null, { id: 3 }),
    ]);
    expect(r.types).toEqual(["stroke:start", "stroke:cancel", "stroke:start"]);
  });

  it("a two-finger tap before the first finger moved selects nothing", () => {
    const r = play("select", [down("touch", 10, 10, obj("a"), { id: 1 }), down("touch", 60, 10, null, { id: 2 }), up(10, 10, 1), up(60, 10, 2)]);
    expect(r.types).toEqual([]);
    expect(r.state).toEqual(IDLE);
  });

  it("a long-press adds the item to the selection; lifting the finger then does nothing more", () => {
    const r = play("select", [down("touch", 10, 10, obj("a")), { type: "tick", t: LONG_PRESS_MS - 1 }, { type: "tick", t: LONG_PRESS_MS }, up(10, 10)]);
    expect(r.effects).toEqual([{ type: "longpress", item: obj("a"), x: 10, y: 10 }]);
  });

  it("a long-press on empty map then a drag adds a box to the selection", () => {
    const r = play("select", [down("touch", 10, 10), { type: "tick", t: LONG_PRESS_MS }, move(60, 60), up(60, 60)]);
    expect(r.types).toEqual(["longpress", "box:move", "box:end"]);
    expect(r.effects.at(-1)).toMatchObject({ additive: true });
  });

  it("mouse and pen never long-press", () => {
    for (const pointer of ["mouse", "pen"] as const) {
      expect(play("select", [down(pointer, 10, 10, obj("a")), { type: "tick", t: 5000 }, up(10, 10)]).types).toEqual(["click"]);
    }
  });

  it("Move view: a finger pans, two fingers pan and zoom", () => {
    const one = play("pan", [down("touch", 10, 10), move(30, 15), up(30, 15)]);
    expect(one.effects).toEqual([{ type: "pan", dx: 20, dy: 5 }]);
    const two = play("pan", [down("touch", 10, 10, null, { id: 1 }), down("touch", 110, 10, null, { id: 2 }), move(160, 10, 2)]);
    expect(two.types).toEqual(["pan", "zoom"]);
  });
});

describe("what is left to the map board", () => {
  it("Move view leaves mouse and pen presses to the board (it pans)", () => {
    for (const pointer of ["mouse", "pen"] as const) {
      const r = play("pan", [down(pointer, 10, 10), move(40, 40), up(40, 40)]);
      expect(r.handled).toEqual([false, false, false]);
      expect(r.effects).toEqual([]);
    }
  });

  it("the right and middle mouse buttons are the board's in every tool", () => {
    for (const tool of ["paint", "select", "object"] as const) {
      for (const button of [1, 2]) {
        const r = play(tool, [down("mouse", 10, 10, null, { button }), move(40, 40), up(40, 40)]);
        expect(r.handled[0]).toBe(false);
        expect(r.effects).toEqual([]);
      }
    }
  });

  it("a pointer cancel stops a stroke without committing it", () => {
    const r = play("paint", [down("pen", 10, 10), move(20, 10), { type: "cancel", id: 1 }]);
    expect(r.types).toEqual(["stroke:start", "stroke:add", "stroke:cancel"]);
    expect(r.state).toEqual(IDLE);
  });
});
