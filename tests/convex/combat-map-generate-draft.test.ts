import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { draftEnded, draftEpoch } from "../../src/components/combat-map/editor/history";
import { errorCode, imageBlob, key, setupWithCampaign, useAllowlist } from "./helpers";

// Generate on a map with an open draft (plan map-editor, tracer MF2, bead dcm-5rhs.7; user 2026-11-13): the GM chooses
// "Discard the draft" (`target: "published"`) or "Generate into the draft" (`target: "draft"`); without a choice the
// server refuses (COMBAT_MAP_HAS_DRAFT) and never writes the published map under a draft. Plus the Huge size (ME2b).
// fetch is stubbed: no test reaches the Messages API.

type Setup = Awaited<ReturnType<typeof setupWithCampaign>>;
type Client = Setup["gm"];

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

/** Claude's reply: a shrine of 3 areas and 3 objects (no crate, so the GM's crate tells the layouts apart). */
const shrine = {
  title: "Shrine",
  w: 30,
  h: 20,
  base: "stone",
  plankV: false,
  areas: [
    { terrain: "water", shape: "ellipse", x: 15, y: 10, rx: 3, ry: 2 },
    { terrain: "grass", shape: "rect", x: 1, y: 1, w: 5, h: 5 },
    { terrain: "path", shape: "path", points: [[0, 10], [30, 10]], width: 2 },
  ],
  objects: [
    { kind: "statue", x: 15, y: 4, r: 1.2, rot: 0 },
    { kind: "pillar", x: 10, y: 4, r: 0.9, rot: 0 },
    { kind: "pillar", x: 20, y: 4, r: 0.9, rot: 0 },
  ],
};

function reply(text: string): Response {
  return new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text }] }), { status: 200 });
}

