import { describe, expect, it } from "vitest";

import type { CombatMapLayout } from "../../convex/combatMaps";
import { openingParts, type WallView } from "../../convex/lib/combatMapWalls";
import { TEXTURE_CODES, type SpriteRef } from "../../convex/lib/validators/combatMaps";
import { BLOCK_CODE, CELL_TILE_ROWS, CELL_UNPAINTED, codeOfTerrain } from "../../src/components/combat-map/map-view/cells";
import { movePoint, objectRadius, objectRotation, PLACEABLE_OBJECTS, placePoint, type PlaceableKind } from "../../src/components/combat-map/editor/edit-model";
import {
  createHistoryRunner,
  createHistoryStore,
  draftEnded,
  draftEpoch,
  HISTORY_LIMIT,
  inverseOf,
  needsMoveAfterAdd,
  newRef,
  originalOf,
  pairDraftIds,
  recordOriginal,
  resolveId,
  specOf,
  stepOf,
  type Executor,
  type Intent,
  type Snapshot,
} from "../../src/components/combat-map/editor/history";
import type { Terrain } from "../../src/lib/domain/combat-map/spec";

type Obj = CombatMapLayout["objects"][number];

const W = 12;
const H = 10;
/** The terrain class a test texture paints (the real catalog is not needed for the history's rules). */
const MOSS: SpriteRef = { builtin: "test-moss" };
const MOSS_TERRAIN: Terrain = "grass";

/**
 * A stand-in for the server: the same rules as convex/combatMapEdit.ts and convex/combatMapWalls.ts for what the
 * history sends (snapping, defaults, a texture writing its terrain class, a new id for every insert).
 */
class FakeMap {
  objects: Obj[] = [];
  walls: WallView[] = [];
  terrain = new Map<number, string>();
  texture = new Map<number, SpriteRef>();
  block = new Set<number>();
  palette: SpriteRef[] = [];
  calls: Intent["op"][] = [];
  private next = 0;
  private id(prefix: string) {
    return `${prefix}${++this.next}`;
  }

  addObject(o: Omit<Obj, "_id">): string {
    const _id = this.id("o") as Obj["_id"];
    this.objects.push({ ...o, _id });
    return _id;
  }

  addWall(wl: Omit<WallView, "_id">): string {
    const _id = this.id("w") as WallView["_id"];
    this.walls.push({ ...wl, _id });
    return _id;
  }

  snapshot(): Snapshot {
    const tiles = (codeAt: (s: number) => string) => {
      const out: { tile: number; cells: string }[] = [];
      for (let tile = 0; tile * CELL_TILE_ROWS < H; tile++) {
        let cells = "";
        for (let i = 0; i < CELL_TILE_ROWS * W; i++) {
          const s = tile * CELL_TILE_ROWS * W + i;
          cells += s < W * H ? codeAt(s) : CELL_UNPAINTED;
        }
        if (/[^.]/.test(cells)) out.push({ tile, cells });
      }
      return out;
    };
    return {
      w: W,
      h: H,
      objects: this.objects.map((o) => ({ ...o })),
      walls: this.walls.map((wl) => ({ ...wl, points: wl.points.map((p) => [...p]) })),
      cells: [
        ...tiles((s) => this.terrain.get(s) ?? CELL_UNPAINTED).map((t) => ({ layer: "terrain" as const, ...t })),
        ...tiles((s) => (this.block.has(s) ? BLOCK_CODE : CELL_UNPAINTED)).map((t) => ({ layer: "block" as const, ...t })),
      ],
      textureCells: tiles((s) => {
        const ref = this.texture.get(s);
        return ref ? TEXTURE_CODES[this.palette.findIndex((p) => JSON.stringify(p) === JSON.stringify(ref))]! : CELL_UNPAINTED;
      }),
      texturePalette: [...this.palette],
    };
  }

