import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { CombatArea } from "../../convex/lib/validators/combatMaps";
import { errorCode, key, setupWithCampaign } from "./helpers";

// RB19 (bead dcm-6p93, answer E6 "Classic maps allow textured areas"): an area texture is accepted on a Classic map
// (the Classic painter draws it), checked like on a Sprites map; an uploaded-image map still refuses one (INVALID).

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

const AREAS: CombatArea[] = [
  { id: "a1", terrain: "water", shape: "rect", x: 2, y: 2, w: 3, h: 3 },
  { id: "a2", terrain: "dirt", shape: "ellipse", x: 10, y: 10, rx: 3, ry: 2 },
];

/** A generated Classic map (style unset = Classic for this test) with two areas. */
async function classicMap(patch: Record<string, unknown> = {}) {
  const ctx = await setupWithCampaign();
  const { t, gm, campaignId } = ctx;
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  await t.run(async (c) => {
    await c.db.patch("combatMaps", mapId, { source: "generated", areas: AREAS, style: "classic", ...patch });
  });
  const draft = async () => (await gm.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!;
  return { ...ctx, mapId, draft };
}

describe("area textures on Classic maps (RB19)", () => {
  it("setTexture accepts a built-in texture on a Classic map and null removes it", async () => {
    const { gm, campaignId, mapId, draft } = await classicMap();
    expect((await draft()).style ?? "classic").toBe("classic");
    expect(await code(gm.mutation(api.combatMapAreaEdit.setTexture, { campaignId, mapId, areaId: "a2", texture: { builtin: "forest/moss" } }))).toBe("ok");
    expect((await draft()).areas.find((a) => a.id === "a2")).toEqual({ ...AREAS[1], texture: { builtin: "forest/moss" } });
    expect(await code(gm.mutation(api.combatMapAreaEdit.setTexture, { campaignId, mapId, areaId: "a2", texture: null }))).toBe("ok");
    expect((await draft()).areas.find((a) => a.id === "a2")).toEqual(AREAS[1]);
  });

  it("checks the texture as on a Sprites map", async () => {
    const { gm, campaignId, mapId } = await classicMap();
    expect(await code(gm.mutation(api.combatMapAreaEdit.setTexture, { campaignId, mapId, areaId: "a2", texture: { builtin: "forest/no-such-texture" } }))).toBe("SPRITE_UNKNOWN");
    expect(await code(gm.mutation(api.combatMapAreaEdit.setTexture, { campaignId, mapId, areaId: "a2", texture: { uploaded: "not-a-sprite" as never } }))).not.toBe("ok");
  });

  it("insert keeps a textured area on a Classic map", async () => {
    const { gm, campaignId, mapId, draft } = await classicMap();
    const area: CombatArea = { id: "", terrain: "dirt", shape: "rect", x: 20, y: 4, w: 2, h: 2, texture: { builtin: "forest/moss" } };
    const { areaId } = await gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area, index: 2 });
    expect((await draft()).areas.find((a) => a.id === areaId)).toMatchObject({ terrain: "dirt", texture: { builtin: "forest/moss" } });
  });

  it("an uploaded-image map still refuses a texture (INVALID)", async () => {
    const { gm, campaignId, mapId } = await classicMap({ source: "image" });
    expect(await code(gm.mutation(api.combatMapAreaEdit.setTexture, { campaignId, mapId, areaId: "a2", texture: { builtin: "forest/moss" } }))).toBe("INVALID");
    const area: CombatArea = { id: "", terrain: "dirt", shape: "rect", x: 1, y: 1, w: 2, h: 2, texture: { builtin: "forest/moss" } };
    expect(await code(gm.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area, index: 0 }))).toBe("INVALID");
  });
});
