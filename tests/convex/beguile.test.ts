/**
 * Plan ready-batch-1228, tracer RB1 (bead dcm-a2he; docs/tasks/TASK-RB1-BEGUILE.md). Beguiled (Gobstalker, Tentacle Rays,
 * HF p.75): "when a PC rolls with Fear, a Beguiled PC must mark a Stress or attack a target chosen by the Gobstalker."
 * User answers: the player picks in a two-half popup and the attack opens a forced-attack request (2026-11-01); ANY PC's
 * roll with Fear asks every Beguiled PC (2026-12-28).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import type { CharacterSheet, Effect } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { errorCode, key } from "./helpers";

allowWorldEmails();
// Several mutations per test; the default 15 s is short on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });
afterEach(() => vi.restoreAllMocks());

/** The server's dice show `values` in turn while the test runs. */
function serverDice(...values: number[]) {
  let i = 0;
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView | null>(buf: T): T => {
    if (buf instanceof Uint32Array) buf.fill(values[i++ % values.length]! - 1);
    return buf;
  });
}

const BEGUILED: Effect = { id: "card:gobstalker/Tentacle Rays:1", source: "Gobstalker", text: "Beguiled", until: "manual" };
const ROLL = { kind: "action" as const, trait: "agility" as const, modifier: 0, experienceIds: [], advantage: 0, disadvantage: 0, help: 0, attack: false, options: [] };

async function arena(opts: { encounter?: boolean; gobstalker?: boolean } = {}) {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const playerA = w.as("player");
  const playerB = w.as("otherPlayer");
  const now = Date.now();
  const edit = (id: Id<"characters">, patch: Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", id))!.sheet);
      await saveSheet(ctx, id, { ...s, ...patch });
    });
  const sheet = (id: Id<"characters">) => t.run(async (ctx) => readSheet((await ctx.db.get("characters", id))!.sheet));
  for (const id of [w.characterA, w.characterB]) await edit(id, { stress: 0, hope: 2, effects: [] });
  let encounterId: Id<"encounters"> | undefined;
  let instanceId: Id<"encounterAdversaries"> | undefined;
  if (opts.encounter !== false) {
    encounterId = await t.run((ctx) => ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now }));
    if (opts.gobstalker !== false) {
      instanceId = await t.run((ctx) =>
        ctx.db.insert("encounterAdversaries", {
          campaignId,
          encounterId: encounterId!,
          source: { kind: "srd", adversaryId: "gobstalker" },
          label: "Gobstalker",
          order: 0,
          summoned: false,
          stats: { difficulty: 14, major: 10, severe: 18, hpMax: 7, stressMax: 4 },
          hp: 0,
          stress: 0,
          defeated: false,
          conditions: [],
          tags: [],
          spotlights: 0,
          spotlightTurn: 0,
          updatedAt: now,
        }),
      );
    }
  }
  const requests = () => t.run((ctx) => ctx.db.query("combatRequests").collect());
  const roll = (who: "A" | "B", extra: Record<string, unknown> = {}) =>
    (who === "A" ? playerA : playerB).mutation(api.rolls.actionRoll, { characterId: who === "A" ? w.characterA : w.characterB, ...ROLL, ...extra, idempotencyKey: key() });
  const picks = (c: typeof gm) => c.query(api.allyPicksReads.open, { campaignId });
  // The beam's pick id as the data names it (the d8 table's copy is the first Beguiled the lookup finds).
  const answer = (c: typeof gm, requestId: Id<"combatRequests">, chooserId: string, option: string) =>
    c.mutation(api.allyPicks.answer, { campaignId, requestId, stepId: "beguiled-roll", chooserId, options: [option], idempotencyKey: key() });
  return { w, t, gm, playerA, playerB, campaignId, encounterId, instanceId, edit, sheet, requests, roll, picks, answer };
}