  /** What a player would see, without ids (undo re-creates rows under new ids). */
  state() {
    const sorted = (o: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))));
    const strip = <T extends { _id: string }>(rows: T[]) => rows.map(({ _id, ...rest }) => (void _id, sorted(rest))).sort();
    return {
      objects: strip(this.objects),
      walls: strip(this.walls),
      terrain: [...this.terrain].sort(([a], [b]) => a - b),
      texture: [...this.texture].sort(([a], [b]) => a - b).map(([s, r]) => [s, JSON.stringify(r)]),
      block: [...this.block].sort((a, b) => a - b),
    };
  }

  exec: Executor = async (intent, { resolve, alias }) => {
    this.calls.push(intent.op);
    const obj = (id: string) => {
      const o = this.objects.find((x) => x._id === resolve(id));
      if (!o) throw new Error(`COMBAT_OBJECT_NOT_FOUND ${id}`);
      return o;
    };
    const run = (id: string) => {
      const wl = this.walls.find((x) => x._id === resolve(id));
      if (!wl) throw new Error(`COMBAT_WALL_NOT_FOUND ${id}`);
      return wl;
    };
    switch (intent.op) {
      case "paint": {
        const p = intent.paint;
        for (const s of intent.squares) {
          if (p === "block") this.block.add(s);
          else if (p === "eraseBlock") this.block.delete(s);
          else if (p === "eraseTerrain") {
            this.terrain.delete(s);
            this.texture.delete(s);
          } else if (typeof p === "string") {
            this.terrain.set(s, codeOfTerrain(p));
            this.texture.delete(s);
          } else {
            if (!this.palette.some((r) => JSON.stringify(r) === JSON.stringify(p.texture))) this.palette.push(p.texture);
            this.texture.set(s, p.texture);
            this.terrain.set(s, codeOfTerrain(MOSS_TERRAIN));
          }
        }
        return;
      }
      case "clearPaint":
        if (intent.layer === "block") this.block.clear();
        else {
          this.terrain.clear();
          this.texture.clear();
          this.palette = [];
        }
        return;
      case "addObject": {
        const spec = intent.spec;
        const at = placePoint(spec.x, spec.y, W, H);
        const kind = "kind" in spec.place ? spec.place.kind : "crate";
        const id = this.addObject({
          kind,
          x: at.x,
          y: at.y,
          r: PLACEABLE_OBJECTS[kind as PlaceableKind]?.r ?? 0.8,
          rot: 0,
          ...("sprite" in spec.place ? { sprite: spec.place.sprite } : {}),
        });
        alias(intent.ref, id);
        const o = obj(id);
        if (needsMoveAfterAdd(spec, W, H)) Object.assign(o, movePoint(spec.x, spec.y, W, H));
        if (spec.r !== undefined) o.r = objectRadius(spec.r);
        if (spec.rot) o.rot = objectRotation(spec.rot);
        if (spec.lit === false) o.lit = false;
        if (spec.sight !== undefined) o.sight = spec.sight;
        if (spec.light !== undefined) o.light = spec.light;
        return;
      }
      case "moveObject":
        Object.assign(obj(intent.id), movePoint(intent.x, intent.y, W, H));
        return;
      case "removeObject": {
        const o = obj(intent.id);
        this.objects = this.objects.filter((x) => x !== o);
        return;
      }
      case "updateObject": {
        const o = obj(intent.id);
        if (intent.r !== undefined) o.r = objectRadius(intent.r);
        if (intent.rot !== undefined) o.rot = objectRotation(intent.rot);
        if (intent.lit !== undefined) o.lit = intent.lit;
        return;
      }
      case "setSight": {
        const o = obj(intent.id);
        if (intent.sight === "default") delete o.sight;
        else o.sight = intent.sight;
        return;
      }
      case "setLight": {
        const o = obj(intent.id);
        if (intent.light === "default") delete o.light;
        else o.light = intent.light;
        return;
      }
      case "addWall":
        alias(intent.ref, this.addWall({ ...intent.wall }));
        return;
      case "removeWall": {
        const wl = run(intent.id);
        this.walls = this.walls.filter((x) => x !== wl);
        return;
      }
      case "updateWall": {
        const wl = run(intent.id);
        const kind = intent.kind ?? wl.kind;
        const side = intent.side ?? wl.side;
        if (kind !== wl.kind) {
          delete wl.open;
          delete wl.revealed;
        }
        wl.kind = kind;
        if (kind === "oneway" && side === "right") wl.side = "right";
        else delete wl.side;
        if (intent.style !== undefined) {
          if (intent.style === null) delete wl.style;
          else wl.style = intent.style;
        }
        return;
      }
      case "moveVertex": {
        const wl = run(intent.id);
        wl.points = wl.points.map((p, i) => (i === intent.index ? [intent.x, intent.y] : p));
        return;
      }
      case "splitWall": {
        const wl = run(intent.id);
        const first = wl.points.slice(0, intent.index + 1);
        const second = wl.points.slice(intent.index);
        wl.points = first;
        const { _id, points, ...rest } = wl;
        void _id;
        void points;
        alias(intent.secondRef, this.addWall({ ...rest, points: second }));
        return;
      }
      // MF1: as combatMapEdit.restoreObject (every field back) and combatMapWalls.setPoints / insertOpening.
      case "restoreObject":
        alias(intent.ref, this.addObject({ ...intent.object }));
        return;
      case "setWallPoints":
        run(intent.id).points = intent.points.map((p) => [...p]);
        return;
      case "insertOpening": {
        const wl = run(intent.id);
        const parts = openingParts(wl.points, intent.index, [intent.from.x, intent.from.y], [intent.to.x, intent.to.y]);
        const kept = parts?.before ?? parts?.after;
        if (!parts || !kept) throw new Error("INVALID");
        wl.points = kept;
        alias(intent.openingRef, this.addWall({ kind: intent.kind, points: parts.opening, ...(wl.style === undefined ? {} : { style: wl.style }) }));
        if (parts.before !== null && parts.after !== null) {
          const { _id, points, ...rest } = wl;
          void _id;
          void points;
          const after = this.addWall({ ...rest, points: parts.after });
          if (intent.afterRef !== null) alias(intent.afterRef, after);
        }
        return;
      }
    }
  };
}