/** A Classic medium map with a crate on it (published), and helpers to read the published map and its draft. */
async function withMap() {
  const ctx = await setupWithCampaign();
  const { t, gm, campaignId } = ctx;
  await gm.mutation(api.settings.update, { defaultMapStyle: "classic" });
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const joinCode = await gm.mutation(api.members.rotateJoinCode, { campaignId });
  await ctx.other.mutation(api.members.joinByCode, { code: joinCode });
  const crate = await t.run((c) => c.db.insert("combatMapObjects", { mapId, kind: "crate", x: 5, y: 5, r: 0.5, rot: 0 }));
  const published = async () => (await gm.query(api.combatMaps.get, { campaignId, mapId }))!;
  const shown = async () => (await gm.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!;
  const status = () => gm.query(api.combatMapDraft.status, { campaignId, mapId });
  /** The GM's first edit starts a draft (ME5): a barrel in the draft only. */
  const startDraft = () => gm.mutation(api.combatMapEdit.addObject, { campaignId, mapId, kind: "barrel", x: 8, y: 8 });
  const generate = (args: { target?: "published" | "draft"; size?: "small" | "medium" | "large" | "huge"; c?: Client; mapId?: string } = {}) =>
    (args.c ?? gm).action(api.combatMapGenerate.generate, {
      campaignId,
      mapId: args.mapId ?? mapId,
      prompt: "A ruined shrine by a pool",
      size: args.size ?? "medium",
      ...(args.target === undefined ? {} : { target: args.target }),
    });
  const draftRows = () =>
    t.run(async (c) => {
      const draft = (await c.db.query("combatMaps").collect()).find((m) => m.draftOf === mapId) ?? null;
      if (draft === null) return null;
      return {
        draft,
        objects: await c.db.query("combatMapObjects").withIndex("by_map", (q) => q.eq("mapId", draft._id)).collect(),
        cells: await c.db.query("combatMapCells").withIndex("by_map_layer_tile", (q) => q.eq("mapId", draft._id)).collect(),
      };
    });
  return { ...ctx, mapId, crate, published, shown, status, startDraft, generate, draftRows };
}

describe("combat map generation with a draft (MF2)", () => {
  useAllowlist();
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    fetchMock.mockReset();
    fetchMock.mockImplementation(() => Promise.resolve(reply(JSON.stringify(shrine))));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
    vi.unstubAllGlobals();
  });

  it("refuses to generate on a map with a draft until the GM chooses, before any API call, and changes nothing", async () => {
    const f = await withMap();
    await f.startDraft();
    const before = { published: await f.published(), shown: await f.shown() };
    expect(await code(f.generate())).toBe("COMBAT_MAP_HAS_DRAFT");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await f.published()).toEqual(before.published);
    expect(await f.shown()).toEqual(before.shown);
  });

  it("asks nothing without a draft: no target generates onto the published map as before", async () => {
    const f = await withMap();
    expect(await f.generate()).toMatchObject({ saved: true, drawnBy: "claude" });
    expect((await f.published()).objects.map((o) => o.kind).sort()).toEqual(["pillar", "pillar", "statue"]);
    expect(await f.status()).toBeNull();
  });

  it("Discard the draft: the draft and its rows go, the layout replaces the published map", async () => {
    const f = await withMap();
    await f.startDraft();
    expect(await f.status()).not.toBeNull();
    expect(await f.generate({ target: "published" })).toMatchObject({ saved: true });
    expect(await f.status()).toBeNull();
    expect(await f.draftRows()).toBeNull();
    const map = await f.published();
    expect(map).toMatchObject({ source: "generated", base: "stone", prompt: "A ruined shrine by a pool" });
    expect(map.objects.map((o) => o.kind).sort()).toEqual(["pillar", "pillar", "statue"]);
  });

  it("Generate into the draft: players keep the published map until Publish, then the new layout lands", async () => {
    const f = await withMap();
    await f.startDraft();
    // What players draw: everything but the Scene card's fields, the live setting (ME5) and the change stamp.
    const drawn = async () => {
      const row = await f.other.query(api.combatMaps.live, { campaignId: f.campaignId });
      if (row === null) return null;
      const { source, prompt, setting, settingPicked, updatedAt, ...rest } = row as typeof row & Record<string, unknown>;
      void [source, prompt, setting, settingPicked, updatedAt];
      return rest;
    };
    const live = await drawn();
    expect(live).not.toBeNull();
    const before = await f.published();
    expect(await f.generate({ target: "draft" })).toMatchObject({ saved: true });

    // The published layout is untouched: the crate is still there, no shrine.
    const after = await f.published();
    expect(after.objects).toEqual(before.objects);
    expect(after.areas).toEqual(before.areas);
    expect(after.base).toBe(before.base);
    // The generator's own fields, which Publish leaves alone, are the map's now.
    expect(after).toMatchObject({ source: "generated", prompt: "A ruined shrine by a pool" });
    expect(await drawn()).toEqual(live);

    // The draft holds the shrine: the barrel and the crate's copy are gone, the areas have ids.
    const shown = await f.shown();
    expect(shown).toMatchObject({ draft: true, base: "stone" });
    expect(shown.objects.map((o) => o.kind).sort()).toEqual(["pillar", "pillar", "statue"]);
    expect(shown.areas.map((a) => a.id)).toEqual(["a1", "a2", "a3"]);

    expect(await f.gm.mutation(api.combatMapDraft.publish, { campaignId: f.campaignId, mapId: f.mapId })).toEqual({ published: true });
    const published = await f.published();
    expect(published).toMatchObject({ base: "stone", source: "generated" });
    expect(published.objects.map((o) => o.kind).sort()).toEqual(["pillar", "pillar", "statue"]);
    expect(await f.t.run((c) => c.db.get("combatMapObjects", f.crate))).toBeNull();
  });

  it("MF3: Generate into the draft stamps generatedAt (the editor's history ends) and clears the resize shift", async () => {
    const f = await withMap();
    await f.startDraft();
    await f.gm.mutation(api.combatMapAreaEdit.resize, { campaignId: f.campaignId, mapId: f.mapId, left: 3, top: 2, right: 0, bottom: 0 });
    const before = (await f.status())!;
    expect(before.generatedAt).toBeUndefined();
    expect((await f.draftRows())!.draft.draftShift).toEqual({ x: 3, y: 2 });
    await f.generate({ target: "draft" });
    const after = (await f.status())!;
    expect(after.draftId).toBe(before.draftId);
    expect(after.generatedAt).toEqual(expect.any(Number));
    expect(draftEnded(draftEpoch(before), draftEpoch(after))).toBe(true);
    expect((await f.draftRows())!.draft.draftShift).toBeUndefined();
  });

  it("Generate into the draft on a map without one starts the draft", async () => {
    const f = await withMap();
    expect(await f.generate({ target: "draft" })).toMatchObject({ saved: true });
    expect(await f.status()).not.toBeNull();
    expect((await f.published()).objects.map((o) => o._id)).toEqual([f.crate]);
    const rows = (await f.draftRows())!;
    expect(rows.objects.map((o) => o.kind).sort()).toEqual(["pillar", "pillar", "statue"]);
    expect(rows.objects.every((o) => o.copyOf === undefined)).toBe(true);
    expect(rows.draft).toMatchObject({ live: false, base: "stone" });
  });

  it("refuses generating into a draft over an uploaded image (INVALID); Discard the draft replaces the image", async () => {
    const f = await withMap();
    const storageId = await f.t.run(async (c) => {
      const id = await c.storage.store(imageBlob("image/png", 64));
      await (c.db as unknown as { patch: (id: Id<"_storage">, value: { contentType: string }) => Promise<void> }).patch(id, { contentType: "image/png" });
      return id;
    });
    await f.gm.mutation(api.combatMaps.attachImage, { campaignId: f.campaignId, mapId: f.mapId, storageId, width: 1500, height: 1000 });
    await f.startDraft();
    expect(await code(f.generate({ target: "draft" }))).toBe("INVALID");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await f.generate({ target: "published" })).toMatchObject({ saved: true });
    expect(await f.published()).toMatchObject({ source: "generated", image: null });
    expect(await f.status()).toBeNull();
  });

  it("refuses at save when a draft was started while Claude was drawing and no choice was given", async () => {
    const f = await withMap();
    fetchMock.mockImplementation(async () => {
      await f.startDraft();
      return reply(JSON.stringify(shrine));
    });
    const before = await f.published();
    expect(await code(f.generate())).toBe("COMBAT_MAP_HAS_DRAFT");
    expect(await f.published()).toEqual(before);
  });

  it("lets only the GM choose: a player is refused whatever the target", async () => {
    const f = await withMap();
    await f.startDraft();
    for (const target of ["published", "draft"] as const) {
      expect(await code(f.generate({ target, c: f.other }))).toBe("FORBIDDEN");
    }
    expect(await f.status()).not.toBeNull();
  });
});

describe("combat map generation: Huge (ME2b)", () => {
  useAllowlist();

  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("generates a Huge map of 64 x 48 squares from keywords", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const f = await withMap();
    expect(await f.generate({ size: "huge" })).toMatchObject({ saved: true, drawnBy: "keywords" });
    expect(await f.published()).toMatchObject({ w: 64, h: 48, source: "generated" });
  });
});
