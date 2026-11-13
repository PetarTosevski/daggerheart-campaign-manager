import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { lineSquares, paintedAmong, polygonSquares, shapeAreas, squareIndex, type ShapePoint } from "../../src/components/combat-map/editor/edit-model";
import { inverseOf, snapshotOf, type Intent } from "../../src/components/combat-map/editor/history";
import { decodeCells } from "../../src/components/combat-map/map-view/cells";
import { rasterize } from "../../src/lib/combat-map/raster";
import { buildMovementGrid } from "../../src/lib/domain/combat-map/movement";
import { key, setupWithCampaign } from "./helpers";

// Map editor MF4 (bead dcm-5rhs.19): the Terrain tool's polygons, paths and rivers are layout areas made with
// combatMapAreaEdit.insert (one step; the painted squares under them erased in the same step), undone by remove.

const RIVER: ShapePoint[] = [[0, 4], [12, 9], [30, 7]];
const POLY: ShapePoint[] = [[3, 12], [9, 12], [9, 18], [3, 18]];

async function paintedMap() {
  const ctx = await setupWithCampaign();
  const { t, gm, campaignId } = ctx;
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  await t.run((c) => c.db.patch("combatMaps", mapId, { style: undefined }));
  const draft = async () => (await gm.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!;
  const walls = async () => (await gm.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!.walls;
  return { ...ctx, mapId, draft, walls };
}
type Fixture = Awaited<ReturnType<typeof paintedMap>>;

/** Runs the editor's intents with the GM's client, as `use-edit-mutations.ts` and `area-tools.tsx` do. */
async function run(f: Fixture, intents: readonly Intent[], aliases: Map<string, string>) {
  const { gm, campaignId, mapId } = f;
  const id = (name: string) => aliases.get(name) ?? name;
  for (const intent of intents) {
    if (intent.op === "paint") {
      await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: intent.squares, paint: intent.paint });
    } else if (intent.op === "area" && intent.call.fn === "insert") {
      const resolved = id(intent.call.area.id);
      const area = { ...intent.call.area, id: resolved.startsWith("new:") ? "" : resolved };
      const { areaId } = await gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area, index: intent.call.index });
      aliases.set(intent.call.area.id, areaId);
    } else if (intent.op === "area" && intent.call.fn === "remove") {
      await gm.mutation(api.combatMapAreaEdit.remove, { campaignId, mapId, areaId: id(intent.call.areaId) });
    } else throw new Error(`not used here: ${intent.op}`);
  }
}

/** The intents `useEditMutations().addAreas` records for a finished shape. */
function shapeStep(areas: ReturnType<typeof shapeAreas>, existing: number, erase: number[], tag: string): Intent[] {
  return [
    ...areas.map((area, i): Intent => ({ op: "area", call: { fn: "insert", area: { ...area, id: `new:${tag}${i}` }, index: existing + i } })),
    ...(erase.length > 0 ? [{ op: "paint", squares: erase, paint: "eraseTerrain" } as Intent] : []),
  ];
}

describe("terrain shapes as areas (MF4)", () => {
  it("a River is a water path and a deep channel on top, numbered by the server, erasing the paint under it; undo restores the map", async () => {
    const f = await paintedMap();
    const { gm, campaignId, mapId } = f;
    // A painted map: a sand square on the river's way and one off it.
    const onRiver = squareIndex(12, 9, 30);
    const off = squareIndex(25, 18, 30);
    await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [onRiver, off], paint: "sand" });
    const layout = await f.draft();
    const before = { areas: layout.areas, cells: layout.cells };
    const river = shapeAreas("line", RIVER, 3, "water");
    const squares = lineSquares(RIVER, 3, layout.w, layout.h);
    const erase = paintedAmong(squares, layout.cells, layout.textureCells, layout.w);
    expect(erase).toEqual([onRiver]);
    const step = shapeStep(river, layout.areas.length, erase, "r");
    const undo = step.flatMap((i) => inverseOf(i, snapshotOf(layout, [])) ?? []).reverse();
    const aliases = new Map<string, string>();
    await run(f, step, aliases);

    const after = await f.draft();
    const added = after.areas.slice(before.areas.length);
    expect(added.map(({ terrain, shape, width }) => ({ terrain, shape, width }))).toEqual([
      { terrain: "water", shape: "path", width: 3 },
      { terrain: "deep", shape: "path", width: 1 },
    ]);
    expect(added.every((a) => typeof a.id === "string" && /^a\d+$/.test(a.id))).toBe(true);
    expect(aliases.get("new:r0")).toBe(added[0]!.id);
    // Movement reads one terrain per square: the river's squares are water or deep water (difficult), the painted
    // sand off the river stays, and nothing else changed.
    const paint = decodeCells(after.cells, after.w, after.h).paint;
    expect(paint).toEqual({ "25,18": "sand" });
    const grid = rasterize({ w: after.w, h: after.h, base: after.base, areas: after.areas }, 1, paint);
    const wet = squares.filter((s) => ["water", "deep"].includes(grid[Math.floor(s / after.w)]![s % after.w]!));
    expect(wet).toEqual(squares);
    const channel = lineSquares(RIVER, 1, after.w, after.h);
    expect(channel.length).toBeGreaterThan(0);
    expect(squares.filter((s) => grid[Math.floor(s / after.w)]![s % after.w] === "deep")).toEqual(channel);
    const move = buildMovementGrid({ w: after.w, h: after.h, base: after.base, areas: after.areas, paint });
    expect(squares.every((s) => move.difficult[s] === 1)).toBe(true);
    // The published map is unchanged until Publish (the edit wrote the draft).
    expect((await gm.query(api.combatMaps.get, { campaignId, mapId }))!.areas).toHaveLength(before.areas.length);

    // Undo: the paint comes back, both areas go (by their server ids).
    await run(f, undo, aliases);
    const undone = await f.draft();
    expect(undone.areas).toEqual(before.areas);
    expect(decodeCells(undone.cells, undone.w, undone.h).paint).toEqual(decodeCells(before.cells, layout.w, layout.h).paint);
  });

  it("a polygon is one poly area, selectable later by its id; a path keeps its width", async () => {
    const f = await paintedMap();
    const layout = await f.draft();
    const aliases = new Map<string, string>();
    await run(f, shapeStep([...shapeAreas("poly", POLY, 1, "stone"), ...shapeAreas("line", [[0, 2], [29, 2]], 2, "path")], layout.areas.length, [], "p"), aliases);
    const after = await f.draft();
    const [poly, path] = after.areas.slice(layout.areas.length);
    expect(poly).toMatchObject({ id: aliases.get("new:p0"), terrain: "stone", shape: "poly", points: POLY.map((p) => [...p]) });
    expect(path).toMatchObject({ id: aliases.get("new:p1"), terrain: "path", shape: "path", width: 2 });
    const grid = rasterize({ w: after.w, h: after.h, base: after.base, areas: after.areas });
    expect(polygonSquares(POLY, after.w, after.h).every((s) => grid[Math.floor(s / after.w)]![s % after.w] === "stone")).toBe(true);
    // The Areas tool edits it like any other area.
    await f.gm.mutation(api.combatMapAreaEdit.setTerrain, { campaignId: f.campaignId, mapId: f.mapId, areaId: poly!.id!, terrain: "sand" });
    expect((await f.draft()).areas.find((a) => a.id === poly!.id)?.terrain).toBe("sand");
  });
});
