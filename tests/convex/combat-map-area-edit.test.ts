import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { CombatMapLayout } from "../../convex/combatMaps";
import { MAX_AREA_POINTS, MAX_COMBAT_AREAS } from "../../convex/lib/combatMaps";
import type { CombatArea } from "../../convex/lib/validators/combatMaps";
import { movedArea } from "../../src/components/combat-map/editor/area-model";
import { inverseOf, snapshotOf, type Intent } from "../../src/components/combat-map/editor/history";
import { errorCode, key, setupWithCampaign } from "./helpers";

// Editing generated maps (plan .omc/plans/map-editor.yaml, tracer ME10; docs/tasks/TASK-ME10.md): each area edit is a
// single-field intent on one area id and writes the draft; resize shifts objects, walls, cells and areas with the
// anchor, and a crop removes what it leaves outside. Undo (the editor's inverse intents) puts a crop back.

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

const AREAS: CombatArea[] = [
  { id: "a1", terrain: "water", shape: "rect", x: 26, y: 2, w: 3, h: 3 },
  { id: "a2", terrain: "sand", shape: "ellipse", x: 10, y: 10, rx: 3, ry: 2 },
  { id: "a3", terrain: "stone", shape: "poly", points: [[2, 2], [6, 2], [6, 6]] },
  { id: "a4", terrain: "path", shape: "path", points: [[0, 15], [12, 15]], width: 2 },
  { id: "a5", terrain: "wall", shape: "border", width: 1 },
];

/** A generated 30 x 20 map with five areas, a crate near the right edge and a tree inside, two runs and some paint. */
async function withMap() {
  const ctx = await setupWithCampaign();
  const { t, gm, campaignId } = ctx;
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  await t.run(async (c) => {
    // Classic (the default style is the GM's, Sprites unless they picked Classic).
    await c.db.patch("combatMaps", mapId, { source: "generated", areas: AREAS, style: undefined });
    await c.db.insert("combatMapObjects", { mapId, kind: "crate", x: 28, y: 5, r: 0.5, rot: 0 });
    await c.db.insert("combatMapObjects", { mapId, kind: "tree", x: 10, y: 10, r: 1, rot: 0.5 });
    await c.db.insert("combatMapWalls", { mapId, kind: "wall", points: [[27, 2], [29, 2]] });
    await c.db.insert("combatMapWalls", { mapId, kind: "door", points: [[1, 1], [3, 1]], style: "wood" });
  });
  // Terrain at (2, 0) and (28, 0); a sight blocker at (29, 19).
  await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [2, 28], paint: "water" });
  await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [19 * 30 + 29], paint: "block" });
  await gm.mutation(api.combatMapDraft.publish, { campaignId, mapId });
  const draft = async () => (await gm.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!;
  const published = async () => (await gm.query(api.combatMaps.get, { campaignId, mapId }))!;
  const walls = async () => (await gm.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!.walls;
  const area = async (id: string) => (await draft()).areas.find((a) => a.id === id);
  return { ...ctx, mapId, draft, published, walls, area };
}

type Fixture = Awaited<ReturnType<typeof withMap>>;

/** Runs one of the editor's intents with the GM's client, as `use-edit-mutations.ts` / `area-tools.tsx` do. */
async function run(f: Fixture, intent: Intent, aliases: Map<string, string>) {
  const { gm, campaignId, mapId } = f;
  const id = (name: string) => aliases.get(name) ?? name;
  switch (intent.op) {
    case "paint":
      await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: intent.squares, paint: intent.paint });
      return;
    case "addObject": {
      const { spec } = intent;
      const { objectId } = await gm.mutation(api.combatMapEdit.addObject, { campaignId, mapId, ...spec.place, x: spec.x, y: spec.y });
      aliases.set(intent.ref, objectId);
      await gm.mutation(api.combatMapEdit.moveObject, { campaignId, objectId, x: spec.x, y: spec.y });
      await gm.mutation(api.combatMapEdit.updateObject, { campaignId, objectId, ...(spec.r === undefined ? {} : { r: spec.r }), ...(spec.rot ? { rot: spec.rot } : {}) });
      return;
    }
    case "restoreObject": {
      const { objectId } = await gm.mutation(api.combatMapEdit.restoreObject, { campaignId, mapId, object: intent.object });
      aliases.set(intent.ref, objectId);
      return;
    }
    case "addWall": {
      const { wallId } = await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, ...intent.wall });
      aliases.set(intent.ref, wallId);
      return;
    }
    case "area": {
      const call = intent.call;
      switch (call.fn) {
        case "resize":
          await gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, ...call.sides });
          return;
        case "insert":
          await gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area: call.area, index: call.index });
          return;
        case "move":
          await gm.mutation(api.combatMapAreaEdit.move, { campaignId, mapId, areaId: id(call.areaId), dx: call.dx, dy: call.dy });
          return;
        default:
          throw new Error(`not used here: ${call.fn}`);
      }
    }
    default:
      throw new Error(`not used here: ${intent.op}`);
  }
}

