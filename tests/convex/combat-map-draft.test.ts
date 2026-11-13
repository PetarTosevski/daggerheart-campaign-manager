import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { MAX_COMBAT_MAPS } from "../../convex/lib/combatMaps";
import { recutTile, shiftExplored } from "../../convex/lib/combatMapDraft";
import { decodeExplored, encodeExplored, exploredLength } from "../../src/lib/domain/combat-map/index";
import { decodeCells } from "../../src/components/combat-map/map-view/cells";
import { ANCESTRIES, ARMOR, COMMUNITIES, cardsForDomains, getClass, subclassesForClass, WEAPONS } from "../../src/lib/srd/index";
import { errorCode, key, setupWithCampaign } from "./helpers";

// Draft, then publish (plan .omc/plans/map-editor.yaml, tracer ME5; docs/tasks/TASK-ME5.md): the GM's first edit makes
// a draft copy of the map; every edit writes to it; players, and the GM's play view, keep the published map until
// Publish copies the draft over it (tokens and fog untouched, tokens clamped into a smaller map); Discard deletes it.

type Setup = Awaited<ReturnType<typeof setupWithCampaign>>;
type Client = Setup["gm"];

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

function sheet(name: string) {
  const cls = getClass("warrior")!;
  return {
    classId: cls.id,
    subclassId: subclassesForClass("warrior")[0]!.id,
    ancestry: { kind: "single" as const, id: ANCESTRIES.find((a) => a.source === "core")!.id },
    communityId: COMMUNITIES.find((c) => c.source === "core")!.id,
    traits: { agility: 2, strength: 1, finesse: 1, instinct: 0, presence: 0, knowledge: -1 },
    name,
    pronouns: "",
    description: "",
    primaryWeaponId: WEAPONS.find((w) => w.slot === "primary" && w.tier === 1 && w.source === "core" && w.category === "physical" && !w.classId)!.id,
    armorId: ARMOR.find((a) => a.source === "core" && a.tier === 1)!.id,
    potion: "Minor Health Potion",
    classItem: "",
    background: [],
    experiences: ["Sellsword", "Lockpick"],
    domainCards: cardsForDomains(cls.domains, 1)
      .filter((c) => c.level === 1)
      .slice(0, 2)
      .map((c) => c.id),
    connections: [],
  };
}

/**
 * A live 30 x 20 map watched by a player: Ash at (5, 10) looking east, a Goblin at (15, 10) in view. The map holds a
 * crate, a tree, a door object and a secret door run, all published.
 */