/** A fake map, its history and a `perform` that records a step against the map's current state. */
function setup() {
  const map = new FakeMap();
  const store = createHistoryStore();
  const runner = createHistoryRunner(store, map.exec);
  const resolve = (id: string) => resolveId(store.get().aliases, id);
  const perform = (label: string, intents: Intent[]) => runner.perform("map1", stepOf(label, intents, map.snapshot(), resolve));
  return { map, store, runner, perform, resolve };
}

describe("undo / redo restores the exact previous state", () => {
  it("paint: terrain over plain, painted and textured squares; redo reapplies", async () => {
    const { map, runner, perform } = setup();
    map.terrain.set(1, codeOfTerrain("water"));
    map.palette.push(MOSS);
    map.texture.set(2, MOSS);
    map.terrain.set(2, codeOfTerrain(MOSS_TERRAIN));
    const before = map.state();
    await perform("Paint", [{ op: "paint", squares: [0, 1, 2, 30], paint: "stone" }]);
    const after = map.state();
    expect(after).not.toEqual(before);
    await runner.undo();
    expect(map.state()).toEqual(before);
    await runner.redo();
    expect(map.state()).toEqual(after);
  });

  it("paint: a texture stroke and an erase stroke undo to the squares' old terrain and texture", async () => {
    const { map, runner, perform } = setup();
    map.terrain.set(5, codeOfTerrain("lava"));
    const before = map.state();
    await perform("Paint texture", [{ op: "paint", squares: [4, 5, 6], paint: { layer: "texture", texture: MOSS } }]);
    const textured = map.state();
    await perform("Erase terrain", [{ op: "paint", squares: [5, 6, 7], paint: "eraseTerrain" }]);
    await runner.undo();
    expect(map.state()).toEqual(textured);
    await runner.undo();
    expect(map.state()).toEqual(before);
  });

  it("paint: sight blockers painted and cleared", async () => {
    const { map, runner, perform } = setup();
    map.block.add(3);
    const before = map.state();
    await perform("Block sight", [{ op: "paint", squares: [3, 4, 5], paint: "block" }]);
    await perform("Clear sight", [{ op: "paint", squares: [3, 9], paint: "eraseBlock" }]);
    await runner.undo();
    await runner.undo();
    expect(map.state()).toEqual(before);
    await runner.redo();
    await runner.redo();
    expect(map.block).toEqual(new Set([4, 5]));
  });

  it("clearPaint: Undo all painting comes back square for square, textures included", async () => {
    const { map, runner, perform } = setup();
    map.terrain.set(0, codeOfTerrain("sand"));
    map.terrain.set(W * 9 + 11, codeOfTerrain("snow"));
    map.palette.push(MOSS);
    map.texture.set(40, MOSS);
    map.terrain.set(40, codeOfTerrain(MOSS_TERRAIN));
    const before = map.state();
    await perform("Undo all painting", [{ op: "clearPaint", layer: "terrain" }]);
    expect(map.terrain.size).toBe(0);
    await runner.undo();
    expect(map.state()).toEqual(before);
  });

  it("place: undo removes the object, redo puts it back, and undo again removes the new row", async () => {
    const { map, runner, perform, resolve } = setup();
    const before = map.state();
    const ref = newRef();
    // The editor snaps a click as addObject does (placePoint), so no follow-up move is sent.
    await perform("Place object", [{ op: "addObject", ref, spec: { place: { kind: "tree" }, ...placePoint(3.4, 2.2, W, H) } }]);
    expect(map.calls).toEqual(["addObject"]);
    const placed = map.state();
    const first = resolve(ref);
    expect(map.objects).toMatchObject([{ _id: first, kind: "tree", x: 3.5, y: 2 }]);
    await runner.undo();
    expect(map.state()).toEqual(before);
    await runner.redo();
    expect(map.state()).toEqual(placed);
    expect(resolve(ref)).not.toBe(first); // a new row, and the history follows it
    await runner.undo();
    expect(map.state()).toEqual(before);
  });

  it("move: undo puts the object back, redo moves it again", async () => {
    const { map, runner, perform } = setup();
    const id = map.addObject({ kind: "rock", x: 2, y: 2, r: 0.8, rot: 0 });
    const before = map.state();
    await perform("Move object", [{ op: "moveObject", id, x: 6.25, y: 7.5 }]);
    const moved = map.state();
    await runner.undo();
    expect(map.state()).toEqual(before);
    await runner.redo();
    expect(map.state()).toEqual(moved);
  });

  it("delete: undo re-creates the object with its size, turn, sight, light and lit switch; redo deletes it again", async () => {
    const { map, runner, perform } = setup();
    map.addObject({ kind: "rock", x: 1, y: 1, r: 0.8, rot: 0 });
    const id = map.addObject({ kind: "crate", x: 4.75, y: 3.25, r: 1.4, rot: 0.5236, sight: "block", light: "torch", lit: false, sprite: { builtin: "crate-a" } });
    const before = map.state();
    await perform("Deleting crate", [{ op: "removeObject", id }]);
    expect(map.objects).toHaveLength(1);
    await runner.undo();
    expect(map.state()).toEqual(before);
    await runner.redo();
    expect(map.objects).toHaveLength(1);
    await runner.undo();
    expect(map.state()).toEqual(before);
  });

  it("an earlier step on a deleted-and-restored object still reaches it (aliases)", async () => {
    const { map, runner, perform } = setup();
    const id = map.addObject({ kind: "barrel", x: 2, y: 2, r: 0.8, rot: 0 });
    const before = map.state();
    await perform("Move object", [{ op: "moveObject", id, x: 5, y: 5 }]);
    await perform("Rotate", [{ op: "updateObject", id, rot: 1 }]);
    await perform("Deleting barrel", [{ op: "removeObject", id }]);
    await runner.undo();
    await runner.undo();
    await runner.undo();
    expect(map.state()).toEqual(before);
    await runner.redo();
    await runner.redo();
    await runner.redo();
    expect(map.objects).toHaveLength(0);
  });

  it("paste: two objects and a wall run are one step", async () => {
    const { map, runner, perform, store } = setup();
    const before = map.state();
    await perform("Paste 3 items", [
      { op: "addObject", ref: newRef(), spec: { place: { kind: "chest" }, x: 3, y: 3, r: 1, rot: 0.5 } },
      { op: "addObject", ref: newRef(), spec: { place: { sprite: { builtin: "crate-a" } }, x: 4, y: 3, sight: "cover" } },
      { op: "addWall", ref: newRef(), wall: { kind: "door", points: [[1, 1], [3, 1]], style: "wood", open: true } },
    ]);
    const pasted = map.state();
    expect(store.get().past).toHaveLength(1);
    await runner.undo();
    expect(map.state()).toEqual(before);
    await runner.redo();
    expect(map.state()).toEqual(pasted);
  });

  it("walls: delete, kind change, vertex move and split each undo to the run as it was", async () => {
    const { map, runner, perform } = setup();
    const a = map.addWall({ kind: "oneway", side: "right", style: "stone", points: [[0, 0], [4, 0], [4, 4]] });
    const b = map.addWall({ kind: "secret", revealed: true, points: [[6, 6], [8, 6]] });
    const before = map.state();
    await perform("Change", [{ op: "updateWall", id: a, kind: "wall" }]);
    await perform("Move point", [{ op: "moveVertex", id: a, index: 1, x: 5, y: 1 }]);
    await perform("Split", [{ op: "splitWall", id: a, index: 1, secondRef: newRef() }]);
    await perform("Deleting the wall", [{ op: "removeWall", id: b }]);
    expect(map.walls).toHaveLength(2);
    for (let i = 0; i < 4; i++) await runner.undo();
    expect(map.state()).toEqual(before);
    for (let i = 0; i < 4; i++) await runner.redo();
    expect(map.walls.map((wl) => [wl.kind, wl.points])).toEqual([
      ["wall", [[0, 0], [5, 1]]],
      ["wall", [[5, 1], [4, 4]]],
    ]);
  });
});