/** What a layout looks like regardless of row ids. */
function shape(layout: CombatMapLayout, walls: readonly { kind: string; points: number[][]; style?: string }[]) {
  const objects = layout.objects.map(({ kind, x, y, r, rot }) => ({ kind, x, y, r, rot })).sort((a, b) => a.kind.localeCompare(b.kind));
  const runs = walls.map(({ kind, points, style }) => ({ kind, points, style })).sort((a, b) => a.kind.localeCompare(b.kind));
  const cells = [...layout.cells].sort((a, b) => `${a.layer}${a.tile}`.localeCompare(`${b.layer}${b.tile}`));
  return { w: layout.w, h: layout.h, areas: layout.areas, objects, runs, cells };
}

describe("area edits", () => {
  it("move, a handle, terrain, delete: one field of one area, in the draft only", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId } = f;
    await gm.mutation(api.combatMapAreaEdit.move, { campaignId, mapId, areaId: "a2", dx: 1.5, dy: -1 });
    expect(await f.area("a2")).toEqual(movedArea(AREAS[1]!, 1.5, -1));
    // Bottom-right corner of the rectangle; the top-left stays.
    await gm.mutation(api.combatMapAreaEdit.moveVertex, { campaignId, mapId, areaId: "a1", index: 2, x: 30, y: 7 });
    expect(await f.area("a1")).toEqual({ id: "a1", terrain: "water", shape: "rect", x: 26, y: 2, w: 4, h: 5 });
    // A corner never passes the opposite one.
    await gm.mutation(api.combatMapAreaEdit.moveVertex, { campaignId, mapId, areaId: "a1", index: 2, x: 20, y: 0 });
    expect(await f.area("a1")).toEqual({ id: "a1", terrain: "water", shape: "rect", x: 26, y: 2, w: 0.5, h: 0.5 });
    await gm.mutation(api.combatMapAreaEdit.moveVertex, { campaignId, mapId, areaId: "a3", index: 1, x: 7, y: 1 });
    expect((await f.area("a3"))!.points).toEqual([[2, 2], [7, 1], [6, 6]]);
    await gm.mutation(api.combatMapAreaEdit.setTerrain, { campaignId, mapId, areaId: "a3", terrain: "lava" });
    expect(await f.area("a3")).toEqual({ id: "a3", terrain: "lava", shape: "poly", points: [[2, 2], [7, 1], [6, 6]] });
    await gm.mutation(api.combatMapAreaEdit.remove, { campaignId, mapId, areaId: "a4" });
    const draft = await f.draft();
    expect(draft.areas.map((a) => a.id)).toEqual(["a1", "a2", "a3", "a5"]);
    // Players and the play view keep the published map.
    expect((await f.published()).areas).toEqual(AREAS);
  });

  it("refuses an unknown area, a border move, a missing handle and an out-of-reach coordinate", async () => {
    const { gm, campaignId, mapId } = await withMap();
    expect(await code(gm.mutation(api.combatMapAreaEdit.move, { campaignId, mapId, areaId: "a99", dx: 1, dy: 0 }))).toBe("COMBAT_AREA_NOT_FOUND");
    expect(await code(gm.mutation(api.combatMapAreaEdit.setTerrain, { campaignId, mapId, areaId: "nope", terrain: "grass" }))).toBe("COMBAT_AREA_NOT_FOUND");
    expect(await code(gm.mutation(api.combatMapAreaEdit.move, { campaignId, mapId, areaId: "a5", dx: 1, dy: 0 }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapAreaEdit.moveVertex, { campaignId, mapId, areaId: "a2", index: 2, x: 1, y: 1 }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapAreaEdit.move, { campaignId, mapId, areaId: "a2", dx: Number.NaN, dy: 0 }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapAreaEdit.moveVertex, { campaignId, mapId, areaId: "a3", index: 0, x: 1000, y: 0 }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapAreaEdit.move, { campaignId, mapId: "not-a-map", areaId: "a2", dx: 1, dy: 0 }))).toBe("COMBAT_MAP_NOT_FOUND");
  });

  it("texture: checked like the brush (Classic maps too since RB19, answer E6); null removes it", async () => {
    const f = await withMap();
    const { t, gm, campaignId, mapId } = f;
    // RB19 (dcm-6p93): a Classic map takes a texture too (tests/convex/map-editor-classic-texture.test.ts).
    expect(await code(gm.mutation(api.combatMapAreaEdit.setTexture, { campaignId, mapId, areaId: "a2", texture: { builtin: "forest/moss" } }))).toBe("ok");
    expect(await code(gm.mutation(api.combatMapAreaEdit.setTexture, { campaignId, mapId, areaId: "a2", texture: null }))).toBe("ok");
    // The draft carries the style (the Sprites switch writes it).
    const draftId = await t.run(async (c) => (await c.db.query("combatMaps").withIndex("by_campaign_draft", (q) => q.eq("campaignId", campaignId).eq("draftOf", mapId as Id<"combatMaps">)).first())!._id);
    await t.run((c) => c.db.patch("combatMaps", draftId, { style: "sprites" }));
    expect(await code(gm.mutation(api.combatMapAreaEdit.setTexture, { campaignId, mapId, areaId: "a2", texture: { builtin: "forest/no-such-texture" } }))).toBe("SPRITE_UNKNOWN");
    await gm.mutation(api.combatMapAreaEdit.setTexture, { campaignId, mapId, areaId: "a2", texture: { builtin: "forest/moss" } });
    expect(await f.area("a2")).toEqual({ ...AREAS[1], texture: { builtin: "forest/moss" } });
    await gm.mutation(api.combatMapAreaEdit.setTexture, { campaignId, mapId, areaId: "a2", texture: null });
    expect(await f.area("a2")).toEqual(AREAS[1]);
  });

  it("insert keeps a free id at its index, gives a taken one a fresh id, and stops at the area cap", async () => {
    const f = await withMap();
    const { t, gm, campaignId, mapId } = f;
    await gm.mutation(api.combatMapAreaEdit.remove, { campaignId, mapId, areaId: "a2" });
    expect(await gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area: AREAS[1]!, index: 1 })).toEqual({ areaId: "a2" });
    expect((await f.draft()).areas).toEqual(AREAS);
    const { areaId } = await gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area: AREAS[1]!, index: 99 });
    expect(areaId).toBe("a6");
    expect((await f.draft()).areas.at(-1)).toEqual({ ...AREAS[1], id: "a6" });
    const draftId = await t.run(async (c) => (await c.db.query("combatMaps").withIndex("by_campaign_draft", (q) => q.eq("campaignId", campaignId).eq("draftOf", mapId as Id<"combatMaps">)).first())!._id);
    const many = Array.from({ length: MAX_COMBAT_AREAS }, (_, i): CombatArea => ({ id: `a${i + 1}`, terrain: "grass", shape: "rect", x: 1, y: 1, w: 1, h: 1 }));
    await t.run((c) => c.db.patch("combatMaps", draftId, { areas: many }));
    expect(await code(gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area: AREAS[1]!, index: 0 }))).toBe("COMBAT_AREA_LIMIT");
    expect(await code(gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area: { ...AREAS[2]!, points: [[0, 0], [1, 1], [Number.POSITIVE_INFINITY, 0]] }, index: 0 }))).toBe("INVALID");
  });

  it("gives ids to areas that have none on the first area edit", async () => {
    const f = await withMap();
    const { t, gm, campaignId, mapId } = f;
    await t.run((c) => c.db.patch("combatMaps", mapId as Id<"combatMaps">, { areas: [{ terrain: "sand", shape: "rect", x: 1, y: 1, w: 2, h: 2 }, AREAS[1]!] }));
    await gm.mutation(api.combatMapAreaEdit.setTerrain, { campaignId, mapId, areaId: "a2", terrain: "snow" });
    expect((await f.draft()).areas.map((a) => [a.id, a.terrain])).toEqual([
      ["a3", "sand"],
      ["a2", "snow"],
    ]);
  });
});