async function withMap() {
  const ctx = await setupWithCampaign();
  const { t, gm, other: player, campaignId } = ctx;
  const joinCode = await gm.mutation(api.members.rotateJoinCode, { campaignId });
  await player.mutation(api.members.joinByCode, { code: joinCode });
  await player.mutation(api.characters.create, { campaignId, draft: sheet("Ash"), idempotencyKey: key() });
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  await gm.mutation(api.combatTokens.addParty, { campaignId, mapId, idempotencyKey: key() });
  const ash = (await gm.query(api.combatTokensReads.list, { campaignId, mapId })).find((tk) => tk.name === "Ash")!._id;
  const place = (tokenId: Id<"combatTokens">, x: number, y: number, face = 0) => t.run((c) => c.db.patch("combatTokens", tokenId, { x, y, face }));
  await place(ash, 5, 10, 0);
  const { tokenId: goblin } = await gm.mutation(api.combatTokens.addCustom, { campaignId, mapId, name: "Goblin", hp: 3, side: "enemy", idempotencyKey: key() });
  await place(goblin, 15, 10, Math.PI);
  const seeded = await t.run(async (c) => ({
    crate: await c.db.insert("combatMapObjects", { mapId, kind: "crate", x: 20, y: 3, r: 0.5, rot: 0 }),
    tree: await c.db.insert("combatMapObjects", { mapId, kind: "tree", x: 25, y: 15, r: 1, rot: 0 }),
    door: await c.db.insert("combatMapObjects", { mapId, kind: "door", x: 2, y: 2, r: 0.5, rot: 0 }),
    secret: await c.db.insert("combatMapWalls", { mapId, kind: "secret", points: [[1, 18], [3, 18]] }),
  }));
  const sees = async () => {
    const v = await player.query(api.combatVision.playerView, { campaignId });
    if (v.state !== "ok") throw new Error(`expected a view, got ${v.state}`);
    return v.others.map((o) => o.name);
  };
  /** Everything a player reads of the map. */
  const playerSees = async () => ({
    layout: await player.query(api.combatMaps.live, { campaignId }),
    walls: await player.query(api.combatMapWalls.list, { campaignId }),
    sources: await player.query(api.combatMapStyle.spriteSources, { campaignId, mapId }),
  });
  const draftRow = () => t.run(async (c) => (await c.db.query("combatMaps").collect()).find((m) => m.draftOf === mapId) ?? null);
  const rowsOn = (id: Id<"combatMaps">) =>
    t.run(async (c) => ({
      objects: await c.db.query("combatMapObjects").withIndex("by_map", (q) => q.eq("mapId", id)).collect(),
      walls: await c.db.query("combatMapWalls").withIndex("by_map", (q) => q.eq("mapId", id)).collect(),
      cells: await c.db.query("combatMapCells").withIndex("by_map_layer_tile", (q) => q.eq("mapId", id)).collect(),
      tokens: await c.db.query("combatTokens").withIndex("by_map", (q) => q.eq("mapId", id)).collect(),
    }));
  const publish = (c: Client = gm, id: string = mapId) => c.mutation(api.combatMapDraft.publish, { campaignId, mapId: id });
  const discard = (c: Client = gm, id: string = mapId) => c.mutation(api.combatMapDraft.discard, { campaignId, mapId: id });
  return { ...ctx, player, mapId, ash, goblin, seeded, place, sees, playerSees, draftRow, rowsOn, publish, discard };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("combat map drafts: players see nothing until Publish", () => {
  it("a player watching the map sees no change until Publish; then every edit at once", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, seeded } = f;
    const before = await f.playerSees();
    const gmBefore = await gm.query(api.combatMaps.get, { campaignId, mapId });
    expect(await f.sees()).toContain("Goblin");

    // The GM edits: paint, place, move, remove, a wall between Ash and the Goblin, a secret door's kind.
    await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [0, 1, 2], paint: "water" });
    const { objectId: campfire } = await gm.mutation(api.combatMapEdit.addObject, { campaignId, mapId, kind: "campfire", x: 8, y: 4 });
    await gm.mutation(api.combatMapEdit.moveObject, { campaignId, objectId: seeded.crate, x: 22, y: 5 });
    await gm.mutation(api.combatMapEdit.removeObject, { campaignId, objectId: seeded.tree });
    const { wallId } = await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[10, 0], [10, 20]] });
    await gm.mutation(api.combatMapWalls.update, { campaignId, wallId: seeded.secret, kind: "window" });

    // Players: nothing changed, not even the wall's effect on their sight; the GM's play view is the published map.
    expect(await f.playerSees()).toEqual(before);
    expect(await f.sees()).toContain("Goblin");
    expect(await gm.query(api.combatMaps.get, { campaignId, mapId })).toEqual(gmBefore);
    expect(await gm.query(api.combatMaps.list, { campaignId })).toHaveLength(1);

    // The editor reads the draft under the published map's id.
    const draft = (await gm.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!;
    expect(draft).toMatchObject({ _id: mapId, draft: true, live: true });
    expect(decodeCells(draft.cells, draft.w, draft.h).paint).toEqual({ "0,0": "water", "1,0": "water", "2,0": "water" });
    expect(draft.objects.map((o) => o.kind).sort()).toEqual(["campfire", "crate", "door"]);
    const draftWalls = (await gm.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!;
    expect(draftWalls.mapId).toBe(mapId);
    expect(draftWalls.walls.map((w) => w.kind).sort()).toEqual(["wall", "window"]);
    expect((await gm.query(api.combatMapStyle.spriteSources, { campaignId, mapId, draft: true })).mapId).toBe(mapId);
    const status = await gm.query(api.combatMapDraft.status, { campaignId, mapId });
    expect(status).toMatchObject({ mapId });

    expect(await f.publish()).toEqual({ published: true });
    const after = await f.playerSees();
    const layout = after.layout!;
    expect(decodeCells(layout.cells, layout.w, layout.h).paint).toEqual({ "0,0": "water", "1,0": "water", "2,0": "water" });
    // A moved object keeps its published id; a new one keeps the id addObject returned; a removed one is gone.
    expect(layout.objects.find((o) => o._id === seeded.crate)).toMatchObject({ x: 22, y: 5 });
    expect(layout.objects.find((o) => o._id === campfire)?.kind).toBe("campfire");
    expect(layout.objects.some((o) => o._id === seeded.tree)).toBe(false);
    expect(after.walls!.walls.map((w) => [w._id, w.kind])).toEqual(
      expect.arrayContaining([
        [seeded.secret, "window"],
        [wallId, "wall"],
      ]),
    );
    expect(await f.sees()).not.toContain("Goblin");
    expect(await gm.query(api.combatMapDraft.status, { campaignId, mapId })).toBeNull();
    expect(await f.draftRow()).toBeNull();
    // Everything the draft held moved onto the map; nothing is left behind.
    const left = await f.rowsOn(status!.draftId);
    expect(left).toEqual({ objects: [], walls: [], cells: [], tokens: [] });
  });

  it("the first edit copies layout, objects, walls and non-fog cells; never tokens, fog or the scene's underwater state", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    await gm.mutation(api.combatVision.paintFog, { campaignId, mapId, squares: [40, 41], mark: "hide" });
    await t.run((c) => c.db.insert("combatMapCells", { mapId, layer: "block", tile: 1, cells: "#".padEnd(8 * 30, ".") }));
    await t.run((c) => c.db.patch("combatMaps", mapId, { underwater: true }));
    expect(await f.draftRow()).toBeNull();

    await gm.mutation(api.combatMapEdit.updateObject, { campaignId, objectId: f.seeded.crate, rot: 1 });
    const draft = (await f.draftRow())!;
    expect(draft).toMatchObject({ live: false, draftOf: mapId, campaignId, w: 30, h: 20 });
    expect(draft.underwater).toBeUndefined();
    const rows = await f.rowsOn(draft._id);
    expect(rows.objects.map((o) => o.copyOf).sort()).toEqual([f.seeded.crate, f.seeded.tree, f.seeded.door].sort());
    expect(rows.objects.find((o) => o.copyOf === f.seeded.crate)?.rot).toBe(1);
    expect(rows.walls.map((w) => w.copyOf)).toEqual([f.seeded.secret]);
    expect(rows.cells.map((c) => c.layer)).toEqual(["block"]);
    expect(rows.tokens).toEqual([]);
    // The published crate is untouched.
    expect((await t.run((c) => c.db.get("combatMapObjects", f.seeded.crate)))?.rot).toBe(0);

    // One draft per map: further edits reuse it, by the published id or the draft's.
    await gm.mutation(api.combatMapEdit.updateObject, { campaignId, objectId: f.seeded.crate, rot: 2 });
    const copy = rows.objects.find((o) => o.copyOf === f.seeded.crate)!._id;
    await gm.mutation(api.combatMapEdit.updateObject, { campaignId, objectId: copy, r: 2 });
    await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId: draft._id, squares: [5], paint: "sand" });
    expect((await t.run(async (c) => (await c.db.query("combatMaps").collect()).length))).toBe(2);
    expect(await t.run((c) => c.db.get("combatMapObjects", copy))).toMatchObject({ rot: 2, r: 2 });

    // An object removed in the draft can no longer be edited by its published id.
    await gm.mutation(api.combatMapEdit.removeObject, { campaignId, objectId: f.seeded.crate });
    expect(await code(gm.mutation(api.combatMapEdit.moveObject, { campaignId, objectId: f.seeded.crate, x: 1, y: 1 }))).toBe("COMBAT_OBJECT_NOT_FOUND");

    // Publish leaves fog and tokens alone.
    const tokensBefore = (await f.rowsOn(mapId)).tokens;
    await f.publish();
    const live = await f.rowsOn(mapId);
    expect(live.tokens).toEqual(tokensBefore);
    expect(live.cells.map((c) => c.layer).sort()).toEqual(["block", "fog", "terrain"]);
    expect(live.objects.some((o) => o._id === f.seeded.crate)).toBe(false);
  });

  it("door and secret-door state changed in play while a draft is open is kept by Publish", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, seeded } = f;
    await gm.mutation(api.combatMapEdit.moveObject, { campaignId, objectId: seeded.crate, x: 21, y: 3 });
    // In play: the GM opens the door object and reveals the secret door (live rows).
    await gm.mutation(api.combatVision.toggleDoor, { campaignId, objectId: seeded.door, open: true });
    await gm.mutation(api.combatMapWalls.setRevealed, { campaignId, wallId: seeded.secret, revealed: true });
    // The reveal reaches the draft's copy too, without making a second draft.
    const draft = (await f.draftRow())!;
    expect((await f.rowsOn(draft._id)).walls[0]).toMatchObject({ copyOf: seeded.secret, revealed: true });
    await f.publish();
    const layout = (await f.player.query(api.combatMaps.live, { campaignId }))!;
    expect(layout.objects.find((o) => o._id === seeded.door)?.open).toBe(true);
    const walls = (await f.player.query(api.combatMapWalls.list, { campaignId }))!.walls;
    expect(walls).toEqual([{ _id: seeded.secret, kind: "secret", points: [[1, 18], [3, 18]], revealed: true }]);
    void mapId;
  });

  it("setRevealed never creates a draft", async () => {
    const f = await withMap();
    await f.gm.mutation(api.combatMapWalls.setRevealed, { campaignId: f.campaignId, wallId: f.seeded.secret, revealed: true });
    expect(await f.draftRow()).toBeNull();
  });

  it("style and setting are the map's drawing settings: they change the published map and its draft together", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId } = f;
    await gm.mutation(api.combatMapStyle.setStyle, { campaignId, mapId, style: "classic" });
    expect(await f.draftRow()).toBeNull();
    await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [0], paint: "sand" });
    await gm.mutation(api.combatMapStyle.setStyle, { campaignId, mapId, style: "sprites" });
    await gm.mutation(api.combatMapStyle.setSetting, { campaignId, mapId, setting: { builtin: "cave" } });
    const draft = (await f.draftRow())!;
    expect(draft).toMatchObject({ style: "sprites", setting: { builtin: "cave" }, settingPicked: true });
    expect((await f.player.query(api.combatMaps.live, { campaignId }))!).toMatchObject({ style: "sprites", setting: { builtin: "cave" } });
    expect((await gm.query(api.combatMapStyle.spriteSources, { campaignId, mapId, draft: true })).setting).toEqual({ builtin: "cave" });
  });
});

