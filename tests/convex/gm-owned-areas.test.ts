/**
 * RB4 (dcm-r5g7; docs/tasks/TASK-RB4.md): GM-owned combat areas (no PC caster), user answers M2 and M3 of 2026-11-14.
 *
 * - M2: the GM and the co-GMs remove a GM-owned area; a player gets FORBIDDEN. The decision is `combatAreas.remove`'s
 *   `ctx.permission` from `permissionFor` (campaign `owner` = the GM and every co-GM, config G1).
 * - M3: a token entering, passing through or crossing a GM-owned area with `onEnter` / `onCross` steps is no longer
 *   skipped: it gets the area's public feed row (no caster on it) and the move returns the area's note.
 *
 * Fixture entries stand in for SRD data (no SRD feature that a PC places has `onEnter` / `onCross` steps).
 */
import { describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { HAND_FEATURE } from "../../convex/combatAreaEdits";
import { activeAreasOnMap } from "../../convex/lib/combatAreas";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { errorCode, key } from "./helpers";
import { NO_HOMEBREW } from "../../src/lib/homebrew/overlay";

const RUNE = "subclass:fixture:rune-circle";
const WALL = "subclass:fixture:thorn-wall";

vi.mock("../../src/lib/srd/feature-effects/index", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/lib/srd/feature-effects/index")>();
  const fixtures: Record<string, unknown> = {
    "subclass:fixture:rune-circle": {
      featureId: "subclass:fixture:rune-circle",
      uses: [
        {
          id: "main",
          name: "Rune Circle",
          activation: { kind: "action" },
          steps: [{ kind: "area", to: "self", area: { label: "Rune Circle", centre: "point", radius: "melee", side: "all", duration: "scene", onEnter: [{ kind: "manual", to: "triggerSubject", text: "2d12+4 magic damage" }] } }],
        },
      ],
    },
    "subclass:fixture:thorn-wall": {
      featureId: "subclass:fixture:thorn-wall",
      uses: [
        {
          id: "main",
          name: "Thorn Wall",
          activation: { kind: "action" },
          steps: [{ kind: "area", to: "self", area: { label: "Thorn Wall", centre: "point", shape: "wall", radius: "melee", side: "all", duration: "scene", onCross: [{ kind: "manual", to: "triggerSubject", text: "1d6 physical damage" }] } }],
        },
      ],
    },
  };
  return { ...real, featureEffect: (id: string) => (fixtures[id] as ReturnType<typeof real.featureEffect>) ?? real.featureEffect(id) };
});

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

async function arena() {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const bryn = await t.run(async (ctx) => {
    await ctx.db.patch("combatMaps", mapId, { live: true });
    return ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: w.characterB }, side: "pc", x: 2, y: 10, face: 0 });
  });
  /** A GM-owned row (no `characterId`), as `combatAreaEdits.draw` writes one, with a fixture's steps. */
  const gmArea = (featureId: string, label: string, x: number, y: number, wall?: { a: number[]; b: number[] }) =>
    t.run((ctx) =>
      ctx.db.insert("combatAreas", {
        campaignId,
        mapId,
        featureId,
        useId: "main",
        label,
        shape: wall ? "wall" : "circle",
        centre: { kind: "square", x, y },
        ...(wall ? { wall } : {}),
        radius: "melee",
        blocksSight: false,
        expires: "scene",
        status: "active",
        createdAt: Date.now(),
      }),
    );
  const move = (x: number, y: number) => gm.mutation(api.combatTokens.move, { campaignId, tokenId: bryn, x, y });
  const rows = () => t.run((ctx) => ctx.db.query("actionLog").collect());
  const areas = () => t.run((ctx) => activeAreasOnMap(ctx, mapId, NO_HOMEBREW));
  const draw = (at = { x: 3, y: 3 }) => gm.mutation(api.combatAreaEdits.draw, { campaignId, mapId, label: "Toxic Fog", shape: "circle", at, radius: "melee" });
  return { w, t, campaignId, mapId, bryn, gmArea, move, rows, areas, draw };
}

describe("RB4 M2: who removes a GM-owned area", () => {
  allowWorldEmails();

  it("the GM removes it", async () => {
    const a = await arena();
    const areaId = await a.draw();
    expect((await a.areas())[0]).toMatchObject({ _id: areaId, featureId: HAND_FEATURE });
    expect((await a.areas())[0]!.characterId).toBeUndefined();
    expect(await code(a.w.as("gm").mutation(api.combatAreas.remove, { campaignId: a.campaignId, areaId }))).toBe("ok");
    expect(await a.areas()).toEqual([]);
  });

  it("a co-GM removes it", async () => {
    const a = await arena();
    const areaId = await a.draw();
    expect(await code(a.w.as("coGm").mutation(api.combatAreas.remove, { campaignId: a.campaignId, areaId }))).toBe("ok");
    expect(await a.areas()).toEqual([]);
  });

  it("a player, even the one whose character is on the map, gets FORBIDDEN and the area stays", async () => {
    const a = await arena();
    const areaId = await a.draw();
    expect(await code(a.w.as("player").mutation(api.combatAreas.remove, { campaignId: a.campaignId, areaId }))).toBe("FORBIDDEN");
    expect(await code(a.w.as("otherPlayer").mutation(api.combatAreas.remove, { campaignId: a.campaignId, areaId }))).toBe("FORBIDDEN");
    expect((await a.areas()).map((r) => r._id)).toEqual([areaId]);
  });
});

describe("RB4 M3: enter / cross steps of a GM-owned area are not skipped", () => {
  allowWorldEmails();

  it("entering a GM-owned onEnter area gets its feed row with no caster, and the move's note", async () => {
    const a = await arena();
    await a.gmArea(RUNE, "Rune Circle", 8, 10);
    const out = await a.move(7, 10);
    expect(out.areas).toEqual([{ label: "Rune Circle", event: "enter", ended: false }]);
    const row = (await a.rows()).find((r) => r.summary === "Bryn enters Rune Circle");
    expect(row).toMatchObject({ visibility: "public", kind: "combat", actorId: a.w.users.gm });
    expect(row!.characterId).toBeUndefined();
    // The area is the GM's: nobody's sheet changed for it, and it stays live.
    expect((await a.areas()).map((r) => r.label)).toEqual(["Rune Circle"]);
  });

  it("passing through and crossing: the onEnter circle and the onCross wall each get a row", async () => {
    const a = await arena();
    await a.gmArea(WALL, "Thorn Wall", 6, 6, { a: [6, 6], b: [6, 14] });
    const out = await a.move(9, 10);
    expect(out.areas).toEqual([{ label: "Thorn Wall", event: "cross", ended: false }]);
    expect((await a.rows()).filter((r) => r.summary === "Bryn crosses Thorn Wall")).toHaveLength(1);
    await a.gmArea(RUNE, "Rune Circle", 14, 10);
    const through = await a.move(20, 10);
    expect(through.areas).toEqual([{ label: "Rune Circle", event: "through", ended: false }]);
    expect((await a.rows()).filter((r) => r.summary === "Bryn moves through Rune Circle")).toHaveLength(1);
  });

  it("a hand-drawn GM area (no steps) still gets no row; leaving a GM area ends nothing", async () => {
    const a = await arena();
    await a.draw({ x: 10, y: 10 });
    const out = await a.move(10, 10);
    expect(out.areas).toBeUndefined();
    expect((await a.rows()).some((r) => r.summary.includes("Toxic Fog"))).toBe(false);
    await a.move(25, 10);
    expect((await a.areas()).map((r) => r.label)).toEqual(["Toxic Fog"]);
  });
});
