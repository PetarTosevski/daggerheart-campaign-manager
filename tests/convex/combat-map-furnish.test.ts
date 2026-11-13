import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { insidePolygon, type Pt } from "../../src/lib/combat-map/furnish";
import { buildPalette } from "../../src/lib/sprite-packs/sprite-layout";
import { errorCode, key, OTHER_EMAIL, setupWithCampaign, useAllowlist } from "./helpers";

// Map editor ME11: AI room furnishing (`combatMapFurnish.furnish`, userAction, GM via an internal access check, rate
// limit combatMapGenerate shared with the generator) and the campaign setting (`settings` / `setScope`). fetch is
// stubbed: no test reaches the Messages API.

type Setup = Awaited<ReturnType<typeof setupWithCampaign>>;
type Client = Setup["gm"];

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

/** A 10 x 7 room from (2, 2) to (12, 9), with a wall run poking into it at x = 7. */
const ROOM: Pt[] = [
  [2, 2],
  [12, 2],
  [12, 9],
  [2, 9],
];

/** Claude's reply: two objects that fit, one outside, one on the wall, one unknown kind, a floor and an inner wall. */
const claudeReply = {
  objects: [
    { kind: "table", x: 4, y: 4.5, r: 1, rot: 0.3 },
    { kind: "chest", x: 20, y: 5, r: 0.8 },
    { kind: "barrel", x: 7.1, y: 3.5, r: 0.8 },
    { kind: "dragon", x: 5, y: 7 },
    { kind: "crate", x: 10, y: 7, r: 0.8 },
  ],
  floor: "wood",
  walls: [
    { kind: "wall", points: [[3, 6.5], [6, 6.5]] },
    { kind: "door", points: [[20, 3], [21, 3]] },
  ],
};

/** A Messages API reply whose text is `text`. */
function reply(text: string, stopReason = "end_turn"): Response {
  return new Response(JSON.stringify({ stop_reason: stopReason, content: [{ type: "text", text }] }), { status: 200 });
}