describe("combat map drafts: never listed, never counted, never a player's", () => {
  it("map lists skip drafts and a draft never counts toward the 30-map cap", async () => {
    const f = await withMap();
    const { gm, campaignId } = f;
    const maps: Id<"combatMaps">[] = [f.mapId];
    for (let i = 1; i < MAX_COMBAT_MAPS - 1; i++) {
      maps.push((await gm.mutation(api.combatMaps.create, { campaignId, size: "small", idempotencyKey: key() })).mapId);
    }
    // A draft of every one of the 29 maps.
    for (const mapId of maps) await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [0], paint: "sand" });
    expect(await f.t.run(async (c) => (await c.db.query("combatMaps").collect()).length)).toBe(2 * maps.length);
    // The 30th map still fits; the 31st does not.
    maps.push((await gm.mutation(api.combatMaps.create, { campaignId, size: "small", idempotencyKey: key() })).mapId);
    expect(await code(gm.mutation(api.combatMaps.create, { campaignId, size: "small", idempotencyKey: key() }))).toBe("COMBAT_MAP_LIMIT");
    expect(await code(gm.mutation(api.combatMaps.duplicate, { campaignId, mapId: f.mapId, idempotencyKey: key() }))).toBe("COMBAT_MAP_LIMIT");
    const listed = await gm.query(api.combatMaps.list, { campaignId });
    expect(listed.map((m) => m._id).sort()).toEqual([...maps].sort());
  });

  it("player-facing reads and play mutations refuse a draft's id; the GM cannot make a draft live", async () => {
    const f = await withMap();
    const { gm, player, campaignId } = f;
    await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId: f.mapId, squares: [0], paint: "sand" });
    const draftId = (await f.draftRow())!._id;
    expect(await code(player.query(api.combatMapWalls.list, { campaignId, mapId: draftId }))).toBe("COMBAT_MAP_NOT_FOUND");
    expect(await code(player.query(api.combatMapStyle.spriteSources, { campaignId, mapId: draftId }))).toBe("COMBAT_MAP_NOT_FOUND");
    // A player asking for the draft gets the published runs.
    expect(await player.query(api.combatMapWalls.list, { campaignId, draft: true })).toEqual(await player.query(api.combatMapWalls.list, { campaignId }));
    expect(await code(gm.mutation(api.combatMaps.setLive, { campaignId, mapId: draftId }))).toBe("COMBAT_MAP_NOT_FOUND");
    expect(await code(gm.mutation(api.combatMaps.rename, { campaignId, mapId: draftId, name: "Nope" }))).toBe("COMBAT_MAP_NOT_FOUND");
    expect(await code(gm.mutation(api.combatMaps.remove, { campaignId, mapId: draftId }))).toBe("COMBAT_MAP_NOT_FOUND");
    expect(await code(gm.mutation(api.combatTokens.addCustom, { campaignId, mapId: draftId, name: "Imp", hp: 1, side: "enemy", idempotencyKey: key() }))).toBe(
      "COMBAT_MAP_NOT_FOUND",
    );
    expect(await code(gm.mutation(api.combatVision.paintFog, { campaignId, mapId: draftId, squares: [0], mark: "hide" }))).toBe("COMBAT_MAP_NOT_FOUND");
    expect((await player.query(api.combatMaps.live, { campaignId }))!._id).toBe(f.mapId);
  });

  it("only the GM publishes, discards or reads a draft", async () => {
    const f = await withMap();
    await f.gm.mutation(api.combatMapEdit.paintCells, { campaignId: f.campaignId, mapId: f.mapId, squares: [0], paint: "sand" });
    expect(await code(f.publish(f.player))).toBe("FORBIDDEN");
    expect(await code(f.discard(f.player))).toBe("FORBIDDEN");
    expect(await code(f.player.query(api.combatMapDraft.status, { campaignId: f.campaignId, mapId: f.mapId }))).toBe("FORBIDDEN");
    expect(await f.draftRow()).not.toBeNull();
  });
});