describe("resize", () => {
  it("extends on the left and top: everything moves with the map, in the draft only", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId } = f;
    const before = await f.draft();
    const beforeWalls = await f.walls();
    expect(await gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 2, top: 1, right: 0, bottom: 3 })).toEqual({ objects: 0, walls: 0, areas: 0 });
    const after = await f.draft();
    expect([after.w, after.h]).toEqual([32, 24]);
    // Objects, runs and areas keep their place relative to the old map's top-left (the anchor's side).
    for (const o of before.objects) expect(after.objects).toContainEqual(expect.objectContaining({ kind: o.kind, x: o.x + 2, y: o.y + 1 }));
    expect((await f.walls()).map((w) => w.points)).toEqual(beforeWalls.map((w) => w.points.map(([x, y]) => [x! + 2, y! + 1])));
    expect(after.areas).toEqual(AREAS.map((a) => movedArea(a, 2, 1)));
    // Painted cells: (2, 0) -> (4, 1), (28, 0) -> (30, 1); the blocker (29, 19) -> (31, 20).
    const at = (layer: string, x: number, y: number) => {
      const tile = after.cells.find((c) => c.layer === layer && c.tile === Math.floor(y / 8));
      return tile?.cells[(y % 8) * after.w + x];
    };
    expect([at("terrain", 4, 1), at("terrain", 30, 1), at("terrain", 2, 0), at("block", 31, 20)]).toEqual(["e", "e", ".", "#"]);
    // Published map unchanged until Publish.
    expect([(await f.published()).w, (await f.published()).h]).toEqual([30, 20]);
    await gm.mutation(api.combatMapDraft.publish, { campaignId, mapId });
    expect([(await f.published()).w, (await f.published()).h]).toEqual([32, 24]);
  });

  it("crops on the right: what falls outside is removed and counted", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId } = f;
    expect(await gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 0, top: 0, right: -5, bottom: 0 })).toMatchObject({ objects: 1, walls: 1, areas: 1 });
    const after = await f.draft();
    expect([after.w, after.h]).toEqual([25, 20]);
    expect(after.objects.map((o) => o.kind)).toEqual(["tree"]);
    expect((await f.walls()).map((w) => w.kind)).toEqual(["door"]);
    expect(after.areas.map((a) => a.id)).toEqual(["a2", "a3", "a4", "a5"]);
    // The painted square at (28, 0) and the blocker at (29, 19) are gone; (2, 0) stays.
    expect(after.cells.filter((c) => c.layer === "block")).toEqual([]);
    expect(after.cells.find((c) => c.layer === "terrain")!.cells[2]).toBe("e");
    expect(after.cells.find((c) => c.layer === "terrain")!.cells.replace(/\./g, "")).toBe("e");
  });

  it("refuses sizes outside the bounds, part squares and uploaded images", async () => {
    const f = await withMap();
    const { t, gm, campaignId, mapId } = f;
    expect(await code(gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 0, top: 0, right: 35, bottom: 0 }))).toBe("COMBAT_MAP_SIZE");
    expect(await code(gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 0, top: -6, right: 0, bottom: -5 }))).toBe("COMBAT_MAP_SIZE");
    expect(await code(gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 0.5, top: 0, right: 0, bottom: 0 }))).toBe("INVALID");
    // (Each refusal rolls back, so no draft exists yet and the next one copies the image source.)
    await t.run((c) => c.db.patch("combatMaps", mapId as Id<"combatMaps">, { source: "image" }));
    expect(await code(gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 0, top: 0, right: 2, bottom: 0 }))).toBe("INVALID");
    await t.run((c) => c.db.patch("combatMaps", mapId as Id<"combatMaps">, { source: "generated" }));
    expect(await code(gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 0, top: 0, right: 0, bottom: 0 }))).toBe("ok");
    expect((await f.draft()).w).toBe(30);
  });

  it("undo of a crop (the editor's inverse intents) puts every object, run, area and painted square back", async () => {
    const f = await withMap();
    const { campaignId, mapId, gm } = f;
    // The first edit makes the draft; the editor then names the draft's rows.
    await gm.mutation(api.combatMapAreaEdit.setTerrain, { campaignId, mapId, areaId: "a2", terrain: "sand" });
    const layout = await f.draft();
    const walls = await f.walls();
    const before = shape(layout, walls);
    const crop: Intent = { op: "area", call: { fn: "resize", sides: { left: 0, top: -2, right: -5, bottom: 0 } } };
    const undo = inverseOf(crop, snapshotOf(layout, walls));
    expect(undo).not.toBeNull();
    const aliases = new Map<string, string>();
    await run(f, crop, aliases);
    expect(shape(await f.draft(), await f.walls())).not.toEqual(before);
    for (const intent of undo!) await run(f, intent, aliases);
    expect(shape(await f.draft(), await f.walls())).toEqual(before);
    // Redo crops again.
    await run(f, crop, aliases);
    expect((await f.draft()).w).toBe(25);
  });

  it("undo of an extension crops back to the same map", async () => {
    const f = await withMap();
    const { campaignId, mapId, gm } = f;
    await gm.mutation(api.combatMapAreaEdit.setTerrain, { campaignId, mapId, areaId: "a2", terrain: "sand" });
    const layout = await f.draft();
    const walls = await f.walls();
    const before = shape(layout, walls);
    const grow: Intent = { op: "area", call: { fn: "resize", sides: { left: 3, top: 0, right: 0, bottom: 2 } } };
    const undo = inverseOf(grow, snapshotOf(layout, walls))!;
    expect(undo).toEqual([{ op: "area", call: { fn: "resize", sides: { left: -3, top: 0, right: 0, bottom: -2 } } }]);
    const aliases = new Map<string, string>();
    await run(f, grow, aliases);
    for (const intent of undo) await run(f, intent, aliases);
    expect(shape(await f.draft(), await f.walls())).toEqual(before);
  });
});