describe("history rules", () => {
  it("keeps the last HISTORY_LIMIT steps", async () => {
    const { map, store, perform } = setup();
    const id = map.addObject({ kind: "rock", x: 0, y: 0, r: 0.8, rot: 0 });
    for (let i = 1; i <= HISTORY_LIMIT + 5; i++) await perform("Move object", [{ op: "moveObject", id, x: i % W, y: 0 }]);
    expect(store.get().past).toHaveLength(HISTORY_LIMIT);
  });

  it("a new edit drops the redo stack", async () => {
    const { map, store, runner, perform } = setup();
    const id = map.addObject({ kind: "rock", x: 0, y: 0, r: 0.8, rot: 0 });
    await perform("Move object", [{ op: "moveObject", id, x: 1, y: 0 }]);
    await runner.undo();
    expect(store.get().future).toHaveLength(1);
    await perform("Move object", [{ op: "moveObject", id, x: 2, y: 0 }]);
    expect(store.get().future).toHaveLength(0);
  });

  it("deleting a generated object (no placeable spec) is undone exactly: off-grid position, outline, variant, door state (MF1)", async () => {
    const { map, store, runner, perform } = setup();
    const rock = map.addObject({ kind: "rock", x: 0, y: 0, r: 0.8, rot: 0 });
    const hull = map.addObject({ kind: "hull", x: 5.37, y: 5.81, r: 3.07, rot: 0.123456, points: [[0, 0], [1, 1], [2, 0]], variant: "dark" });
    const door = map.addObject({ kind: "door", x: 2.13, y: 7.9, r: 0.5, rot: 1.5708, open: true });
    expect(specOf(map.snapshot().objects[1]!)).toBeNull();
    const before = map.state();
    await perform("Move object", [{ op: "moveObject", id: rock, x: 1, y: 0 }]);
    await perform("Deleting 2 items", [
      { op: "removeObject", id: hull },
      { op: "removeObject", id: door },
    ]);
    expect(store.get().past).toHaveLength(2);
    expect(store.get().notice).toBeNull();
    await runner.undo();
    expect(map.calls.slice(-2)).toEqual(["restoreObject", "restoreObject"]);
    await runner.undo();
    expect(map.state()).toEqual(before);
    await runner.redo();
    await runner.redo();
    expect(map.objects.map((o) => o.kind)).toEqual(["rock"]);
  });

  it("a copied torch keeps its own reach; one without a reach copies without the field (dcm-p8b1.1)", () => {
    const { map } = setup();
    map.addObject({ kind: "walltorch", x: 4, y: 4, r: 0.5, rot: 0, dimReach: 5 });
    map.addObject({ kind: "walltorch", x: 6, y: 4, r: 0.5, rot: 0 });
    const [imported, placed] = map.snapshot().objects.map(specOf);
    expect(imported).toMatchObject({ place: { kind: "walltorch" }, dimReach: 5 });
    expect(placed).not.toHaveProperty("dimReach");
  });

  it("undoing a split or an opening rewrites the run's points: the run keeps its id (MF1)", async () => {
    const { map, runner, perform } = setup();
    const a = map.addWall({ kind: "wall", style: "stone", points: [[0, 0], [6, 0], [6, 4]] });
    const before = map.state();
    await perform("Split wall", [{ op: "splitWall", id: a, index: 1, secondRef: newRef() }]);
    await perform("Add door", [{ op: "insertOpening", id: a, index: 0, from: { x: 2, y: 0 }, to: { x: 3, y: 0 }, kind: "door", openingRef: newRef(), afterRef: newRef() }]);
    expect(map.walls.map((wl) => [wl.kind, wl.points])).toEqual([
      ["wall", [[0, 0], [2, 0]]],
      ["wall", [[6, 0], [6, 4]]],
      ["door", [[2, 0], [3, 0]]],
      ["wall", [[3, 0], [6, 0]]],
    ]);
    await runner.undo();
    await runner.undo();
    expect(map.state()).toEqual(before);
    expect(map.walls[0]!._id).toBe(a);
    expect(map.calls.filter((c) => c === "setWallPoints")).toHaveLength(2);
    await runner.redo();
    await runner.redo();
    expect(map.walls).toHaveLength(4);
    expect(map.walls[0]!._id).toBe(a);
  });

  it("the history ends when the draft does: from one draft to none or another, never when the first edit makes one (MF1)", () => {
    expect(draftEnded(null, "d1")).toBe(false);
    expect(draftEnded("d1", "d1")).toBe(false);
    expect(draftEnded("d1", null)).toBe(true);
    expect(draftEnded("d1", "d2")).toBe(true);
  });

  it("a step the server refuses is dropped and its error reaches the caller", async () => {
    const { store, perform } = setup();
    await expect(perform("Move object", [{ op: "moveObject", id: "gone", x: 1, y: 1 }])).rejects.toThrow("COMBAT_OBJECT_NOT_FOUND");
    expect(store.get().past).toHaveLength(0);
  });

  it("undo waits for the edit in flight (a placed object's id is known first)", async () => {
    const { map, runner, perform } = setup();
    const placing = perform("Place object", [{ op: "addObject", ref: newRef(), spec: { place: { kind: "bush" }, x: 1, y: 1 } }]);
    const undoing = runner.undo();
    await Promise.all([placing, undoing]);
    expect(map.objects).toHaveLength(0);
  });

  it("another map starts an empty history", async () => {
    const { map, store, runner } = setup();
    const id = map.addObject({ kind: "rock", x: 0, y: 0, r: 0.8, rot: 0 });
    await runner.perform("map1", stepOf("Move object", [{ op: "moveObject", id, x: 1, y: 0 }], map.snapshot()));
    await runner.perform("map2", stepOf("Move object", [{ op: "moveObject", id, x: 2, y: 0 }], map.snapshot()));
    expect(store.get()).toMatchObject({ mapId: "map2", past: [{ label: "Move object" }] });
  });

  it("inverses: what each intent's undo sends", () => {
    const map = new FakeMap();
    const o = map.addObject({ kind: "campfire", x: 2, y: 3, r: 1, rot: 0.2, sight: "cover" });
    const wl = map.addWall({ kind: "wall", points: [[0, 0], [2, 0]] });
    const snap = map.snapshot();
    expect(inverseOf({ op: "updateObject", id: o, lit: false }, snap)).toEqual([{ op: "updateObject", id: o, lit: true }]);
    expect(inverseOf({ op: "setSight", id: o, sight: "block" }, snap)).toEqual([{ op: "setSight", id: o, sight: "cover" }]);
    expect(inverseOf({ op: "setLight", id: o, light: "torch" }, snap)).toEqual([{ op: "setLight", id: o, light: "default" }]);
    expect(inverseOf({ op: "updateWall", id: wl, style: "wood" }, snap)).toEqual([{ op: "updateWall", id: wl, style: null }]);
    expect(inverseOf({ op: "addWall", ref: "new:x", wall: { kind: "wall", points: [[0, 0], [1, 1]] } }, snap)).toEqual([{ op: "removeWall", id: "new:x" }]);
    expect(inverseOf({ op: "clearPaint", layer: "block" }, snap)).toEqual([]);
  });
});