describe("combat map drafts: Discard, delete and Publish's edges", () => {
  it("Discard deletes the draft and its rows; the map is as published; a second click does nothing", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId } = f;
    const before = await f.playerSees();
    await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[10, 0], [10, 20]] });
    await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [0], paint: "sand" });
    const draftId = (await f.draftRow())!._id;
    expect(await f.discard()).toEqual({ discarded: true });
    expect(await f.draftRow()).toBeNull();
    expect(await f.rowsOn(draftId)).toEqual({ objects: [], walls: [], cells: [], tokens: [] });
    expect(await f.playerSees()).toEqual(before);
    expect(await f.discard()).toEqual({ discarded: false });
    expect(await f.publish()).toEqual({ published: false });
  });

  it("deleting a map deletes its draft; Publish of a draft whose map is gone fails with COMBAT_MAP_NOT_FOUND", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[10, 0], [10, 20]] });
    const draftId = (await f.draftRow())!._id;
    await gm.mutation(api.combatMaps.remove, { campaignId, mapId });
    expect(await t.run((c) => c.db.get("combatMaps", draftId))).toBeNull();
    expect(await f.rowsOn(draftId)).toEqual({ objects: [], walls: [], cells: [], tokens: [] });
    expect(await code(f.publish())).toBe("COMBAT_MAP_NOT_FOUND");
    expect(await code(f.publish(gm, draftId))).toBe("COMBAT_MAP_NOT_FOUND");
  });

  it("a draft left behind by its map (deleted another way) cannot be published, discarded or edited: a code, not a crash", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[10, 0], [10, 20]] });
    const draftId = (await f.draftRow())!._id;
    await t.run((c) => c.db.delete("combatMaps", mapId));
    expect(await code(f.publish(gm, draftId))).toBe("COMBAT_MAP_NOT_FOUND");
    expect(await code(f.discard(gm, draftId))).toBe("COMBAT_MAP_NOT_FOUND");
    expect(await code(gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId: draftId, squares: [0], paint: "sand" }))).toBe("COMBAT_MAP_NOT_FOUND");
    expect(await gm.query(api.combatMapDraft.status, { campaignId, mapId: draftId })).toBeNull();
    expect(await gm.query(api.combatMaps.get, { campaignId, mapId: draftId, draft: true })).toBeNull();
  });

  it("Publish of a smaller draft clamps tokens inside it, recuts the fog and drops emptied explored areas", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    await f.place(f.goblin, 28, 18);
    await gm.mutation(api.combatVision.paintFog, { campaignId, mapId, squares: [0, 29, 30 * 12 + 3], mark: "hide" });
    await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [0], paint: "sand" });
    // ME10 will resize by intent; here the draft is shrunk to 20 x 15 directly.
    const draftId = (await f.draftRow())!._id;
    await t.run((c) => c.db.patch("combatMaps", draftId, { w: 20, h: 15 }));
    const characterId = await t.run(async (c) => (await c.db.query("characters").first())!._id);
    await t.run((c) => c.db.insert("combatExplored", { mapId, characterId, bits: "", updatedAt: 0 }));
    await f.publish();
    const map = (await gm.query(api.combatMaps.get, { campaignId, mapId }))!;
    expect([map.w, map.h]).toEqual([20, 15]);
    const goblin = await t.run((c) => c.db.get("combatTokens", f.goblin));
    expect([goblin!.x, goblin!.y]).toEqual([19, 14]);
    const fog = decodeCells(map.cells, map.w, map.h).fog;
    expect(fog).toEqual({ "0,0": "hide", "3,12": "hide" });
    expect(await t.run(async (c) => (await c.db.query("combatExplored").withIndex("by_map_character", (q) => q.eq("mapId", mapId)).collect()).length)).toBe(0);
  });

  it("an image map's grid change reaches its draft; an image over a map discards the draft", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    const storeImage = () =>
      t.run(async (c) => {
        const id = await c.storage.store(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], { type: "image/png" }));
        await (c.db as unknown as { patch: (id: Id<"_storage">, value: { contentType: string }) => Promise<void> }).patch(id, { contentType: "image/png" });
        return id;
      });
    await gm.mutation(api.combatMaps.attachImage, { campaignId, mapId, storageId: await storeImage(), width: 1200, height: 800 });
    await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[1, 1], [2, 1]] });
    // The draft shows the published map's image.
    expect((await gm.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!.image?.url).toEqual(expect.any(String));
    await gm.mutation(api.combatMaps.setGrid, { campaignId, mapId, grid: { cell: 60, offsetX: 0, offsetY: 0 }, imageWidth: 1200, imageHeight: 800 });
    const draft = (await f.draftRow())!;
    expect(draft.image?.grid.cell).toBe(60);
    expect([draft.w, draft.h]).toEqual([20, 13]);
    await gm.mutation(api.combatMaps.attachImage, { campaignId, mapId, storageId: await storeImage(), width: 1200, height: 800 });
    expect(await f.draftRow()).toBeNull();
  });

  it("recutTile cuts or pads each row to the new width and clears rows past the new height", () => {
    const tile = "ab.." + "...c" + "....".repeat(6); // 4 wide, rows 0 and 1 painted
    expect(recutTile(tile, 0, 4, 2, 10)).toBe("ab" + ".." + "..".repeat(6));
    expect(recutTile(tile, 0, 4, 6, 1)).toBe("ab...." + "......".repeat(7));
    expect(recutTile(tile, 0, 4, 2, 1)).toBe("ab" + "..".repeat(7));
    expect(recutTile("....".repeat(8), 0, 4, 4, 10)).toBeNull();
    expect(recutTile(tile, 2, 4, 4, 16)).toBeNull();
  });
});

