import { describe, expect, it } from "vitest";

import { openingParts, type WallView } from "../../convex/lib/combatMapWalls";
import { createHistoryRunner, createHistoryStore, stepOf, type Executor, type Step } from "../../src/components/combat-map/editor/history";
import { IDLE, LONG_PRESS_MS, reduceGesture, type GestureEffect, type GestureInput, type GestureState, type PointerKind, type Selection } from "../../src/components/combat-map/editor/selection";
import {
  addCorner,
  cancelRun,
  cornerHandles,
  DOUBLE_TAP_MS,
  finishRun,
  INITIAL_WALL_TOOL,
  isDoubleTap,
  markerAt,
  MAX_RUN_POINTS,
  OPENING_KINDS,
  openingPreview,
  openingStep,
  placeWallPoint,
  popCorner,
  reduceWallEffect,
  runSpec,
  snapPoint,
  splitStep,
  updateStep,
  wallPress,
  wallSnapshot,
  type Pt,
  type VertexGrab,
  type WallEnv,
  type WallToolState,
} from "../../src/components/combat-map/editor/wall-model";

const W = 12;
const H = 10;
/** Client pixels per square in these tests (toSquares divides by it). */
const PX = 40;

/** A stand-in for convex/combatMapWalls.ts: clamping, kind fields, split with or without `at`, new ids. */
class FakeWalls {
  walls: WallView[] = [];
  private next = 0;
  add(wl: Omit<WallView, "_id">): string {
    const _id = `w${++this.next}` as WallView["_id"];
    const clean: WallView = {
      _id,
      kind: wl.kind,
      points: wl.points.map((p) => [Math.min(W, Math.max(0, p[0]!)), Math.min(H, Math.max(0, p[1]!))]),
      ...(wl.style === undefined ? {} : { style: wl.style }),
      ...(wl.kind === "oneway" && wl.side === "right" ? { side: "right" as const } : {}),
      ...((wl.kind === "door" || wl.kind === "secret") && wl.open === true ? { open: true } : {}),
      ...(wl.kind === "secret" && wl.revealed === true ? { revealed: true } : {}),
    };
    this.walls.push(clean);
    return _id;
  }
  get(id: string): WallView {
    const wl = this.walls.find((x) => x._id === id);
    if (!wl) throw new Error(`COMBAT_WALL_NOT_FOUND ${id}`);
    return wl;
  }
  state() {
    return this.walls.map(({ _id, ...rest }) => {
      void _id;
      return rest;
    });
  }
  exec: Executor = async ({ ...intent }, { resolve, alias }) => {
    await Promise.resolve();
    switch (intent.op) {
      case "addWall":
        alias(intent.ref, this.add(intent.wall));
        return;
      case "removeWall": {
        const wl = this.get(resolve(intent.id));
        this.walls = this.walls.filter((x) => x !== wl);
        return;
      }
      case "updateWall": {
        const i = this.walls.indexOf(this.get(resolve(intent.id)));
        const wl = this.walls[i]!;
        const kind = intent.kind ?? wl.kind;
        const keep = kind === wl.kind;
        const style = intent.style === undefined ? wl.style : (intent.style ?? undefined);
        const side = intent.side ?? wl.side;
        this.walls[i] = {
          _id: wl._id,
          kind,
          points: wl.points,
          ...(style === undefined ? {} : { style }),
          ...(kind === "oneway" && side === "right" ? { side: "right" as const } : {}),
          ...(keep && wl.open !== undefined ? { open: wl.open } : {}),
          ...(keep && wl.revealed !== undefined ? { revealed: wl.revealed } : {}),
        };
        return;
      }
      case "moveVertex": {
        const wl = this.get(resolve(intent.id));
        if (intent.index < 0 || intent.index >= wl.points.length) throw new Error("INVALID");
        wl.points = wl.points.map((p, i) => (i === intent.index ? [intent.x, intent.y] : p));
        return;
      }
      case "splitWall": {
        const wl = this.get(resolve(intent.id));
        const n = wl.points.length;
        let first: number[][];
        let second: number[][];
        if (intent.at === undefined) {
          if (intent.index < 1 || intent.index > n - 2) throw new Error("INVALID inner point");
          first = wl.points.slice(0, intent.index + 1);
          second = wl.points.slice(intent.index);
        } else {
          if (intent.index < 0 || intent.index > n - 2) throw new Error("INVALID segment");
          const p = [intent.at.x, intent.at.y];
          first = [...wl.points.slice(0, intent.index + 1), p];
          second = [p, ...wl.points.slice(intent.index + 1)];
        }
        for (const part of [first, second]) if (part.every((p) => p[0] === part[0]![0] && p[1] === part[0]![1])) throw new Error("INVALID degenerate");
        wl.points = first;
        const { _id, points, ...rest } = wl;
        void _id;
        void points;
        alias(intent.secondRef, this.add({ ...rest, points: second }));
        return;
      }
      // MF1: convex/combatMapWalls.ts setPoints and insertOpening (the same cut, `openingParts`).
      case "setWallPoints":
        this.get(resolve(intent.id)).points = intent.points.map((p) => [...p]);
        return;
      case "insertOpening": {
        const wl = this.get(resolve(intent.id));
        const parts = openingParts(wl.points, intent.index, [intent.from.x, intent.from.y], [intent.to.x, intent.to.y]);
        const kept = parts?.before ?? parts?.after;
        if (!parts || !kept) throw new Error("INVALID opening");
        wl.points = kept;
        alias(intent.openingRef, this.add({ kind: intent.kind, points: parts.opening, ...(wl.style === undefined ? {} : { style: wl.style }) }));
        if (parts.before !== null && parts.after !== null) {
          const { _id, points, ...rest } = wl;
          void _id;
          void points;
          const after = this.add({ ...rest, points: parts.after });
          if (intent.afterRef !== null) alias(intent.afterRef, after);
        }
        return;
      }
      default:
        throw new Error(`not a wall intent: ${intent.op}`);
    }
  };
}

