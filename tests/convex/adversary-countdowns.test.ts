/**
 * RD2 (dcm-bxp.78; user answers 2026-10-30): Start on an adversary stat-block countdown (`adversaryActions.startCountdown`)
 * builds a Private dashboard countdown from the feature's label (Loop / Decreasing / dice), armed only when it ticks on
 * action rolls, per-PC ones named "<Adversary>: <Feature> - <PC>", linked to its starting instance; when that instance is
 * defeated or removed the GM is asked "End this countdown?" (`instanceCountdownAsks`), Keep or End
 * (`answerInstanceCountdown`). Role rows: tests/convex/authz/adversary-actions.entries.ts.
 */
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet } from "../../convex/lib/characterSheet";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { errorCode, key } from "./helpers";

async function code(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return errorCode(e);
  }
}

async function arena() {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const now = Date.now();
  const encounterId = await t.run((ctx) => ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now }));
  let order = 0;
  const adversary = (label: string, adversaryId: string, defeated = false) =>
    t.run((ctx) =>
      ctx.db.insert("encounterAdversaries", {
        campaignId,
        encounterId,
        source: { kind: "srd", adversaryId },
        label,
        order: ++order,
        summoned: false,
        stats: { difficulty: 14, major: 9, severe: 17, hpMax: 7, stressMax: 2 },
        hp: 0,
        stress: 0,
        defeated,
        conditions: [],
        tags: [],
        spotlights: 0,
        spotlightTurn: 0,
        updatedAt: now,
      }),
    );
  const start = (instanceId: Id<"encounterAdversaries">, feature: string, extra: { label?: string; characterId?: Id<"characters"> } = {}) =>
    gm.mutation(api.adversaryActions.startCountdown, { campaignId, idempotencyKey: key(), instanceId, feature, ...extra });
  const countdown = (id: Id<"countdowns">) => t.run(async (ctx) => (await ctx.db.get("countdowns", id))!);
  const asks = () => gm.query(api.adversaryActions.instanceCountdownAsks, { campaignId });
  const answer = (countdownId: Id<"countdowns">, end: boolean) => gm.mutation(api.adversaryActions.answerInstanceCountdown, { campaignId, idempotencyKey: key(), countdownId, end });
  const pcName = await t.run(async (ctx) => readSheet((await ctx.db.get("characters", w.characterA))!.sheet).name);
  return { w, t, campaignId, gm, adversary, start, countdown, asks, answer, pcName };
}

describe("adversaryActions.startCountdown (RD2)", () => {
  allowWorldEmails();

  it("Countdown (Loop 1d6): a looping countdown rolled on 1d6, Private, linked to its instance", async () => {
    const a = await arena();
    const fly = await a.adversary("Flickerfly", "juvenile-flickerfly");
    const r = await a.start(fly, "Hallucinatory Breath");
    expect(r.name).toBe("Flickerfly: Hallucinatory Breath");
    expect(r.startingValue).toBeGreaterThanOrEqual(1);
    expect(r.startingValue).toBeLessThanOrEqual(6);
    const row = await a.countdown(r.countdownId);
    expect(row).toMatchObject({ repeat: "loop", startDice: { count: 1, sides: 6 }, initialValue: r.startingValue, status: "active", visibility: { mode: "private" }, sourceInstanceId: fly });
    expect(row.sourceDefeated).toBeUndefined();
  });

  it("Countdown (Decreasing 8): a decreasing countdown at 8", async () => {
    const a = await arena();
    const warlord = await a.adversary("Realm-Breaker", "fallen-warlord-realm-breaker");
    const r = await a.start(warlord, "All-Consuming Rage");
    expect(r.startingValue).toBe(8);
    expect(await a.countdown(r.countdownId)).toMatchObject({ repeat: "decreasing", startingValue: 8, currentValue: 8, sourceInstanceId: warlord });
  });

  it("a per-PC countdown is named for the PC and starts unarmed when it ticks on something else (rolls with Fear)", async () => {
    const a = await arena();
    const empress = await a.adversary("Empress", "entombed-empress");
    const r = await a.start(empress, "Accursed Caress", { characterId: a.w.characterA });
    expect(r.name).toBe(`Empress: Accursed Caress - ${a.pcName}`);
    expect(r.armed).toBe(false);
    // Doom Countdown (1d6+1): the +1 is added to the roll.
    expect(r.startingValue).toBeGreaterThanOrEqual(2);
    expect(r.startingValue).toBeLessThanOrEqual(7);
    expect(await a.countdown(r.countdownId)).toMatchObject({ sourceInstanceId: empress, armed: false });
  });

  it("a feature that names no countdown is INVALID", async () => {
    const a = await arena();
    const fly = await a.adversary("Flickerfly", "juvenile-flickerfly");
    expect(await code(a.start(fly, "Mind Dance"))).toBe("INVALID");
  });
});

describe("End this countdown? (RD2)", () => {
  allowWorldEmails();

  it("defeating the instance asks; End cancels the countdown and the ask goes", async () => {
    const a = await arena();
    const fly = await a.adversary("Flickerfly", "juvenile-flickerfly");
    const { countdownId } = await a.start(fly, "Hallucinatory Breath");
    expect(await a.asks()).toEqual([]);
    await a.t.run((ctx) => ctx.db.patch("encounterAdversaries", fly, { defeated: true }));
    expect(await a.asks()).toEqual([{ countdownId, name: "Flickerfly: Hallucinatory Breath", reason: "defeated" }]);
    await a.answer(countdownId, true);
    const row = await a.countdown(countdownId);
    expect(row.status).toBe("cancelled");
    expect(row.sourceInstanceId).toBeUndefined();
    expect(await a.asks()).toEqual([]);
  });

  it("removing the instance asks; Keep leaves it running and asks no more", async () => {
    const a = await arena();
    const fly = await a.adversary("Flickerfly", "juvenile-flickerfly");
    const { countdownId } = await a.start(fly, "Hallucinatory Breath");
    await a.gm.mutation(api.encounters.removeInstance, { campaignId: a.campaignId, instanceId: fly });
    expect(await a.asks()).toEqual([{ countdownId, name: "Flickerfly: Hallucinatory Breath", reason: "removed" }]);
    await a.answer(countdownId, false);
    const row = await a.countdown(countdownId);
    expect(row.status).toBe("active");
    expect(row.sourceInstanceId).toBeUndefined();
    expect(await a.asks()).toEqual([]);
  });

  it("a countdown started on an already defeated instance asks only once it is removed", async () => {
    const a = await arena();
    const fly = await a.adversary("Flickerfly", "juvenile-flickerfly", true);
    const { countdownId } = await a.start(fly, "Hallucinatory Breath");
    expect((await a.countdown(countdownId)).sourceDefeated).toBe(true);
    expect(await a.asks()).toEqual([]);
    await a.t.run((ctx) => ctx.db.delete("encounterAdversaries", fly));
    expect((await a.asks()).map((x) => x.reason)).toEqual(["removed"]);
  });

  it("answering a countdown linked to no instance is INVALID; a player is FORBIDDEN", async () => {
    const a = await arena();
    const fly = await a.adversary("Flickerfly", "juvenile-flickerfly");
    const { countdownId } = await a.start(fly, "Hallucinatory Breath");
    expect(await code(a.w.as("player").mutation(api.adversaryActions.answerInstanceCountdown, { campaignId: a.campaignId, idempotencyKey: key(), countdownId, end: true }))).toBe("FORBIDDEN");
    await a.answer(countdownId, false);
    expect(await code(a.answer(countdownId, true))).toBe("INVALID");
  });
});