async function withMap(style: "classic" | "sprites" = "classic") {
  const ctx = await setupWithCampaign();
  const { campaignId, gm } = ctx;
  await gm.mutation(api.settings.update, { defaultMapStyle: "classic" });
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  if (style === "sprites") {
    await gm.mutation(api.combatMapStyle.setStyle, { campaignId, mapId, style });
    await gm.mutation(api.combatMapStyle.setSetting, { campaignId, mapId, setting: { builtin: "tavern" } });
  }
  await gm.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[7, 2], [7, 5]] });
  const draft = async () => (await gm.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!;
  const published = async () => (await gm.query(api.combatMaps.get, { campaignId, mapId }))!;
  const walls = async () => (await gm.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!.walls;
  const furnish = (c: Client = gm, args: { theme?: string; room?: number[][] } = {}) =>
    c.action(api.combatMapFurnish.furnish, { campaignId, mapId, room: args.room ?? ROOM, theme: args.theme ?? "tavern" });
  const setScope = (scope: "objects" | "floor" | "room", c: Client = gm) => c.mutation(api.combatMapFurnish.setScope, { campaignId, scope });
  const player = async () => {
    await gm.mutation(api.members.invite, { campaignId, email: OTHER_EMAIL });
    return ctx.other;
  };
  return { ...ctx, mapId, draft, published, walls, furnish, setScope, player };
}

describe("AI room furnishing", () => {
  useAllowlist();
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    fetchMock.mockReset();
    fetchMock.mockImplementation(() => Promise.resolve(reply(JSON.stringify(claudeReply))));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
    vi.unstubAllGlobals();
  });

  it("lets only the GM furnish and change the setting", async () => {
    const f = await withMap();
    const settings = (c: Client) => c.query(api.combatMapFurnish.settings, { campaignId: f.campaignId });
    const anon = f.t as unknown as Client;
    expect(await code(f.furnish(anon))).toBe("UNAUTHENTICATED");
    expect(await code(f.furnish(f.other))).toBe("NOT_FOUND");
    expect(await code(f.setScope("room", f.other))).toBe("NOT_FOUND");
    const player = await f.player();
    expect(await code(f.furnish(player))).toBe("FORBIDDEN");
    expect(await code(f.setScope("room", player))).toBe("FORBIDDEN");
    expect(await code(settings(player))).toBe("FORBIDDEN");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await settings(f.gm)).toEqual({ scope: "objects" });
    await f.setScope("room");
    expect(await settings(f.gm)).toEqual({ scope: "room" });
    await f.setScope("objects");
    const stored = await f.t.run((ctx) => ctx.db.get("campaigns", f.campaignId));
    expect(stored?.combatFurnish).toBeUndefined();
  });

  it("objects only (the default): stores the objects that fit, drops the rest, ignores the reply's floor and walls", async () => {
    const f = await withMap();
    const before = await f.walls();
    const result = await f.furnish();
    expect(result).toMatchObject({ furnishedBy: "claude", claude: "ok", scope: "objects", floor: null, walls: [], dropped: 2 });
    expect(result.objects.map((o) => o.object.kind)).toEqual(["table", "crate"]);
    expect(result.objects[0]!.object).toEqual({ kind: "table", x: 4, y: 4.5, r: 1, rot: 0.3 });

    const draft = await f.draft();
    expect(draft.objects.map((o) => o.kind).sort()).toEqual(["crate", "table"]);
    expect(draft.objects.map((o) => o._id).sort()).toEqual(result.objects.map((o) => o.objectId).sort());
    expect(draft.cells.filter((c) => c.layer === "terrain")).toEqual([]);
    expect(await f.walls()).toHaveLength(before.length);
    // Players keep the published map: nothing reached it.
    expect((await f.published()).objects).toEqual([]);

    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as { messages: { content: string }[] };
    const prompt = body.messages[0]!.content;
    expect(prompt).toContain("THEME: tavern");
    expect(prompt).toContain("wall [7,2]-[7,5]");
    expect(prompt).not.toContain('"floor"');
  });

  it("whole room: paints the floor, adds inner walls inside the room only, and keeps objects off them", async () => {
    const f = await withMap();
    await f.setScope("room");
    const before = await f.walls();
    const result = await f.furnish();
    expect(result.scope).toBe("room");
    expect(result.floor?.terrain).toBe("wood");
    expect(result.floor?.squares).toHaveLength(70);
    expect(result.walls).toEqual([expect.objectContaining({ kind: "wall", points: [[3, 6.5], [6, 6.5]] })]);
    expect(result.dropped).toBe(3);
    const draft = await f.draft();
    expect(draft.cells.some((c) => c.layer === "terrain")).toBe(true);
    expect(await f.walls()).toHaveLength(before.length + 1);
  });

  it("floor only: paints the floor but ignores the reply's walls", async () => {
    const f = await withMap();
    await f.setScope("floor");
    const result = await f.furnish();
    expect(result.floor?.terrain).toBe("wood");
    expect(result.walls).toEqual([]);
  });

  it("each new object can be removed again by its id (the editor's undo)", async () => {
    const f = await withMap();
    const result = await f.furnish();
    for (const { objectId } of result.objects) await f.gm.mutation(api.combatMapEdit.removeObject, { campaignId: f.campaignId, objectId });
    expect((await f.draft()).objects).toEqual([]);
  });

  it("without an API key, the keyword furnisher places themed objects inside the room and says why", async () => {
    const f = await withMap();
    delete process.env.ANTHROPIC_API_KEY;
    const result = await f.furnish();
    expect(result).toMatchObject({ furnishedBy: "keywords", claude: "unavailable", floor: null, walls: [] });
    expect(result.reason).toBeUndefined();
    expect(result.objects.length).toBeGreaterThan(3);
    expect(result.objects.some((o) => o.object.kind === "table")).toBe(true);
    for (const { object } of result.objects) expect(insidePolygon(ROOM, object.x, object.y)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("when the call fails or nothing in the reply fits, the keyword furnisher takes over with the reason", async () => {
    const f = await withMap();
    fetchMock.mockImplementationOnce(() => Promise.resolve(new Response("{}", { status: 529 })));
    expect(await f.furnish()).toMatchObject({ furnishedBy: "keywords", claude: "failed", reason: "HTTP 529" });
    fetchMock.mockImplementationOnce(() => Promise.resolve(reply(JSON.stringify({ objects: [{ kind: "table", x: 25, y: 15 }] }))));
    expect(await f.furnish()).toMatchObject({ furnishedBy: "keywords", claude: "failed", reason: "nothing fits the room" });
    fetchMock.mockImplementationOnce(() => Promise.resolve(reply("I'd rather not.")));
    expect(await f.furnish()).toMatchObject({ furnishedBy: "keywords", claude: "failed", reason: "no JSON" });
  });

  it("refuses an empty theme or a room smaller than a square", async () => {
    const f = await withMap();
    expect(await code(f.furnish(f.gm, { theme: "   " }))).toBe("INVALID");
    expect(await code(f.furnish(f.gm, { room: [[1, 1], [1.5, 1], [1.5, 1.5]] }))).toBe("INVALID");
    expect(await code(f.furnish(f.gm, { room: [[1, 1], [4, 1]] }))).toBe("INVALID");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("on a Sprites map places the setting's sprites and drops unknown ones", async () => {
    const f = await withMap("sprites");
    const entry = buildPalette("tavern").entries.find((e) => e.category === "object" && e.own && e.w <= 2 && e.h <= 2)!;
    fetchMock.mockImplementation(() =>
      Promise.resolve(reply(JSON.stringify({ objects: [{ sprite: entry.token, x: 4, y: 6 }, { sprite: "tavern/no-such-sprite", x: 10, y: 7 }] }))),
    );
    const result = await f.furnish();
    expect(result.furnishedBy).toBe("claude");
    expect(result.objects).toHaveLength(1);
    expect(result.objects[0]!.object.sprite).toEqual(entry.ref);
    const prompt = (JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as { messages: { content: string }[] }).messages[0]!.content;
    expect(prompt).toContain(entry.token);
  });

  it("shares the generator's limit of 10 per user per hour", async () => {
    const f = await withMap();
    delete process.env.ANTHROPIC_API_KEY;
    for (let i = 0; i < 9; i++) {
      await f.gm.action(api.combatMapGenerate.generate, { campaignId: f.campaignId, mapId: f.mapId as Id<"combatMaps">, prompt: "A tavern", size: "small", target: "draft" });
    }
    expect(await code(f.furnish())).toBe("ok");
    expect(await code(f.furnish())).toBe("RATE_LIMITED");
  });
});