function setup() {
  const server = new FakeWalls();
  const store = createHistoryStore();
  const runner = createHistoryRunner(store, server.exec);
  const perform = (step: Step | null) => {
    if (step === null) throw new Error("no step");
    return runner.perform("map", step);
  };
  return { server, store, runner, perform };
}

let refs = 0;
const ref = () => `new:t${++refs}`;

/** The wall tool's environment: squares are client pixels / PX. */
function envOf(server: FakeWalls, over: Partial<WallEnv> = {}): WallEnv {
  return {
    mapId: "map",
    w: W,
    h: H,
    walls: server.walls,
    selection: [],
    pointer: "mouse",
    pxPerSquare: PX,
    now: 0,
    toSquares: (x, y) => ({ x: x / PX, y: y / PX }),
    newRef: ref,
    ...over,
  };
}

/**
 * Drives the gesture machine (the "select" family the layer uses for Walls) and the wall tool together, as the editor
 * layer does: a press asks the tool what it hits; every effect goes to the tool first.
 */
class Driver {
  tool: WallToolState;
  grab: VertexGrab | null = null;
  gesture: GestureState = IDLE;
  steps: Step[] = [];
  selection: Selection = [];
  /** Effects the wall tool left to the layer's Select behaviour. */
  passed: GestureEffect[] = [];
  t = 0;
  constructor(
    readonly server: FakeWalls,
    readonly pointer: PointerKind,
    tool: Partial<WallToolState> = {},
  ) {
    this.tool = { ...INITIAL_WALL_TOOL, ...tool };
  }
  env(): WallEnv {
    return envOf(this.server, { pointer: this.pointer, now: this.t, selection: this.selection });
  }
  private feed(input: GestureInput) {
    const out = reduceGesture(this.gesture, input, "select");
    this.gesture = out.state;
    for (const fx of out.effects) {
      const r = reduceWallEffect(this.tool, this.grab, fx, this.env());
      this.tool = r.tool;
      this.grab = r.grab;
      if (r.step) this.steps.push(r.step);
      if (r.select) this.selection = r.select;
      if (!r.handled) this.passed.push(fx);
    }
  }
  down(x: number, y: number, shift = false) {
    const press = wallPress(this.tool, this.env(), x * PX, y * PX);
    this.grab = press.grab;
    this.feed({ type: "down", id: 1, pointer: this.pointer, button: 0, x: x * PX, y: y * PX, t: this.t, shift, hit: press.hit });
  }
  move(x: number, y: number) {
    this.t += 16;
    this.feed({ type: "move", id: 1, x: x * PX, y: y * PX, t: this.t });
  }
  up(x: number, y: number) {
    this.t += 16;
    this.feed({ type: "up", id: 1, x: x * PX, y: y * PX, t: this.t });
  }
  tap(x: number, y: number, shift = false) {
    this.down(x, y, shift);
    this.up(x, y);
    this.t += 1000;
  }
  /** Two taps on one spot in quick succession. */
  doubleTap(x: number, y: number) {
    this.down(x, y);
    this.up(x, y);
    this.t += 120;
    this.down(x, y);
    this.up(x, y);
    this.t += 1000;
  }
  longPress(x: number, y: number) {
    this.down(x, y);
    this.t += LONG_PRESS_MS + 10;
    this.feed({ type: "tick", t: this.t });
    this.up(x, y);
    this.t += 1000;
  }
  drag(from: Pt, to: Pt) {
    this.down(from[0], from[1]);
    this.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    this.move(to[0], to[1]);
    this.up(to[0], to[1]);
    this.t += 1000;
  }
}

