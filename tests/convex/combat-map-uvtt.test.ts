// Universal VTT import on the server (plan .omc/plans/uvtt-import.yaml, tracer UV1; docs/tasks/TASK-UV1-UVTT-IMPORT.md):
// `combatMapWalls.importRuns` adds a file's walls and doors to a published map in one call, and its lights as wall
// torches (plan answers-0101, UL1; docs/tasks/TASK-UL1-UVTT-LIGHTS.md).
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { MAX_WALL_RUNS } from "../../convex/lib/combatMapWalls";
import { MAX_COMBAT_OBJECTS } from "../../convex/lib/combatMaps";
import { DIM_REACH_MAX } from "../../src/lib/domain/combat-map/light";
import { errorCode, key, setupWithCampaign } from "./helpers";

type Point = [number, number];
/** A level-1 Bard with Instinct +0. */
const BARD = {
  classId: "bard",
  subclassId: "troubadour",
  ancestry: { kind: "single" as const, id: "elf" },
  communityId: "loreborne",
  traits: { agility: 0, strength: -1, finesse: 1, instinct: 0, presence: 2, knowledge: 1 },
  name: "Ash",
  pronouns: "",
  description: "",
  primaryWeaponId: "rapier",
  armorId: "gambeson-armor",
  potion: "Minor Health Potion",
  classItem: "",
  background: [],
  experiences: ["Wandering minstrel", "Silver tongue"],
  domainCards: ["deft-deceiver", "book-of-ava"],
  connections: [],
};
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
    expect(result).toEqual({ added: 4, torches: 0 });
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
    expect(await call([])).toEqual({ added: 0, torches: 0 });
    expect(errorCode(await gm.mutation(api.combatMapWalls.importRuns, { campaignId, mapId: "nope", runs: [] }).catch((e) => e))).toBe("COMBAT_MAP_NOT_FOUND");
    // The editor's first edit makes a draft; an import then waits for Publish or Discard.
    await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[1, 1], [2, 1]] });
    expect(errorCode(await call([wall([[4, 4], [5, 4]])]).catch((e) => e))).toBe("INVALID");
    expect(await runs()).toHaveLength(0);
  });

  it("turns lights into lit wall torches on the published map, clamped onto it (UL1)", async () => {
    const { gm, campaignId, mapId } = await setup();
    const result = await gm.mutation(api.combatMapWalls.importRuns, { campaignId, mapId, runs: [], lights: [{ x: 4.123, y: 5.5 }, { x: -2, y: 999 }] });
    expect(result).toEqual({ added: 0, torches: 2 });
    const layout = (await gm.query(api.combatMaps.get, { campaignId, mapId }))!;
    expect(layout.objects.map(({ kind, x, y, r, rot, lit }) => ({ kind, x, y, r, rot, lit }))).toEqual([
      { kind: "walltorch", x: 4.123, y: 5.5, r: 0.6, rot: 0, lit: undefined }, // absent `lit` = lit
      { kind: "walltorch", x: 0, y: layout.h, r: 0.6, rot: 0, lit: undefined },
    ]);
    expect(await gm.query(api.combatMapDraft.status, { campaignId, mapId })).toBeNull();
  });

  it("stores a light's range as the torch's dim edge; an unusable one leaves the standard reach (UL2)", async () => {
    const { gm, campaignId, mapId } = await setup();
    const ranges = [8, undefined, 0, -4, NaN, Infinity, 500];
    await gm.mutation(api.combatMapWalls.importRuns, {
      campaignId,
      mapId,
      runs: [],
      lights: ranges.map((range, i) => ({ x: i + 1, y: 2, ...(range === undefined ? {} : { range }) })),
    });
    const { objects } = (await gm.query(api.combatMaps.get, { campaignId, mapId }))!;
    expect(objects.map((o) => o.dimReach)).toEqual([8, undefined, undefined, undefined, undefined, undefined, DIM_REACH_MAX]);
    expect(objects.filter((o) => "dimReach" in o)).toHaveLength(2);
  });

  it("a torch's reach survives the draft, other edits, a delete and its undo, Publish and a map copy (UL2)", async () => {
    const { gm, campaignId, mapId } = await setup();
    await gm.mutation(api.combatMapWalls.importRuns, { campaignId, mapId, runs: [], lights: [{ x: 4, y: 4, range: 8 }, { x: 9, y: 9, range: 5 }] });
    const torches = async (id: string, draft = false) => (await gm.query(api.combatMaps.get, { campaignId, mapId: id, ...(draft ? { draft: true } : {}) }))!.objects;
    const [first, second] = await torches(mapId);

    // The first edit makes the draft: both copies carry the reach, and a move and a resize keep it.
    await gm.mutation(api.combatMapEdit.moveObject, { campaignId, objectId: first!._id, x: 6, y: 4 });
    await gm.mutation(api.combatMapEdit.updateObject, { campaignId, objectId: first!._id, r: 1, lit: false });
    expect((await torches(mapId, true)).map((o) => o.dimReach)).toEqual([8, 5]);

    // Delete and undo (the editor sends the object back as it read it).
    const copy = (await torches(mapId, true)).find((o) => o.dimReach === 5)!;
    const { _id, ...object } = copy;
    const { original } = await gm.mutation(api.combatMapEdit.removeObject, { campaignId, objectId: _id });
    expect(original).toBe(second!._id);
    await gm.mutation(api.combatMapEdit.restoreObject, { campaignId, mapId, object, original: original! });
    await gm.mutation(api.combatMapDraft.publish, { campaignId, mapId });
    const published = await torches(mapId);
    expect(published.map(({ _id: id, x, dimReach }) => ({ id, x, dimReach }))).toEqual([
      { id: first!._id, x: 6, dimReach: 8 },
      { id: second!._id, x: 9, dimReach: 5 },
    ]);

    const { mapId: copied } = await gm.mutation(api.combatMaps.duplicate, { campaignId, mapId, idempotencyKey: key() });
    expect((await torches(copied)).map((o) => o.dimReach)).toEqual([8, 5]);

    // A restore with a reach no import would store is refused.
    for (const dimReach of [0, -1, NaN, DIM_REACH_MAX + 1]) {
      const call = gm.mutation(api.combatMapEdit.restoreObject, { campaignId, mapId, object: { ...object, dimReach } });
      expect(errorCode(await call.catch((e) => e))).toBe("INVALID");
    }
  });

  it("a pasted torch keeps its reach: addObject stores a dimReach and refuses one out of range (dcm-p8b1.1)", async () => {
    const { gm, campaignId, mapId } = await setup();
    const add = (dimReach?: number) => gm.mutation(api.combatMapEdit.addObject, { campaignId, mapId, kind: "walltorch", x: 3, y: 3, ...(dimReach === undefined ? {} : { dimReach }) });
    await add(5);
    await add();
    for (const dimReach of [0, -1, NaN, DIM_REACH_MAX + 1]) expect(errorCode(await add(dimReach).catch((e) => e))).toBe("INVALID");
    const { objects } = (await gm.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!;
    expect(objects.map((o) => o.dimReach)).toEqual([5, undefined]);
  });

  it("stops at the map's object cap, still adds the walls and says how many torches came in (UL1)", async () => {
    const { t, gm, campaignId, mapId, runs } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < MAX_COMBAT_OBJECTS - 2; i++) await ctx.db.insert("combatMapObjects", { mapId, kind: "crate", x: 1, y: 1, r: 0.8, rot: 0 });
    });
    const lights = Array.from({ length: 5 }, (_, i) => ({ x: i + 1, y: 2 }));
    const call = () => gm.mutation(api.combatMapWalls.importRuns, { campaignId, mapId, runs: [wall([[1, 1], [5, 1]])], lights });
    expect(await call()).toEqual({ added: 1, torches: 2 });
    expect(await call()).toEqual({ added: 1, torches: 0 });
    expect(await runs()).toHaveLength(2);
    const objects = (await gm.query(api.combatMaps.get, { campaignId, mapId }))!.objects;
    expect(objects).toHaveLength(MAX_COMBAT_OBJECTS);
    expect(objects.filter((o) => o.kind === "walltorch").map((o) => o.x)).toEqual([1, 2]);
  });

  it("a light without a real position is INVALID and adds nothing (UL1)", async () => {
    const { gm, campaignId, mapId, runs } = await setup();
    const call = gm.mutation(api.combatMapWalls.importRuns, { campaignId, mapId, runs: [wall([[1, 1], [5, 1]])], lights: [{ x: 1, y: 1 }, { x: Infinity, y: 1 }] });
    expect(errorCode(await call.catch((e) => e))).toBe("INVALID");
    expect(await runs()).toHaveLength(0);
    expect((await gm.query(api.combatMaps.get, { campaignId, mapId }))!.objects).toHaveLength(0);
  });

  it("an imported torch lights the map at night as a hand-placed wall torch does (UL1)", async () => {
    const { t, gm, campaignId, mapId } = await setup();
    const { characterId } = await gm.mutation(api.characters.create, { campaignId, draft: BARD, idempotencyKey: key() });
    await gm.mutation(api.combatTokens.addParty, { campaignId, mapId, idempotencyKey: key() });
    const { tokenId: goblin } = await gm.mutation(api.combatTokens.addCustom, { campaignId, mapId, name: "Goblin", hp: 3, side: "enemy", idempotencyKey: key() });
    const ash = (await gm.query(api.combatTokensReads.list, { campaignId, mapId })).find((token) => token.name === "Ash")!;
    await t.run(async (ctx) => {
      await ctx.db.patch("combatMaps", mapId, { source: "image" }); // as an imported map: drawn objects still light it
      await ctx.db.patch("combatTokens", ash._id, { x: 5, y: 10, face: 0 });
      await ctx.db.patch("combatTokens", goblin, { x: 15, y: 10 });
      const time = await ctx.db.query("campaignTime").withIndex("by_campaign", (q) => q.eq("campaignId", campaignId)).unique();
      if (time === null) await ctx.db.insert("campaignTime", { campaignId, week: 1, cycle: "NIGHT", cycleDay: 3 });
      else await ctx.db.patch("campaignTime", time._id, { cycle: "NIGHT", cycleDay: 3 });
    });
    /** What Ash at (5, 10), facing east at night, sees: the squares and the tokens (the Goblin is at (15, 10)). */
    const view = async () => {
      const seen = await gm.query(api.combatVision.previewAs, { campaignId, characterId, mapId });
      if (seen.state !== "ok") throw new Error(`expected a view, got ${seen.state}`);
      return { vision: seen.vision, others: seen.others.map((o) => o.name) };
    };
    const dark = await view();
    expect(dark.others).toEqual([]);

    await gm.mutation(api.combatMapWalls.importRuns, { campaignId, mapId, runs: [], lights: [{ x: 15.5, y: 8.5 }] });
    const imported = await view();
    expect(imported.others).toEqual(["Goblin"]);
    expect(imported.vision).not.toEqual(dark.vision);

    const [torch] = (await gm.query(api.combatMaps.get, { campaignId, mapId }))!.objects;
    await gm.mutation(api.combatMapEdit.removeObject, { campaignId, objectId: torch!._id });
    await gm.mutation(api.combatMapEdit.addObject, { campaignId, mapId, kind: "walltorch", x: 15.5, y: 8.5 });
    await gm.mutation(api.combatMapDraft.publish, { campaignId, mapId });
    expect(await view()).toEqual(imported);
  });
});
