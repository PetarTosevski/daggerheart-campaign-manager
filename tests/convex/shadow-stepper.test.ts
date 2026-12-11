/**
 * Shadow Stepper moves the token to the picked square (plan ready-batch-1211, tracer RD1; bead dcm-taw5;
 * docs/tasks/TASK-RD1.md).
 *
 * Expected values come from the book and the user's answer:
 * - CB p.42 (Nightwalker, Shadow Stepper): "When you move into an area of darkness or a shadow cast by another creature or
 *   object, you can mark a Stress to disappear from where you are and reappear inside another shadow within Far range.
 *   When you reappear, you are Cloaked."
 * - CB p.42 (Nightwalker, Fleeting Shadow): "You can use your 'Shadow Stepper' feature to move within Very Far range."
 * - CB p.103: Far is 12 squares on the map; Very Far is beyond it (the whole map).
 * - User 2026-11-02 (dcm-taw5): pick a square within Far with the HUD area picker; the server moves the token and applies
 *   Cloaked; check shadow / darkness only if the map knows it, else a note.
 */
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { SHADOW_NOTE } from "../../convex/combatFeatures";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { errorCode, key } from "./helpers";

allowWorldEmails();

const SHADOW_STEPPER = "subclass:nightwalker:shadow-stepper";
const SITUATION = "You're moving into an area of darkness or a shadow cast by another creature or object";

/** A live medium map (30 x 20): Ash (characterA, a Nightwalker rogue of `rank`, Stress 0) at (5, 10); a running encounter. */
async function arena(rank: "specialization" | "mastery") {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const player = w.as("player");
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const now = Date.now();
  const ash = await t.run(async (ctx) => {
    await ctx.db.patch("combatMaps", mapId, { live: true });
    const token = await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
    await ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
    const s = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
    await saveSheet(ctx, w.characterA, { ...s, classId: "rogue", subclassId: "nightwalker", subclassRank: rank, stress: 0, conditions: [] });
    return token;
  });
  const sheet = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", w.characterA))!.sheet));
  const square = () => t.run(async (ctx) => (({ x, y }) => ({ x, y }))((await ctx.db.get("combatTokens", ash))!));
  const step = (point?: { x: number; y: number }) =>
    player.mutation(api.combatFeatures.useFeature, {
      campaignId,
      characterId: w.characterA,
      mapId,
      featureId: SHADOW_STEPPER,
      targetTokenIds: [],
      choices: [{ id: "situations", value: [SITUATION] }],
      ...(point ? { point } : {}),
      idempotencyKey: key(),
    });
  const refusal = async (point: { x: number; y: number }) => {
    try {
      await step(point);
    } catch (e) {
      return errorCode(e);
    }
    return null;
  };
  const other = (x: number, y: number) =>
    t.run((ctx) => ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: w.characterB }, side: "pc", x, y, face: 0 }));
  return { w, gm, sheet, square, step, refusal, other };
}

type Resolved = { status: "resolved"; entryId: Id<"actionLog">; prompts: { kind: string }[]; notes: string[] };

describe("Shadow Stepper teleports to the picked square and Cloaks (dcm-taw5, CB p.42)", () => {
  it("a square within Far: a Stress, the token on it, Cloaked, no move prompt, the shadow note; undo puts all back", async () => {
    const a = await arena("specialization");
    const out = (await a.step({ x: 17, y: 10 })) as Resolved; // 12 squares east: Far
    expect(out.status).toBe("resolved");
    expect(await a.square()).toEqual({ x: 17, y: 10 });
    const after = await a.sheet();
    expect(after.conditions).toContain("cloaked");
    expect(after.stress).toBe(1);
    expect(out.prompts.filter((p) => p.kind === "move")).toEqual([]);
    expect(out.notes).toContain(SHADOW_NOTE);

    await a.gm.mutation(api.actionLog.undo, { entryId: out.entryId, idempotencyKey: key() });
    expect(await a.square()).toEqual({ x: 5, y: 10 });
    const undone = await a.sheet();
    expect(undone.conditions).not.toContain("cloaked");
    expect(undone.stress).toBe(0);
  });

  it("a square beyond Far is refused (COMBAT_TARGET_OUT_OF_RANGE) and nothing is written", async () => {
    const a = await arena("specialization");
    expect(await a.refusal({ x: 18, y: 10 })).toBe("COMBAT_TARGET_OUT_OF_RANGE"); // 13 squares: Very Far
    expect(await a.square()).toEqual({ x: 5, y: 10 });
    expect((await a.sheet()).stress).toBe(0);
  });

  it("with Fleeting Shadow (mastery) the reach is Very Far", async () => {
    const a = await arena("mastery");
    const out = (await a.step({ x: 29, y: 19 })) as Resolved;
    expect(out.status).toBe("resolved");
    expect(await a.square()).toEqual({ x: 29, y: 19 });
    expect((await a.sheet()).conditions).toContain("cloaked");
  });

  it("a square with another token or off the map is refused", async () => {
    const a = await arena("specialization");
    await a.other(8, 10);
    expect(await a.refusal({ x: 8, y: 10 })).toBe("MOVE_BLOCKED");
    expect(await a.refusal({ x: 30, y: 10 })).toBe("COMBAT_TARGET_INVALID");
    expect(await a.square()).toEqual({ x: 5, y: 10 });
  });

  it("without a square the move stays a prompt for the table (today's panel)", async () => {
    const a = await arena("specialization");
    const out = (await a.step()) as Resolved;
    expect(out.status).toBe("resolved");
    expect(out.prompts.some((p) => p.kind === "move")).toBe(true);
    expect(await a.square()).toEqual({ x: 5, y: 10 });
    expect((await a.sheet()).conditions).toContain("cloaked");
  });
});