const POINTERS: PointerKind[] = ["mouse", "pen", "touch"];

describe("snapping", () => {
  it("snaps to the nearest square corner or edge midpoint, never a square's centre, on the map", () => {
    expect(snapPoint(2.1, 3.1, W, H)).toEqual([2, 3]);
    expect(snapPoint(2.45, 3.05, W, H)).toEqual([2.5, 3]);
    expect(snapPoint(2.02, 3.6, W, H)).toEqual([2, 3.5]);
    // Near a centre: an edge midpoint (or a corner), not (2.5, 3.5).
    const c = snapPoint(2.5, 3.45, W, H);
    expect(c[0] % 1 === 0 || c[1] % 1 === 0).toBe(true);
    expect(snapPoint(-3, 99, W, H)).toEqual([0, H]);
  });

  it("Shift flips the toggle; freeform points stay as tapped, on the map", () => {
    expect(placeWallPoint(2.123456, 3.9, W, H, false)).toEqual([2.123, 3.9]);
    expect(placeWallPoint(2.1, 3.1, W, H, true)).toEqual([2, 3]);
    expect(placeWallPoint(50, -1, W, H, false)).toEqual([W, 0]);
  });
});

describe("drawing a run", () => {
  it("adds corners, ignores a repeat, closes on the first corner and stops at the cap", () => {
    let pts: Pt[] = [];
    pts = addCorner(pts, [1, 1]).points;
    expect(addCorner(pts, [1, 1]).points).toEqual([[1, 1]]);
    pts = addCorner(pts, [4, 1]).points;
    pts = addCorner(pts, [4, 4]).points;
    const closed = addCorner(pts, [1, 1]);
    expect(closed.done).toBe(true);
    expect(closed.points).toHaveLength(4);
    let many: Pt[] = [];
    let done = false;
    for (let i = 0; i < MAX_RUN_POINTS; i++) ({ points: many, done } = addCorner(many, [i % W, Math.floor(i / W)]));
    expect(done).toBe(true);
    expect(many).toHaveLength(MAX_RUN_POINTS);
  });

  it("a run takes the picked kind, style and one-way side; one corner is no run", () => {
    expect(runSpec({ kind: "oneway", style: "stone", side: "right" }, [[0, 0], [2, 0]])).toEqual({ kind: "oneway", points: [[0, 0], [2, 0]], style: "stone", side: "right" });
    expect(runSpec({ kind: "wall", style: null, side: "right" }, [[0, 0], [2, 0]])).toEqual({ kind: "wall", points: [[0, 0], [2, 0]] });
    expect(runSpec({ kind: "wall", style: null, side: "left" }, [[1, 1]])).toBeNull();
    const tool = { ...INITIAL_WALL_TOOL, mapId: "map", points: [[1, 1]] as Pt[] };
    expect(finishRun(tool, "map", ref).step).toBeNull();
    expect(finishRun(tool, "map", ref).tool.points).toEqual([]);
    // Another map's corners are not this map's run.
    expect(finishRun({ ...tool, points: [[1, 1], [2, 2]] }, "other", ref).step).toBeNull();
  });

  it("a double tap is quick (300 ms, B1) and close; a finger gets more room", () => {
    expect(DOUBLE_TAP_MS).toBe(300);
    const prev = { t: 0, x: 100, y: 100 };
    expect(isDoubleTap(prev, 300, 105, 100, "mouse")).toBe(true);
    // Within the old 400 ms window, past the new one.
    expect(isDoubleTap(prev, 301, 100, 100, "mouse")).toBe(false);
    expect(isDoubleTap(prev, 350, 100, 100, "touch")).toBe(false);
    expect(isDoubleTap(prev, 500, 100, 100, "mouse")).toBe(false);
    expect(isDoubleTap(prev, 300, 120, 100, "mouse")).toBe(false);
    expect(isDoubleTap(prev, 300, 120, 100, "touch")).toBe(true);
    expect(isDoubleTap(null, 0, 0, 0, "mouse")).toBe(false);
  });

  for (const pointer of POINTERS) {
    it(`${pointer}: a second tap 290 ms after the first finishes the run; 350 ms after does not`, () => {
      const { server } = setup();
      const quick = new Driver(server, pointer);
      quick.tap(1, 1);
      quick.down(4, 1);
      quick.up(4, 1);
      quick.t += 290 - 16;
      quick.down(4, 1);
      quick.up(4, 1);
      expect(quick.steps).toHaveLength(1);
      expect(quick.tool.points).toEqual([]);

      const slow = new Driver(server, pointer);
      slow.tap(1, 1);
      slow.down(4, 1);
      slow.up(4, 1);
      slow.t += 350 - 16;
      slow.down(4, 1);
      slow.up(4, 1);
      expect(slow.steps).toEqual([]);
      expect(slow.tool.points).toEqual([[1, 1], [4, 1]]);
    });
  }

  it("Undo corner and Cancel", () => {
    const tool = { ...INITIAL_WALL_TOOL, mapId: "map", points: [[1, 1], [2, 2]] as Pt[] };
    expect(popCorner(tool).points).toEqual([[1, 1]]);
    expect(cancelRun(tool).points).toEqual([]);
  });

  for (const pointer of POINTERS) {
    it(`${pointer}: tap each corner, double-tap to finish: one run, one undo step`, async () => {
      const { server, runner, perform } = setup();
      const d = new Driver(server, pointer);
      d.tap(1.1, 1.05);
      d.tap(5.9, 1.1);
      d.tap(6.05, 4.2);
      expect(d.tool.points).toEqual([[1, 1], [6, 1], [6, 4]]);
      d.doubleTap(6.05, 4.2);
      expect(d.tool.points).toEqual([]);
      expect(d.steps).toHaveLength(1);
      expect(d.selection).toEqual([{ type: "wall", id: (d.steps[0]!.items[0]!.redo as { ref: string }).ref }]);
      await perform(d.steps[0]!);
      expect(server.state()).toEqual([{ kind: "wall", points: [[1, 1], [6, 1], [6, 4]] }]);
      await runner.undo();
      expect(server.state()).toEqual([]);
      await runner.redo();
      expect(server.state()).toEqual([{ kind: "wall", points: [[1, 1], [6, 1], [6, 4]] }]);
    });

    it(`${pointer}: a drag draws one straight segment; Shift draws freely`, () => {
      const { server } = setup();
      const d = new Driver(server, pointer, { kind: "low", style: "hedge" });
      d.drag([2.1, 2.1], [7.9, 2.05]);
      expect(d.tool.points).toEqual([[2, 2], [8, 2]]);
      d.tap(8.3, 5.27, true);
      expect(d.tool.points).toEqual([[2, 2], [8, 2], [8.3, 5.27]]);
      const done = finishRun(d.tool, "map", ref);
      expect(done.step?.items[0]?.redo).toMatchObject({ op: "addWall", wall: { kind: "low", style: "hedge", points: [[2, 2], [8, 2], [8.3, 5.27]] } });
    });
  }

  it("touch: a held finger still places a corner; tapping the first corner closes the room", () => {
    const { server } = setup();
    const d = new Driver(server, "touch", { kind: "door" });
    d.longPress(1, 1);
    d.tap(4, 1);
    d.tap(4, 3);
    d.tap(1.05, 0.98);
    expect(d.steps).toHaveLength(1);
    expect(d.steps[0]!.items[0]!.redo).toMatchObject({ op: "addWall", wall: { kind: "door", points: [[1, 1], [4, 1], [4, 3], [1, 1]] } });
  });

  it("a second finger cancels the tap: no corner is placed", () => {
    const { server } = setup();
    const d = new Driver(server, "touch");
    d.down(2, 2);
    const out = reduceGesture(d.gesture, { type: "down", id: 2, pointer: "touch", button: 0, x: 200, y: 200, t: 1, shift: false, hit: null }, "select");
    expect(out.state.mode).toBe("pinch");
    expect(d.tool.points).toEqual([]);
  });
});