describe("pairDraftIds (the first edit's draft copies)", () => {
  const pub = [
    { _id: "p1", kind: "tree" },
    { _id: "p2", kind: "rock" },
    { _id: "p3", kind: "crate" },
  ];
  it("pairs copies in order", () => {
    const draft = [
      { _id: "d1", kind: "tree" },
      { _id: "d2", kind: "rock" },
      { _id: "d3", kind: "crate" },
    ];
    expect([...pairDraftIds(pub, draft)!]).toEqual([
      ["p1", "d1"],
      ["p2", "d2"],
      ["p3", "d3"],
    ]);
  });
  it("leaves out what the edit removed or added", () => {
    const draft = [
      { _id: "d1", kind: "tree" },
      { _id: "d3", kind: "crate" },
      { _id: "n1", kind: "bush" },
    ];
    expect([...pairDraftIds(pub, draft, new Set(["p2"]), new Set(["n1"]))!]).toEqual([
      ["p1", "d1"],
      ["p3", "d3"],
    ]);
  });
  it("guesses nothing when the lists do not line up", () => {
    expect(pairDraftIds(pub, [{ _id: "d1", kind: "tree" }])).toBeNull();
    expect(pairDraftIds(pub, [{ _id: "d1", kind: "tree" }, { _id: "d2", kind: "crate" }, { _id: "d3", kind: "rock" }])).toBeNull();
  });
});