describe("combat map duplicate (ME4 follow-up)", () => {
  it("copies the published walls, never the draft", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId } = f;
    await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[10, 0], [10, 20]] });
    await f.t.run((c) => c.db.patch("combatMapWalls", f.seeded.secret, { revealed: true, open: true }));
    const { mapId: copy } = await gm.mutation(api.combatMaps.duplicate, { campaignId, mapId, idempotencyKey: key() });
    const walls = (await gm.query(api.combatMapWalls.list, { campaignId, mapId: copy }))!.walls;
    expect(walls.map(({ kind, points, open, revealed }) => ({ kind, points, open, revealed }))).toEqual([
      { kind: "secret", points: [[1, 18], [3, 18]], open: true, revealed: true },
    ]);
    expect(await gm.query(api.combatMapDraft.status, { campaignId, mapId: copy })).toBeNull();
  });
});

// Map editor MF1 (docs/tasks/TASK-MF1.md): live door switches on both copies, one-intent openings, undo intents that
// keep ids (setPoints, restoreObject) and the light setting going through the draft.
describe("combat map drafts: MF1 follow-ups", () => {
  it("a wall door switched in the editor (draft copy) reaches players at once and Publish keeps it; a player's switch reaches the copy", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    const door = await t.run((c) => c.db.insert("combatMapWalls", { mapId, kind: "door", points: [[6, 9], [6, 12]] }));
    await gm.mutation(api.combatMapEdit.moveObject, { campaignId, objectId: f.seeded.crate, x: 21, y: 3 }); // makes the draft
    const draft = (await f.draftRow())!;
    const copy = (await f.rowsOn(draft._id)).walls.find((w) => w.copyOf === door)!;
    // The editor holds the copy's id: opening it opens the published run too.
    await gm.mutation(api.combatVision.toggleDoor, { campaignId, objectId: copy._id, open: true });
    expect((await t.run((c) => c.db.get("combatMapWalls", door)))?.open).toBe(true);
    expect((await t.run((c) => c.db.get("combatMapWalls", copy._id)))?.open).toBe(true);
    const playerDoor = async () => (await f.player.query(api.combatMapWalls.list, { campaignId }))!.walls.find((w) => w._id === door);
    expect((await playerDoor())?.open).toBe(true);
    // The player (Ash at (5, 10), in Melee of the door) closes it: the editor's copy closes too.
    await f.player.mutation(api.combatVision.toggleDoor, { campaignId, objectId: door, open: false });
    expect((await t.run((c) => c.db.get("combatMapWalls", copy._id)))?.open).toBeUndefined();
    await gm.mutation(api.combatVision.toggleDoor, { campaignId, objectId: copy._id, open: true });
    await f.publish();
    expect((await playerDoor())?.open).toBe(true);
  });

  it("a door object switched on its draft copy switches the published door too", async () => {
    const f = await withMap();
    const { gm, campaignId, t, seeded } = f;
    await gm.mutation(api.combatMapEdit.moveObject, { campaignId, objectId: seeded.crate, x: 21, y: 3 });
    const draft = (await f.draftRow())!;
    const copy = (await f.rowsOn(draft._id)).objects.find((o) => o.copyOf === seeded.door)!;
    await gm.mutation(api.combatVision.toggleDoor, { campaignId, objectId: copy._id, open: true });
    expect((await t.run((c) => c.db.get("combatMapObjects", seeded.door)))?.open).toBe(true);
    await f.publish();
    expect((await f.player.query(api.combatMaps.live, { campaignId }))!.objects.find((o) => o._id === seeded.door)?.open).toBe(true);
  });

  it("insertOpening cuts a run in one intent: the part before keeps the id, the opening and the rest are new", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    const run = await t.run((c) => c.db.insert("combatMapWalls", { mapId, kind: "wall", points: [[0, 5], [6, 5], [6, 10]], style: "wood" }));
    const out = await gm.mutation(api.combatMapWalls.insertOpening, { campaignId, wallId: run, index: 0, from: { x: 2, y: 5 }, to: { x: 3, y: 5 }, kind: "door" });
    expect(out.wallId).toBe(run);
    expect(out.after).not.toBeNull();
    const walls = (await gm.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!.walls;
    const byId = new Map(walls.map((w) => [w._id as string, w]));
    const draft = (await f.draftRow())!;
    const keptCopy = (await f.rowsOn(draft._id)).walls.find((w) => w.copyOf === run)!;
    expect(byId.get(keptCopy._id)).toMatchObject({ kind: "wall", points: [[0, 5], [2, 5]], style: "wood" });
    expect(byId.get(out.opening)).toMatchObject({ kind: "door", points: [[2, 5], [3, 5]], style: "wood" });
    expect(byId.get(out.after!)).toMatchObject({ kind: "wall", points: [[3, 5], [6, 5], [6, 10]], style: "wood" });
    // An opening at the run's first point: the part after keeps the id, there is no third part.
    const second = await gm.mutation(api.combatMapWalls.insertOpening, { campaignId, wallId: out.opening, index: 0, from: { x: 2, y: 5 }, to: { x: 2.5, y: 5 }, kind: "window" });
    expect(second.after).toBeNull();
    const again = (await gm.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!.walls;
    expect(again.find((w) => w._id === out.opening)).toMatchObject({ kind: "door", points: [[2.5, 5], [3, 5]] });
    expect(again.find((w) => w._id === second.opening)).toMatchObject({ kind: "window", points: [[2, 5], [2.5, 5]] });
    // Refusals: off the segment, no length, the whole run.
    const refuse = (wallId: string, from: { x: number; y: number }, to: { x: number; y: number }) =>
      code(gm.mutation(api.combatMapWalls.insertOpening, { campaignId, wallId, index: 0, from, to, kind: "door" }));
    expect(await refuse(run, { x: 1, y: 6 }, { x: 1.5, y: 6 })).toBe("INVALID");
    expect(await refuse(run, { x: 1, y: 5 }, { x: 1, y: 5 })).toBe("INVALID");
    expect(await refuse(second.opening, { x: 2, y: 5 }, { x: 2.5, y: 5 })).toBe("INVALID");
  });

  it("insertOpening checks COMBAT_WALL_LIMIT before it writes anything", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    const { wallId } = await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[0, 5], [6, 5]] });
    const draft = (await f.draftRow())!;
    await t.run(async (c) => {
      const have = (await c.db.query("combatMapWalls").withIndex("by_map", (q) => q.eq("mapId", draft._id)).collect()).length;
      for (let i = have; i < 399; i++) await c.db.insert("combatMapWalls", { mapId: draft._id, kind: "wall", points: [[0, 0], [1, 0]] });
    });
    // Two new runs would make 401.
    const open = (from: number, to: number) =>
      code(gm.mutation(api.combatMapWalls.insertOpening, { campaignId, wallId, index: 0, from: { x: from, y: 5 }, to: { x: to, y: 5 }, kind: "door" }));
    expect(await open(2, 3)).toBe("COMBAT_WALL_LIMIT");
    expect((await t.run((c) => c.db.get("combatMapWalls", wallId)))?.points).toEqual([[0, 5], [6, 5]]);
    // One new run (an opening at the run's end) makes 400: allowed.
    expect(await open(5, 6)).toBe("ok");
  });

  it("setPoints undoes a split on the copy: the run keeps its id and copyOf, and Publish rewrites the published run in place", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t, seeded } = f;
    const { second } = await gm.mutation(api.combatMapWalls.split, { campaignId, wallId: seeded.secret, index: 0, at: { x: 2, y: 18 } });
    const draft = (await f.draftRow())!;
    const copy = (await f.rowsOn(draft._id)).walls.find((w) => w.copyOf === seeded.secret)!;
    expect(copy.points).toEqual([[1, 18], [2, 18]]);
    await gm.mutation(api.combatMapWalls.remove, { campaignId, wallId: second });
    await gm.mutation(api.combatMapWalls.setPoints, { campaignId, wallId: copy._id, points: [[1, 18], [3, 18]] });
    expect(await t.run((c) => c.db.get("combatMapWalls", copy._id))).toMatchObject({ copyOf: seeded.secret, points: [[1, 18], [3, 18]] });
    expect(await code(gm.mutation(api.combatMapWalls.setPoints, { campaignId, wallId: copy._id, points: [[1, 18]] }))).toBe("INVALID");
    await f.publish();
    expect((await gm.query(api.combatMapWalls.list, { campaignId, mapId }))!.walls).toEqual([{ _id: seeded.secret, kind: "secret", points: [[1, 18], [3, 18]] }]);
  });

  it("restoreObject puts a deleted generated object back with every field; naming its published original keeps the id at Publish", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t, seeded } = f;
    const fields = { kind: "hull" as const, x: 7.37, y: 3.81, r: 2.6, rot: 0.123456, points: [[5, 2], [9, 2], [7, 6]], variant: "dark", sight: "cover" as const };
    const hull = await t.run((c) => c.db.insert("combatMapObjects", { mapId, ...fields }));
    await gm.mutation(api.combatMapEdit.removeObject, { campaignId, objectId: hull });
    await gm.mutation(api.combatMapEdit.removeObject, { campaignId, objectId: seeded.door });
    const { objectId } = await gm.mutation(api.combatMapEdit.restoreObject, { campaignId, mapId, object: fields, original: hull });
    expect(await t.run((c) => c.db.get("combatMapObjects", objectId))).toMatchObject({ ...fields, copyOf: hull });
    // A door comes back open; without `original` it is a new object.
    const { objectId: door } = await gm.mutation(api.combatMapEdit.restoreObject, { campaignId, mapId, object: { kind: "door", x: 2, y: 2, r: 0.5, rot: 0, open: true } });
    const doorRow = await t.run((c) => c.db.get("combatMapObjects", door));
    expect(doorRow?.open).toBe(true);
    expect(doorRow?.copyOf).toBeUndefined();
    // An original another copy already stands for is not taken twice.
    const { objectId: twice } = await gm.mutation(api.combatMapEdit.restoreObject, { campaignId, mapId, object: fields, original: hull });
    expect((await t.run((c) => c.db.get("combatMapObjects", twice)))?.copyOf).toBeUndefined();
    await gm.mutation(api.combatMapEdit.removeObject, { campaignId, objectId: twice });
    // Refusals: a size out of range, a sprite that does not exist.
    expect(await code(gm.mutation(api.combatMapEdit.restoreObject, { campaignId, mapId, object: { ...fields, r: 0 } }))).toBe("INVALID");
    expect(await code(gm.mutation(api.combatMapEdit.restoreObject, { campaignId, mapId, object: { ...fields, sprite: { builtin: "no-such-sprite" } } }))).toBe("SPRITE_UNKNOWN");
    await f.publish();
    const layout = (await f.player.query(api.combatMaps.live, { campaignId }))!;
    expect(layout.objects.find((o) => o._id === hull)).toMatchObject({ x: 7.37, y: 3.81, rot: 0.123456, variant: "dark", points: fields.points });
  });

  it("setObjectLight writes the draft: players keep the published light until Publish", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    const lamp = await t.run((c) => c.db.insert("combatMapObjects", { mapId, kind: "rock", x: 4, y: 4, r: 0.5, rot: 0, sprite: { builtin: "any-rock" } }));
    await gm.mutation(api.combatVision.setObjectLight, { campaignId, objectId: lamp, light: "torch" });
    expect((await t.run((c) => c.db.get("combatMapObjects", lamp)))?.light).toBeUndefined();
    const draft = (await f.draftRow())!;
    expect((await f.rowsOn(draft._id)).objects.find((o) => o.copyOf === lamp)?.light).toBe("torch");
    await f.publish();
    expect((await t.run((c) => c.db.get("combatMapObjects", lamp)))?.light).toBe("torch");
  });
});