describe("doors and windows in a wall", () => {
  const runOf = (server: FakeWalls, points: number[][], kind: WallView["kind"] = "wall", extra: Partial<WallView> = {}) => server.add({ kind, points, ...extra });

  it("there is an opening tool for every kind but a plain wall (B6)", () => {
    expect(OPENING_KINDS).toEqual(["door", "window", "secret", "low", "oneway"]);
  });

  for (const kind of OPENING_KINDS) {
    for (const pointer of POINTERS) {
      it(`${pointer}: Add ${kind} cuts a one-square ${kind} into a run; one undo puts the wall back`, async () => {
        const { server, runner, perform } = setup();
        const id = runOf(server, [[0, 2], [6, 2]], "wall", { style: "wood" });
        const before = server.state();
        const d = new Driver(server, pointer, { mode: kind });
        d.tap(4.4, 2.1);
        expect(d.steps).toHaveLength(1);
        expect(d.steps[0]!.items[0]!.redo).toMatchObject({ op: "insertOpening", id, index: 0, from: { x: 4, y: 2 }, to: { x: 5, y: 2 }, kind });
        await perform(d.steps[0]!);
        expect(server.state()).toEqual([
          { kind: "wall", points: [[0, 2], [4, 2]], style: "wood" },
          { kind, points: [[4, 2], [5, 2]], style: "wood" },
          { kind: "wall", points: [[5, 2], [6, 2]], style: "wood" },
        ]);
        expect(server.walls[0]!._id).toBe(id);
        await runner.undo();
        expect(server.state()).toEqual(before);
      });
    }

    it(`Add ${kind}: the hover preview spans the square it will cut; nothing in a run of that kind already`, () => {
      const { server } = setup();
      runOf(server, [[0, 2], [6, 2]]);
      expect(openingPreview(server.walls[0]!, 4.4, 2.1, kind, true)).toEqual([[4, 2], [5, 2]]);
      runOf(server, [[0, 5], [6, 5]], kind);
      expect(openingPreview(server.walls[1]!, 3, 5, kind, true)).toBeNull();
      expect(openingStep(server.walls[1]!, 3, 5, kind, true, ref)).toBeNull();
    });
  }

  it("the opening's undo step is labelled with its kind", () => {
    const { server } = setup();
    runOf(server, [[0, 2], [6, 2]]);
    const labels = OPENING_KINDS.map((k) => openingStep(server.walls[0]!, 3, 2, k, true, ref)!.label);
    expect(labels).toEqual(["Add door", "Add window", "Add secret door", "Add low wall", "Add one-way"]);
  });

  for (const pointer of POINTERS) {
    it(`${pointer}: tap a wall to add a door one square wide, snapped to the grid; one undo puts the wall back`, async () => {
      const { server, runner, perform } = setup();
      const id = runOf(server, [[0, 2], [6, 2]], "wall", { style: "stone" });
      const before = server.state();
      const d = new Driver(server, pointer, { mode: "door" });
      d.tap(2.4, 2.1);
      expect(d.steps).toHaveLength(1);
      await perform(d.steps[0]!);
      expect(server.state()).toEqual([
        { kind: "wall", points: [[0, 2], [2, 2]], style: "stone" },
        { kind: "door", points: [[2, 2], [3, 2]], style: "stone" },
        { kind: "wall", points: [[3, 2], [6, 2]], style: "stone" },
      ]);
      // The part before the opening keeps the run's id.
      expect(server.walls[0]!._id).toBe(id);
      await runner.undo();
      expect(server.state()).toEqual(before);
      await runner.redo();
      expect(server.state().map((w) => w.kind)).toEqual(["wall", "door", "wall"]);
      await runner.undo();
      expect(server.state()).toEqual(before);
    });
  }

  it("a window at a corner of a bent run splits at the corner, not beside it", async () => {
    const { server, runner, perform } = setup();
    runOf(server, [[0, 0], [4, 0], [4, 4]]);
    const before = server.state();
    const step = openingStep(server.walls[0]!, 4.1, 0.3, "window", true, ref);
    await perform(step);
    expect(server.state()).toEqual([
      { kind: "wall", points: [[0, 0], [4, 0]] },
      { kind: "window", points: [[4, 0], [4, 1]] },
      { kind: "wall", points: [[4, 1], [4, 4]] },
    ]);
    await runner.undo();
    expect(server.state()).toEqual(before);
  });

  it("an opening at a run's start or end leaves one wall part (at the start, the part after keeps the run's id)", async () => {
    const { server, runner, perform } = setup();
    const id = runOf(server, [[0, 0], [5, 0]]);
    const step = openingStep(server.walls[0]!, 0.2, 0, "door", true, ref)!;
    expect(step.items[0]!.redo).toMatchObject({ op: "insertOpening", from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, afterRef: null });
    await perform(step);
    expect(server.state().map((w) => [w.kind, w.points])).toEqual([
      ["wall", [[1, 0], [5, 0]]],
      ["door", [[0, 0], [1, 0]]],
    ]);
    expect(server.walls[0]!._id).toBe(id);
    await runner.undo();
    expect(server.state().map((w) => [w.kind, w.points])).toEqual([["wall", [[0, 0], [5, 0]]]]);
    expect(server.walls[0]!._id).toBe(id);
    const end = setup();
    end.server.add({ kind: "wall", points: [[0, 0], [5, 0]] });
    await end.perform(openingStep(end.server.walls[0]!, 4.9, 0, "door", true, ref));
    expect(end.server.state().map((w) => [w.kind, w.points])).toEqual([
      ["wall", [[0, 0], [4, 0]]],
      ["door", [[4, 0], [5, 0]]],
    ]);
  });

  it("a one-square run becomes the opening by a kind change, undone with its one-way side", async () => {
    const { server, runner, perform } = setup();
    runOf(server, [[3, 3], [4, 3]], "oneway", { side: "right" });
    const step = openingStep(server.walls[0]!, 3.5, 3, "door", true, ref)!;
    expect(step.items).toHaveLength(1);
    await perform(step);
    expect(server.state()).toEqual([{ kind: "door", points: [[3, 3], [4, 3]] }]);
    await runner.undo();
    expect(server.state()).toEqual([{ kind: "oneway", points: [[3, 3], [4, 3]], side: "right" }]);
  });

  it("freeform: the opening is centred where the wall was tapped; a door in a door does nothing", () => {
    const { server } = setup();
    runOf(server, [[0, 0], [6, 0]]);
    const step = openingStep(server.walls[0]!, 2.3, 0.1, "window", false, ref)!;
    // One intent (MF1 insertOpening), undone in one step without a new id for the run.
    expect(step.items).toHaveLength(1);
    expect(step.items[0]!.redo).toMatchObject({ op: "insertOpening", index: 0, from: { x: 1.8, y: 0 }, to: { x: 2.8, y: 0 }, kind: "window" });
    expect(step.items[0]!.undo?.at(-1)).toEqual({ op: "setWallPoints", id: server.walls[0]!._id, points: [[0, 0], [6, 0]] });
    runOf(server, [[0, 5], [6, 5]], "door");
    expect(openingStep(server.walls[1]!, 2, 5, "door", true, ref)).toBeNull();
  });

  it("a tap away from every wall adds nothing", () => {
    const { server } = setup();
    runOf(server, [[0, 2], [6, 2]]);
    const d = new Driver(server, "touch", { mode: "window" });
    d.tap(3, 5);
    expect(d.steps).toEqual([]);
  });
});

