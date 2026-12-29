// Universal VTT import on the server (plan .omc/plans/uvtt-import.yaml, tracer UV1; docs/tasks/TASK-UV1-UVTT-IMPORT.md):
// `combatMapWalls.importRuns` adds a file's walls and doors to a published map in one call.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { MAX_WALL_RUNS } from "../../convex/lib/combatMapWalls";
import { errorCode, key, setupWithCampaign } from "./helpers";

type Point = [number, number];
const wall = (points: Point[]) => ({ kind: "wall" as const, points });

describe("combatMapWalls.importRuns (UV1)", () => {
  async function setup() {
    const world = await setupWithCampaign();
    const { gm, campaignId } = world;
    const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
    const runs = async () => (await gm.query(api.combatMapWalls.list, { campaignId, mapId }))?.walls ?? [];
    return { ...world, mapId, runs };
  }

  it("adds walls and doors to the published map; an open door stays open and points are clamped onto the map", async () => {
    const { gm, campaignId, mapId, runs } = await setup();
    const result = await gm.mutation(api.combatMapWalls.importRuns, {
      campaignId,
      mapId,
      runs: [wall([[1, 1], [5, 1], [5, 4]]), { kind: "door", points: [[5, 4], [5, 5]], open: true }, { kind: "door", points: [[2, 1], [3, 1]] }, wall([[-3, 2], [999, 2]])],
    });
    expect(result).toEqual({ added: 4 });
    const stored = await runs();
    expect(stored.map((r) => [r.kind, r.open ?? false])).toEqual([["wall", false], ["door", true], ["door", false], ["wall", false]]);
    expect(stored[3]!.points[0]).toEqual([0, 2]);
    expect(stored[3]!.points[1]![1]).toBe(2);
    // Published, not a draft: nothing to publish.
    expect(await gm.query(api.combatMapDraft.status, { campaignId, mapId })).toBeNull();
  });

  it("refuses a bad run, a map over its cap and a map with a draft, adding nothing", async () => {
    const { gm, campaignId, mapId, runs } = await setup();
    const call = (list: ReturnType<typeof wall>[]) => gm.mutation(api.combatMapWalls.importRuns, { campaignId, mapId, runs: list });
    expect(errorCode(await call([wall([[1, 1], [2, 1]]), wall([[3, 3], [3, 3]])]).catch((e) => e))).toBe("INVALID");
    expect(errorCode(await call(Array.from({ length: MAX_WALL_RUNS + 1 }, (_, i) => wall([[1, 1], [2 + i / 1000, 1]]))).catch((e) => e))).toBe("COMBAT_WALL_LIMIT");
    expect(await runs()).toHaveLength(0);
    expect(await call([])).toEqual({ added: 0 });
    expect(errorCode(await gm.mutation(api.combatMapWalls.importRuns, { campaignId, mapId: "nope", runs: [] }).catch((e) => e))).toBe("COMBAT_MAP_NOT_FOUND");
    // The editor's first edit makes a draft; an import then waits for Publish or Discard.
    await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[1, 1], [2, 1]] });
    expect(errorCode(await call([wall([[4, 4], [5, 4]])]).catch((e) => e))).toBe("INVALID");
    expect(await runs()).toHaveLength(0);
  });
});
