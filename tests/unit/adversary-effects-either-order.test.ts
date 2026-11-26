import { describe, expect, it } from "vitest";

import { askedEitherCosts, run, type AdversaryPlan, type AdversaryRunContext } from "@/lib/domain/adversary-effects/run";
import type { AdversaryCost, AdversaryFeatureEffect, AdversaryStep } from "@/lib/domain/adversary-effects/types";
import type { Combatant } from "@/lib/domain/combat-actions";
import { queueRng } from "@/lib/domain/dice";

// Bead dcm-bxp.134.10 (RB11): the GM's `either` picks (`eitherCosts`) are matched to the cost featureAsk asked them for
// (the upfront costs', then each `pay` / `optional` step's in walk order), not taken in the order the runner meets the
// costs; so a skipped step or several choosers never shift a pick onto another cost. Book and F5 Manual agree.
// `fearSpent` is the Fear the adversary spent (an ally chooser's Fear is not the GM's).

const fear = (value: number): AdversaryCost => ({ kind: "fear", amount: { kind: "fixed", value } });
const stress = (value: number): AdversaryCost => ({ kind: "stress", amount: { kind: "fixed", value } });
const either = (...options: AdversaryCost[][]): AdversaryCost => ({ kind: "either", options });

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

/** The marks an ally chooser made, by track. */
const allyMarks = (p: AdversaryPlan) => p.creatures.find((c) => c.id === ally.id)?.after.stress ?? 0;

describe("dcm-bxp.134.10: either picks go to the cost they were asked for", () => {
  // Asked: [0] the optional's either (Fear 1 / Stress 1), [1] the pay step's either (Fear 2 / Stress 1).
  const skipped = effectOf([
    { kind: "optional", id: "extra", label: "Extra", costs: [either([fear(1)], [stress(1)])], steps: [{ kind: "manual", to: "self", text: "Extra" }] },
    { kind: "pay", costs: [either([fear(2)], [stress(1)])] },
  ]);

  it("lists the asked costs in featureAsk's order (upfront first, then the steps in walk order)", () => {
    const withUpfront = effectOf(skipped.uses[0]!.steps as AdversaryStep[], [either([fear(1)], [fear(3)])]);
    const asked = askedEitherCosts(withUpfront.uses[0]!);
    expect(asked.map((a) => (a.step === null ? "upfront" : a.step.kind))).toEqual(["upfront", "optional", "pay"]);
  });

  it("Book: an optional with an either cost left untaken does not hand its pick to the next cost", () => {
    const p = plan(skipped, { eitherCosts: [0, 1] });
    // The pay step's own pick (1: a Stress), not the optional's (0: 2 Fear).
    expect([p.fearSpent, p.gmFearDelta, p.self.after.stress]).toEqual([0, 0, 1]);
  });

  it("Book: a pay step in a choice option not picked does not hand its pick on either", () => {
    const chosen = effectOf([
      {
        kind: "choose",
        id: "way",
        label: "Way",
        options: [
          { id: "toll", label: "Toll", steps: [{ kind: "pay", costs: [either([fear(1)], [stress(1)])] }] },
          { id: "free", label: "Free", steps: [] },
        ],
      } as AdversaryStep,
      { kind: "pay", costs: [either([fear(2)], [stress(1)])] },
    ]);
    const p = plan(chosen, { eitherCosts: [0, 1], options: { way: ["free"] } });
    expect([p.fearSpent, p.gmFearDelta, p.self.after.stress]).toEqual([0, 0, 1]);
  });

  it("Manual agrees with Book on which option each cost takes", () => {
    const p = plan(skipped, { eitherCosts: [0, 1], fearFeatures: "manual", gmFear: 0 });
    expect([p.fearSpent, p.stepFear, p.self.after.stress]).toEqual([0, 0, 1]);
    const q = plan(skipped, { eitherCosts: [1, 0], fearFeatures: "manual", gmFear: 0 });
    expect([q.fearSpent, q.stepFear, q.self.after.stress]).toEqual([0, 2, 0]);
  });

  it("upfront picks stay the upfront costs'", () => {
    const effect = effectOf([{ kind: "pay", costs: [either([fear(2)], [stress(1)])] }], [either([stress(1)], [fear(3)])]);
    const p = plan(effect, { eitherCosts: [1, 1] });
    expect([p.fearSpent, p.gmFearDelta, p.self.after.stress]).toEqual([3, -3, 1]);
  });

  describe("a per-chooser optional (`by`) with an either cost, taken by the Rat and an ally, then a pay step", () => {
    const muster = effectOf([
      { kind: "optional", id: "muster", label: "Muster", by: { to: "selfAndAllies" }, defaultOn: true, costs: [either([fear(1)], [stress(1)])], steps: [{ kind: "manual", to: "chooser", text: "Muster taken" }] } as AdversaryStep,
      { kind: "pay", costs: [either([fear(2)], [stress(2)])] },
    ]);

    it("Book: every chooser pays the one asked pick; the pay step keeps its own pick", () => {
      const p = plan(muster, { allies: [ally], eitherCosts: [0, 1] });
      // The Rat: 1 Fear (muster) and 2 Stress (pay); the ally pays its 1 Fear itself (not the GM's).
      expect([p.fearSpent, p.gmFearDelta, p.self.after.stress, allyMarks(p)]).toEqual([1, -1, 2, 0]);
      const q = plan(muster, { allies: [ally], eitherCosts: [1, 0] });
      expect([q.fearSpent, q.gmFearDelta, q.self.after.stress, allyMarks(q)]).toEqual([2, -2, 1, 1]);
    });

    it("Manual: the same picks; only the acting adversary's Fear is noted", () => {
      const p = plan(muster, { allies: [ally], eitherCosts: [0, 1], fearFeatures: "manual", gmFear: 0 });
      expect([p.fearSpent, p.gmFearDelta, p.stepFear, p.self.after.stress]).toEqual([0, 0, 1, 2]);
    });
  });

  it("fearSpent leaves out an ally chooser's Fear (it equals the GM's Fear spent)", () => {
    const muster = effectOf([{ kind: "optional", id: "muster", label: "Muster", by: { to: "selfAndAllies" }, defaultOn: true, costs: [fear(1)], steps: [{ kind: "manual", to: "chooser", text: "Muster taken" }] } as AdversaryStep]);
    const p = plan(muster, { allies: [ally] });
    expect([p.fearSpent, p.gmFearDelta]).toEqual([1, -1]);
    const allies = effectOf([{ kind: "optional", id: "muster", label: "Muster", by: { to: "allies" }, defaultOn: true, costs: [fear(1)], steps: [{ kind: "manual", to: "chooser", text: "Muster taken" }] } as AdversaryStep]);
    const q = plan(allies, { allies: [ally] });
    expect([q.fearSpent, q.gmFearDelta]).toEqual([0, 0]);
  });
});