describe("editing points", () => {
  for (const pointer of POINTERS) {
    it(`${pointer}: tap selects a run, drag a handle moves its corner (snapped), one undo moves it back`, async () => {
      const { server, runner, perform } = setup();
      const id = server.add({ kind: "wall", points: [[1, 1], [5, 1], [5, 5]] });
      const d = new Driver(server, pointer, { mode: "edit" });
      d.tap(3, 1.05);
      expect(d.selection).toEqual([{ type: "wall", id }]);
      d.drag([5.05, 1], [7.1, 0.9]);
      expect(d.steps).toHaveLength(1);
      expect(d.passed).toEqual([]);
      await perform(d.steps[0]!);
      expect(server.walls[0]!.points).toEqual([[1, 1], [7, 1], [5, 5]]);
      await runner.undo();
      expect(server.walls[0]!.points).toEqual([[1, 1], [5, 1], [5, 5]]);
    });
  }

  for (const pointer of POINTERS) {
    it(`${pointer}: a handle of an unselected run is grabbed too (B7); away from a handle a drag is left to Select (moving the run)`, async () => {
      const { server, perform } = setup();
      server.add({ kind: "wall", points: [[1, 1], [5, 1]] });
      const d = new Driver(server, pointer, { mode: "edit" });
      expect(d.selection).toEqual([]);
      d.drag([5, 1], [6, 2]);
      expect(d.steps).toHaveLength(1);
      expect(d.passed).toEqual([]);
      await perform(d.steps[0]!);
      expect(server.walls[0]!.points).toEqual([[1, 1], [6, 2]]);
      d.drag([3.5, 1.5], [3.5, 3.5]);
      expect(d.steps).toHaveLength(1);
      expect(d.passed.map((fx) => fx.type)).toContain("drag");
    });
  }

  it("a selected run's handle wins over another run's at a shared corner; otherwise the nearest handle", () => {
    const { server } = setup();
    const a = server.add({ kind: "wall", points: [[1, 1], [5, 1]] });
    const b = server.add({ kind: "wall", points: [[5, 1], [5, 5]] });
    const tool = { ...INITIAL_WALL_TOOL, mode: "edit" as const };
    expect(wallPress(tool, envOf(server, { selection: [{ type: "wall", id: b }] }), 5 * PX, 1 * PX).grab).toEqual({ wallId: b, index: 0, to: null });
    expect(wallPress(tool, envOf(server), 4.95 * PX, 1.05 * PX).grab).toMatchObject({ wallId: a, index: 1 });
    expect(wallPress(tool, envOf(server), 5 * PX, 4.9 * PX).grab).toMatchObject({ wallId: b, index: 1 });
    // No grab outside Edit points.
    expect(wallPress({ ...tool, mode: "draw" }, envOf(server), 5 * PX, 1 * PX).grab).toBeNull();
  });

  it("corner handles: every point of every run, selected or not; none on a run still being saved", () => {
    const { server } = setup();
    const a = server.add({ kind: "wall", points: [[1, 1], [5, 1], [5, 4]] });
    const b = server.add({ kind: "door", points: [[0, 6], [2, 6]] });
    const pending = { _id: "optimistic:pending" as WallView["_id"], kind: "wall" as const, points: [[8, 8], [9, 8]] };
    expect(cornerHandles([...server.walls, pending])).toEqual([
      { wallId: a, index: 0, p: [1, 1] },
      { wallId: a, index: 1, p: [5, 1] },
      { wallId: a, index: 2, p: [5, 4] },
      { wallId: b, index: 0, p: [0, 6] },
      { wallId: b, index: 1, p: [2, 6] },
    ]);
  });

  it("a tap marks a split point (inner corner or on a segment); Split is one undo step", async () => {
    const { server, runner, perform } = setup();
    const id = server.add({ kind: "door", points: [[0, 0], [4, 0], [4, 4]], open: true });
    const run = server.walls[0]!;
    expect(markerAt(run, 4.05, 0.05, 0.3, true, W, H)).toEqual({ wallId: id, index: 1, at: null });
    expect(markerAt(run, 0.05, 0, 0.3, true, W, H)).toBeNull();
    expect(markerAt(run, 2.2, 0.1, 0.3, true, W, H)).toEqual({ wallId: id, index: 0, at: [2, 0] });
    expect(markerAt(run, 2.23, 0.1, 0.1, false, W, H)).toEqual({ wallId: id, index: 0, at: [2.23, 0] });

    const d = new Driver(server, "touch", { mode: "edit" });
    d.tap(2.2, 0.1);
    expect(d.tool.marker).toEqual({ wallId: id, index: 0, at: [2, 0] });
    const before = server.state();
    await perform(splitStep(d.tool.marker!, wallSnapshot(W, H, server.walls), ref));
    expect(server.state().map((w) => w.points)).toEqual([
      [[0, 0], [2, 0]],
      [[2, 0], [4, 0], [4, 4]],
    ]);
    await runner.undo();
    expect(server.state()).toEqual(before);
  });

  it("kind, style and side of the selected runs change in one step and undo together", async () => {
    const { server, runner, perform } = setup();
    server.add({ kind: "wall", points: [[0, 0], [2, 0]] });
    server.add({ kind: "oneway", points: [[0, 1], [2, 1]], side: "right", style: "wood" });
    const before = server.state();
    const snap = () => wallSnapshot(W, H, server.walls);
    await perform(updateStep(server.walls, { kind: "window" }, snap()));
    expect(server.state().map((w) => w.kind)).toEqual(["window", "window"]);
    await perform(updateStep(server.walls, { style: "cave" }, snap()));
    expect(server.state().map((w) => w.style)).toEqual(["cave", "cave"]);
    await runner.undo();
    await runner.undo();
    expect(server.state()).toEqual(before);
    // Nothing to change: no step.
    expect(updateStep(server.walls, { kind: "wall" }, snap())?.items).toHaveLength(1);
    expect(updateStep([server.walls[0]!], { kind: "wall" }, snap())).toBeNull();
  });

  it("deleting a run is one undo step that brings it back whole", async () => {
    const { server, runner, perform } = setup();
    const id = server.add({ kind: "secret", points: [[0, 0], [3, 0]], revealed: true, open: true, style: "stone" });
    const before = server.state();
    await perform(stepOf("Deleting the wall", [{ op: "removeWall", id }], wallSnapshot(W, H, server.walls)));
    expect(server.walls).toEqual([]);
    await runner.undo();
    expect(server.state()).toEqual(before);
  });
});