describe("MF3: points, width, new areas and the 150-area cap", () => {
  it("insertVertex / removeVertex change one polygon's or path's points; their inverses undo them", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId } = f;
    await gm.mutation(api.combatMapAreaEdit.insertVertex, { campaignId, mapId, areaId: "a3", index: 1, x: 4, y: 1 });
    expect((await f.area("a3"))!.points).toEqual([[2, 2], [4, 1], [6, 2], [6, 6]]);
    await gm.mutation(api.combatMapAreaEdit.insertVertex, { campaignId, mapId, areaId: "a4", index: 2, x: 14, y: 16 });
    expect((await f.area("a4"))!.points).toEqual([[0, 15], [12, 15], [14, 16]]);
    // Undo through the editor's inverse: removeVertex at the same index.
    const layout = await f.draft();
    const remove: Intent = { op: "area", call: { fn: "removeVertex", areaId: "a3", index: 1 } };
    expect(inverseOf(remove, snapshotOf(layout, []))).toEqual([{ op: "area", call: { fn: "insertVertex", areaId: "a3", index: 1, x: 4, y: 1 } }]);
    await gm.mutation(api.combatMapAreaEdit.removeVertex, { campaignId, mapId, areaId: "a3", index: 1 });
    expect((await f.area("a3"))!.points).toEqual(AREAS[2]!.points);
    // The published map keeps its areas until Publish.
    expect((await f.published()).areas).toEqual(AREAS);
  });

  it("refuses a point on a rectangle, past the end, below the fewest points and past the cap", async () => {
    const f = await withMap();
    const { t, gm, campaignId, mapId } = f;
    expect(await code(gm.mutation(api.combatMapAreaEdit.insertVertex, { campaignId, mapId, areaId: "a1", index: 0, x: 1, y: 1 }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapAreaEdit.insertVertex, { campaignId, mapId, areaId: "a3", index: 9, x: 1, y: 1 }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapAreaEdit.insertVertex, { campaignId, mapId, areaId: "a3", index: 0, x: 1000, y: 1 }))).toBe("INVALID");
    // A triangle keeps 3 points, a path 2.
    expect(await code(gm.mutation(api.combatMapAreaEdit.removeVertex, { campaignId, mapId, areaId: "a3", index: 0 }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapAreaEdit.removeVertex, { campaignId, mapId, areaId: "a4", index: 0 }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapAreaEdit.removeVertex, { campaignId, mapId, areaId: "a99", index: 0 }))).toBe("COMBAT_AREA_NOT_FOUND");
    // 64 points is the most (MF3, was 40).
    await gm.mutation(api.combatMapAreaEdit.setTerrain, { campaignId, mapId, areaId: "a3", terrain: "stone" });
    const draftId = await t.run(async (c) => (await c.db.query("combatMaps").withIndex("by_campaign_draft", (q) => q.eq("campaignId", campaignId).eq("draftOf", mapId as Id<"combatMaps">)).first())!._id);
    const full = Array.from({ length: MAX_AREA_POINTS - 1 }, (_, i): number[] => [i * 0.25, (i % 2) * 2]);
    await t.run((c) => c.db.patch("combatMaps", draftId, { areas: [{ ...AREAS[2]!, points: full }] }));
    await gm.mutation(api.combatMapAreaEdit.insertVertex, { campaignId, mapId, areaId: "a3", index: 0, x: 0, y: 5 });
    expect((await f.area("a3"))!.points).toHaveLength(MAX_AREA_POINTS);
    expect(await code(gm.mutation(api.combatMapAreaEdit.insertVertex, { campaignId, mapId, areaId: "a3", index: 0, x: 0, y: 6 }))).toBe("INVALID");
  });

  it("setWidth sets a path's or border's width, null drops it; other shapes and out-of-bounds widths are INVALID", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId } = f;
    await gm.mutation(api.combatMapAreaEdit.setWidth, { campaignId, mapId, areaId: "a4", width: 3.5 });
    expect((await f.area("a4"))!.width).toBe(3.5);
    await gm.mutation(api.combatMapAreaEdit.setWidth, { campaignId, mapId, areaId: "a5", width: 2 });
    expect((await f.area("a5"))!.width).toBe(2);
    await gm.mutation(api.combatMapAreaEdit.setWidth, { campaignId, mapId, areaId: "a5", width: null });
    expect(await f.area("a5")).toEqual({ id: "a5", terrain: "wall", shape: "border" });
    expect(await code(gm.mutation(api.combatMapAreaEdit.setWidth, { campaignId, mapId, areaId: "a1", width: 2 }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapAreaEdit.setWidth, { campaignId, mapId, areaId: "a4", width: 0 }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapAreaEdit.setWidth, { campaignId, mapId, areaId: "a4", width: 99 }))).toBe("INVALID");
    // Undo: the old width, or null where none was set.
    const layout = await f.draft();
    expect(inverseOf({ op: "area", call: { fn: "width", areaId: "a4", width: 1 } }, snapshotOf(layout, []))).toEqual([
      { op: "area", call: { fn: "width", areaId: "a4", width: 3.5 } },
    ]);
    expect(inverseOf({ op: "area", call: { fn: "width", areaId: "a5", width: 1 } }, snapshotOf(layout, []))).toEqual([
      { op: "area", call: { fn: "width", areaId: "a5", width: null } },
    ]);
  });

  it("a new area (no id) is numbered and put on top; a polygon needs 3 points; the cap is 150", async () => {
    const f = await withMap();
    const { t, gm, campaignId, mapId } = f;
    const drawn: CombatArea = { id: "", terrain: "lava", shape: "ellipse", x: 15, y: 10, rx: 2, ry: 1.5 };
    expect(await gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area: drawn, index: AREAS.length })).toEqual({ areaId: "a6" });
    expect((await f.draft()).areas.at(-1)).toEqual({ ...drawn, id: "a6" });
    const flat: CombatArea = { terrain: "stone", shape: "poly", points: [[1, 1], [2, 2]] };
    expect(await code(gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area: flat, index: 0 }))).toBe("INVALID");
    expect(MAX_COMBAT_AREAS).toBe(150);
    const draftId = await t.run(async (c) => (await c.db.query("combatMaps").withIndex("by_campaign_draft", (q) => q.eq("campaignId", campaignId).eq("draftOf", mapId as Id<"combatMaps">)).first())!._id);
    const almost = Array.from({ length: MAX_COMBAT_AREAS - 1 }, (_, i): CombatArea => ({ id: `a${i + 1}`, terrain: "grass", shape: "rect", x: 1, y: 1, w: 1, h: 1 }));
    await t.run((c) => c.db.patch("combatMaps", draftId, { areas: almost }));
    expect(await code(gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area: drawn, index: 0 }))).toBe("ok");
    expect(await code(gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area: drawn, index: 0 }))).toBe("COMBAT_AREA_LIMIT");
  });

  it("resize returns the published rows a crop's removed draft copies stood for", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId } = f;
    const crate = (await f.published()).objects.find((o) => o.kind === "crate")!._id;
    const run = (await gm.query(api.combatMapWalls.list, { campaignId, mapId }))!.walls.find((w) => w.kind === "wall")!._id;
    const out = await gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 0, top: 0, right: -5, bottom: 0 });
    expect(out.originals?.map((o) => o.original).sort()).toEqual([crate, run].sort());
  });
});