describe("combat map drafts: MF3 follow-ups", () => {
  /** An explored mask of a w x h map with the given half-square samples set. */
  const mask = (w: number, h: number, samples: [number, number][]) => {
    const out = new Uint8Array(exploredLength(w, h));
    for (const [sx, sy] of samples) out[sy * w * 2 + sx] = 1;
    return encodeExplored(out);
  };
  const setSamples = (bits: string, w: number, h: number) => {
    const m = decodeExplored(bits, exploredLength(w, h));
    const out: [number, number][] = [];
    m.forEach((v, i) => {
      if (v === 1) out.push([i % (w * 2), Math.floor(i / (w * 2))]);
    });
    return out;
  };

  it("a resize anchored bottom-right moves tokens, fog marks and explored areas with the map at Publish", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    await gm.mutation(api.combatVision.paintFog, { campaignId, mapId, squares: [0, 30 * 12 + 3], mark: "hide" });
    const characterId = await t.run(async (c) => (await c.db.query("characters").first())!._id);
    await t.run((c) => c.db.insert("combatExplored", { mapId, characterId, bits: mask(30, 20, [[0, 0], [11, 21]]), updatedAt: 0 }));
    // 30 x 20 -> 34 x 22, the old map at the bottom right: everything moves 4 right and 2 down.
    await gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 4, top: 2, right: 0, bottom: 0 });
    expect((await f.draftRow())!.draftShift).toEqual({ x: 4, y: 2 });
    // Live play is untouched until Publish.
    expect((await t.run((c) => c.db.get("combatTokens", f.ash)))).toMatchObject({ x: 5, y: 10 });
    await f.publish();
    expect(await t.run((c) => c.db.get("combatTokens", f.ash))).toMatchObject({ x: 9, y: 12 });
    expect(await t.run((c) => c.db.get("combatTokens", f.goblin))).toMatchObject({ x: 19, y: 12 });
    const map = (await gm.query(api.combatMaps.get, { campaignId, mapId }))!;
    expect([map.w, map.h]).toEqual([34, 22]);
    expect(decodeCells(map.cells, map.w, map.h).fog).toEqual({ "4,2": "hide", "7,14": "hide" });
    const row = await t.run(async (c) => (await c.db.query("combatExplored").withIndex("by_map_character", (q) => q.eq("mapId", mapId)).collect())[0]!);
    expect(setSamples(row.bits, 34, 22)).toEqual([
      [8, 4],
      [19, 25],
    ]);
  });

  it("undoing a resize (the opposite resize) takes the shift back off; a crop from the left moves tokens then clamps them", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    await gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 4, top: 2, right: 0, bottom: 0 });
    await gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: -4, top: -2, right: 0, bottom: 0 });
    expect((await f.draftRow())!.draftShift).toBeUndefined();
    // Crop 8 columns on the left: Ash (5, 10) would be at -3, so it stops on the edge; the Goblin moves to 7.
    await gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: -8, top: 0, right: 0, bottom: 0 });
    expect((await f.draftRow())!.draftShift).toEqual({ x: -8, y: 0 });
    await gm.mutation(api.combatVision.paintFog, { campaignId, mapId, squares: [2, 12], mark: "reveal" });
    await f.publish();
    expect(await t.run((c) => c.db.get("combatTokens", f.ash))).toMatchObject({ x: 0, y: 10 });
    expect(await t.run((c) => c.db.get("combatTokens", f.goblin))).toMatchObject({ x: 7, y: 10 });
    const map = (await gm.query(api.combatMaps.get, { campaignId, mapId }))!;
    // The fog mark at column 2 was cropped; the one at 12 is at 4.
    expect(decodeCells(map.cells, map.w, map.h).fog).toEqual({ "4,0": "reveal" });
    // A Discard after this draws nothing: the shift ended with the draft.
    await gm.mutation(api.combatMapAreaEdit.resize, { campaignId, mapId, left: 2, top: 0, right: 0, bottom: 0 });
    await f.discard();
    expect(await f.draftRow()).toBeNull();
    expect(await t.run((c) => c.db.get("combatTokens", f.goblin))).toMatchObject({ x: 7, y: 10 });
  });

  it("shiftExplored moves samples, drops those outside, and drops a row stored for another size", () => {
    expect(setSamples(shiftExplored(mask(12, 10, [[0, 0], [23, 19]]), 12, 10, 12, 10, { x: 1, y: 0 })!, 12, 10)).toEqual([[2, 0]]);
    expect(shiftExplored(mask(12, 10, [[0, 0]]), 12, 10, 12, 10, { x: -1, y: 0 })).toBeNull();
    expect(shiftExplored("AAA", 12, 10, 12, 10, { x: 0, y: 0 })).toBeNull();
  });

  it("a deleted wall run's undo re-adds it as the copy of its published run (remove returns it, add takes it)", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t, seeded } = f;
    // Delete after the draft exists, naming the draft copy (the editor holds the draft's ids then).
    await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [0], paint: "sand" });
    const draft = (await f.draftRow())!;
    const copy = (await f.rowsOn(draft._id)).walls.find((w) => w.copyOf === seeded.secret)!;
    expect(await gm.mutation(api.combatMapWalls.remove, { campaignId, wallId: copy._id })).toEqual({ original: seeded.secret });
    const { wallId } = await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "secret", points: [[1, 18], [3, 18]], original: seeded.secret });
    expect((await t.run((c) => c.db.get("combatMapWalls", wallId)))?.copyOf).toBe(seeded.secret);
    // Not twice, and never a run of another map or a draft run.
    const { wallId: again } = await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[5, 5], [6, 5]], original: seeded.secret });
    expect((await t.run((c) => c.db.get("combatMapWalls", again)))?.copyOf).toBeUndefined();
    const { wallId: other } = await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[5, 6], [6, 6]], original: wallId });
    expect((await t.run((c) => c.db.get("combatMapWalls", other)))?.copyOf).toBeUndefined();
    expect(await gm.mutation(api.combatMapWalls.remove, { campaignId, wallId: other })).toEqual({ original: null });
    await f.publish();
    // Publish rewrites the published run in place: same id.
    expect((await gm.query(api.combatMapWalls.list, { campaignId, mapId }))!.walls.map((w) => w._id)).toContain(seeded.secret);
  });

  it("removeObject returns the published original of a deleted copy, so its restore keeps the id at Publish", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t, seeded } = f;
    await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [0], paint: "sand" });
    const draft = (await f.draftRow())!;
    const copy = (await f.rowsOn(draft._id)).objects.find((o) => o.copyOf === seeded.crate)!;
    expect(await gm.mutation(api.combatMapEdit.removeObject, { campaignId, objectId: copy._id })).toEqual({ original: seeded.crate });
    const { objectId } = await gm.mutation(api.combatMapEdit.restoreObject, { campaignId, mapId, object: { kind: "crate", x: 20, y: 3, r: 0.5, rot: 0 }, original: seeded.crate });
    expect((await t.run((c) => c.db.get("combatMapObjects", objectId)))?.copyOf).toBe(seeded.crate);
    const { objectId: placed } = await gm.mutation(api.combatMapEdit.addObject, { campaignId, mapId, kind: "barrel", x: 8, y: 8 });
    expect(await gm.mutation(api.combatMapEdit.removeObject, { campaignId, objectId: placed })).toEqual({ original: null });
    await f.publish();
    expect((await gm.query(api.combatMaps.get, { campaignId, mapId }))!.objects.map((o) => o._id)).toContain(seeded.crate);
  });

  it("toggleLight (live play) switches the light's draft copy too, so Publish keeps it", async () => {
    const f = await withMap();
    const { gm, campaignId, mapId, t } = f;
    const fire = await t.run((c) => c.db.insert("combatMapObjects", { mapId, kind: "campfire", x: 12, y: 12, r: 1, rot: 0 }));
    await gm.mutation(api.combatMapEdit.paintCells, { campaignId, mapId, squares: [0], paint: "sand" });
    const draft = (await f.draftRow())!;
    const copyOf = async () => (await f.rowsOn(draft._id)).objects.find((o) => o.copyOf === fire)!;
    expect(await gm.mutation(api.combatVision.toggleLight, { campaignId, objectId: fire, lit: false })).toEqual({ lit: false });
    expect((await t.run((c) => c.db.get("combatMapObjects", fire)))?.lit).toBe(false);
    expect((await copyOf()).lit).toBe(false);
    await f.publish();
    expect((await t.run((c) => c.db.get("combatMapObjects", fire)))?.lit).toBe(false);
  });
});
