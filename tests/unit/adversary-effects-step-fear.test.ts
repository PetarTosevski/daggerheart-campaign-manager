import { describe, expect, it } from "vitest";

import { run, type AdversaryPlan, type AdversaryRunContext } from "@/lib/domain/adversary-effects/run";
import type { AdversaryCost, AdversaryFeatureEffect, AdversaryStep } from "@/lib/domain/adversary-effects/types";
import type { Combatant } from "@/lib/domain/combat-actions";
import { queueRng } from "@/lib/domain/dice";

// Bead dcm-bxp.134.9 (user 2026-11-14): under F5 `fearFeatures` Manual the runner resolves an `either` cost inside a step
// to the GM's pick and reports that option's Fear as `stepFear`; a per-chooser (`by`) optional's Fear counts only for the
// acting adversary, as Book's `payBy` spends it. Book is unchanged (`stepFear` 0, the picked Fear spent).

const fear = (value: number): AdversaryCost => ({ kind: "fear", amount: { kind: "fixed", value } });
const stress = (value: number): AdversaryCost => ({ kind: "stress", amount: { kind: "fixed", value } });

const self: Combatant = { id: "rat", side: "adversary", difficulty: 10, thresholds: { major: 5, severe: 10 }, hp: 0, hpMax: 3, stress: 0, stressMax: 3, defeated: false, conditions: [] };
const ally: Combatant = { ...self, id: "rat-2" };

const effectOf = (steps: AdversaryStep[], costs?: AdversaryCost[]): AdversaryFeatureEffect => ({
  adversaryId: "giant-rat",
  feature: "Test",
  uses: [{ id: "main", activation: { kind: "action" }, needsSpotlight: false, ...(costs ? { costs } : {}), steps }],
});

function plan(effect: AdversaryFeatureEffect, over: Partial<AdversaryRunContext> = {}): AdversaryPlan {
  const r = run(effect, { adversaryId: "giant-rat", self, attack: { name: "Claws", modifier: "+1", range: "melee", damage: "1d4" }, tier: 1, gmFear: 5, spotlit: true, fearConfirmed: true, targets: [], rng: queueRng([]), ...over } as AdversaryRunContext);
  if (!r.ok) throw new Error(`refused: ${r.reason} ${r.detail}`);
  return r.plan;
}

const manualTexts = (p: AdversaryPlan) => p.steps.flatMap((s) => (s.kind === "prompt" && s.prompt === "manual" ? [s.text] : []));

describe("dcm-bxp.134.9: Fear in step costs under F5 Manual", () => {
  const toll = effectOf([{ kind: "pay", costs: [{ kind: "either", options: [[fear(2)], [stress(1)]] }] }, { kind: "manual", to: "self", text: "Toll paid" }]);

  it("Book: the picked option is paid (Fear 2 or a Stress); stepFear 0", () => {
    const a = plan(toll, { eitherCosts: [0] });
    expect([a.fearSpent, a.gmFearDelta, a.stepFear, a.self.after.stress]).toEqual([2, -2, 0, 0]);
    const b = plan(toll, { eitherCosts: [1] });
    expect([b.fearSpent, b.gmFearDelta, b.stepFear, b.self.after.stress]).toEqual([0, 0, 0, 1]);
  });

  it("Manual: picking the Fear option spends nothing and reports its 2 Fear; the step's follow-on still runs", () => {
    const a = plan(toll, { eitherCosts: [0], fearFeatures: "manual", gmFear: 0 });
    expect([a.fearSpent, a.gmFearDelta, a.stepFear]).toEqual([0, 0, 2]);
    expect(manualTexts(a)).toEqual(["Toll paid"]);
  });

  it("Manual: picking the Stress option marks the Stress and reports no Fear", () => {
    const b = plan(toll, { eitherCosts: [1], fearFeatures: "manual", gmFear: 0 });
    expect([b.fearSpent, b.stepFear, b.self.after.stress]).toEqual([0, 0, 1]);
  });

  it("Manual: the steps' picks follow the upfront costs' (the GM's ask order)", () => {
    const effect = effectOf([{ kind: "pay", costs: [{ kind: "either", options: [[fear(2)], [fear(1)]] }] }], [{ kind: "either", options: [[stress(1)], [fear(3)]] }]);
    const p = plan(effect, { eitherCosts: [0, 1], fearFeatures: "manual" });
    expect([p.stepFear, p.self.after.stress, p.fearSpent]).toEqual([1, 1, 0]);
  });

  it("Manual: an optional with an either cost reports the picked Fear only when taken", () => {
    const effect = effectOf([{ kind: "optional", id: "more", label: "More", costs: [{ kind: "either", options: [[fear(1)], [fear(2)]] }], steps: [{ kind: "manual", to: "self", text: "More taken" }] }]);
    expect(plan(effect, { eitherCosts: [1], optionals: ["more"], fearFeatures: "manual", gmFear: 0 }).stepFear).toBe(2);
    expect(plan(effect, { eitherCosts: [1], fearFeatures: "manual", gmFear: 0 }).stepFear).toBe(0);
  });

  describe("per-chooser optional (`by`), 1 Fear, taken by the Rat and an ally", () => {
    const muster = effectOf([{ kind: "optional", id: "muster", label: "Muster", by: { to: "selfAndAllies" }, defaultOn: true, costs: [fear(1)], steps: [{ kind: "manual", to: "chooser", text: "Muster taken" }] } as AdversaryStep]);

    it("Book: only the acting adversary's Fear is spent", () => {
      const p = plan(muster, { allies: [ally] });
      expect(manualTexts(p)).toEqual(["Muster taken", "Muster taken"]);
      // The GM's pool loses 1 (`fearSpent` also lists the ally's unpaid Fear; the server reads `gmFearDelta`).
      expect([p.gmFearDelta, p.stepFear]).toEqual([-1, 0]);
    });

    it("Manual: nothing spent; the note counts the acting adversary's 1 Fear, not the ally's", () => {
      const p = plan(muster, { allies: [ally], fearFeatures: "manual", gmFear: 0 });
      expect(manualTexts(p)).toEqual(["Muster taken", "Muster taken"]);
      expect([p.gmFearDelta, p.stepFear]).toEqual([0, 1]);
    });

    it("Manual: with only an ally choosing (`allies`), no Fear is noted", () => {
      const allies = effectOf([{ kind: "optional", id: "muster", label: "Muster", by: { to: "allies" }, defaultOn: true, costs: [fear(1)], steps: [{ kind: "manual", to: "chooser", text: "Muster taken" }] } as AdversaryStep]);
      const p = plan(allies, { allies: [ally], fearFeatures: "manual", gmFear: 0 });
      expect(manualTexts(p)).toEqual(["Muster taken"]);
      expect(p.stepFear).toBe(0);
    });
  });
});