describe("RB1 (dcm-a2he): Beguiled asks on any PC's roll with Fear", () => {
  it("another PC's roll with Fear opens the Beguiled PC's pick; Stress marks it in the roll's group; undo takes both back", async () => {
    const a = await arena();
    await a.edit(a.w.characterA, { effects: [BEGUILED] });
    serverDice(2, 9); // Hope 2, Fear 9: with Fear
    const out = await a.roll("B");
    expect(out.roll.outcome).toMatch(/Fear$/);
    const open = (await a.requests()).filter((r) => r.kind === "allyPick" && r.status === "open");
    expect(open).toHaveLength(1);
    expect(open[0]!.payload).toMatchObject({ kind: "allyPick", name: "Beguiled", actorName: "Gobstalker", source: { kind: "bearer", characterId: a.w.characterA } });

    // The Beguiled PC's player sees it as theirs; the roller (another player) can't answer it.
    const mine = await a.picks(a.playerA);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.choosers).toMatchObject([{ chooserId: a.w.characterA, mine: true, options: [{ id: "stress", label: "Mark a Stress" }, { id: "attack", label: "Attack" }] }]);
    await expect(a.answer(a.playerB, open[0]!._id, a.w.characterA, "stress")).rejects.toSatisfy((e) => errorCode(e) === "FORBIDDEN");

    expect((await a.answer(a.playerA, open[0]!._id, a.w.characterA, "stress")).status).toBe("resolved");
    expect((await a.sheet(a.w.characterA)).stress).toBe(1);
    const rows = await a.t.run((ctx) => ctx.db.query("actionLog").collect());
    const rollRow = rows.find((r) => r._id === out.entryId)!;
    expect(rollRow.groupId).toBeDefined();
    expect(rows.find((r) => r.summary.includes("Beguiled: Mark a Stress"))!.groupId).toBe(rollRow.groupId);
    expect((await a.requests()).filter((r) => r.kind === "forcedAttack")).toHaveLength(0);

    // Undoing the roll takes the Stress back with it (a rolled action is the GM's to undo).
    await a.gm.mutation(api.actionLog.undo, { entryId: out.entryId, idempotencyKey: key() });
    expect((await a.sheet(a.w.characterA)).stress).toBe(0);
  });

  it("the Beguiled PC's own roll with Fear asks them too; Attack opens a forced attack from the Gobstalker, target for the GM", async () => {
    const a = await arena();
    await a.edit(a.w.characterA, { effects: [BEGUILED] });
    serverDice(2, 9);
    const out = await a.roll("A");
    const [pick] = (await a.requests()).filter((r) => r.kind === "allyPick" && r.status === "open");
    expect(pick).toBeDefined();
    // The GM may answer for a no-show.
    expect((await a.answer(a.gm, pick!._id, a.w.characterA, "attack")).status).toBe("resolved");
    expect((await a.sheet(a.w.characterA)).stress).toBe(0);
    const forced = (await a.requests()).filter((r) => r.kind === "forcedAttack" && r.status === "open");
    expect(forced).toHaveLength(1);
    expect(forced[0]!.payload).toMatchObject({ kind: "forcedAttack", characterId: a.w.characterA, instanceId: a.instanceId, instanceLabel: "Gobstalker", feature: "Tentacle Rays", targetTokenIds: [] });
    expect((forced[0]!.payload as { groupId: string }).groupId).toBe((pick!.payload as { groupId: string }).groupId);
    // Undoing the roll closes the forced attack.
    await a.gm.mutation(api.actionLog.undo, { entryId: out.entryId, idempotencyKey: key() });
    expect((await a.t.run((ctx) => ctx.db.get("combatRequests", forced[0]!._id)))!.status).toBe("declined");
  });

  it("every Beguiled PC gets a pick of their own", async () => {
    const a = await arena();
    await a.edit(a.w.characterA, { effects: [BEGUILED] });
    await a.edit(a.w.characterB, { effects: [BEGUILED] });
    serverDice(2, 9);
    await a.roll("B");
    const open = (await a.requests()).filter((r) => r.kind === "allyPick" && r.status === "open");
    expect(open.map((r) => (r.payload as { source: { characterId: string } }).source.characterId).sort()).toEqual([a.w.characterA, a.w.characterB].sort());
  });

  it("a roll with Hope, a reaction roll and a roll outside an encounter open nothing", async () => {
    const a = await arena();
    await a.edit(a.w.characterA, { effects: [BEGUILED] });
    serverDice(9, 2); // with Hope
    await a.roll("B");
    serverDice(2, 9);
    await a.roll("B", { kind: "reaction" });
    expect((await a.requests()).filter((r) => r.kind === "allyPick")).toHaveLength(0);

    const b = await arena({ encounter: false });
    await b.edit(b.w.characterA, { effects: [BEGUILED] });
    serverDice(2, 9);
    await b.roll("B");
    expect((await b.requests()).filter((r) => r.kind === "allyPick")).toHaveLength(0);
  });

  it("undoing the roll declines an unanswered pick; a pick whose condition ended applies nothing", async () => {
    const a = await arena();
    await a.edit(a.w.characterA, { effects: [BEGUILED] });
    serverDice(2, 9);
    const out = await a.roll("B");
    const [pick] = (await a.requests()).filter((r) => r.kind === "allyPick");
    await a.gm.mutation(api.actionLog.undo, { entryId: out.entryId, idempotencyKey: key() });
    expect((await a.t.run((ctx) => ctx.db.get("combatRequests", pick!._id)))!.status).toBe("declined");

    serverDice(2, 9);
    await a.roll("B");
    const [second] = (await a.requests()).filter((r) => r.kind === "allyPick" && r.status === "open");
    await a.edit(a.w.characterA, { effects: [] });
    expect((await a.answer(a.playerA, second!._id, a.w.characterA, "stress")).status).toBe("declined");
    expect((await a.sheet(a.w.characterA)).stress).toBe(0);
  });

  it("with the Gobstalker gone, Attack opens no request and tells the GM", async () => {
    const a = await arena({ gobstalker: false });
    await a.edit(a.w.characterA, { effects: [BEGUILED] });
    serverDice(2, 9);
    await a.roll("B");
    const [pick] = (await a.requests()).filter((r) => r.kind === "allyPick" && r.status === "open");
    expect((await a.answer(a.playerA, pick!._id, a.w.characterA, "attack")).status).toBe("resolved");
    expect((await a.requests()).filter((r) => r.kind === "forcedAttack")).toHaveLength(0);
    const rows = await a.t.run((ctx) => ctx.db.query("actionLog").collect());
    expect(rows.some((r) => r.visibility === "gm" && r.summary.includes("must attack a target you choose"))).toBe(true);
  });
});