describe("resolveId", () => {
  it("follows a chain of re-creations", () => {
    expect(resolveId({ a: "b", b: "c" }, "a")).toBe("c");
    expect(resolveId({}, "a")).toBe("a");
    expect(resolveId({ a: "b", b: "a" }, "a")).toMatch(/^[ab]$/); // a loop never hangs
  });
});

describe("MF3: the history ends after Generate into the draft; deleted copies come back as copies", () => {
  it("draftEpoch: a new generatedAt on the same draft ends the history, the draft appearing does not", () => {
    const first = draftEpoch({ draftId: "d1" });
    expect(draftEnded(null, first)).toBe(false);
    expect(draftEnded(first, draftEpoch({ draftId: "d1" }))).toBe(false);
    expect(draftEnded(first, draftEpoch({ draftId: "d1", generatedAt: 5 }))).toBe(true);
    expect(draftEnded(draftEpoch({ draftId: "d1", generatedAt: 5 }), draftEpoch({ draftId: "d1", generatedAt: 5 }))).toBe(false);
  });

  it("recordOriginal / originalOf: what a delete returned, never followed on to the copy's alias; else the name", () => {
    const store = createHistoryStore();
    const ids = { resolve: (id: string) => resolveId(store.get().aliases, id), alias: (from: string, to: string) => store.set((s) => ({ ...s, aliases: { ...s.aliases, [from]: to } })) };
    // The published p1 was aliased to its draft copy d1; the copy was deleted, the server answered p1.
    ids.alias("p1", "d1");
    recordOriginal(ids, "d1", "p1");
    expect(originalOf(ids, "d1")).toBe("p1");
    // Nothing recorded: a server id stands for itself, a row the history made has none.
    expect(originalOf(ids, "d9")).toBe("d9");
    expect(originalOf(ids, "new:3")).toBeUndefined();
    recordOriginal(ids, "new:4", null);
    expect(originalOf(ids, "new:4")).toBeUndefined();
    // The aliases the history uses for ids are unchanged.
    expect(resolveId(store.get().aliases, "p1")).toBe("d1");
  });
});
