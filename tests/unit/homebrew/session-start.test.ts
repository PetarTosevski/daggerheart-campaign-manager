// Plan homebrew HB22: which session-start uses run by themselves and which wait for the player (`startPlan`), with whom,
// and what the feature editor says about them (`startUseLines`). Book entries: Luckbringer (CB p.64) and Unleash Chaos
// ("At the beginning of a session, place a number of tokens equal to your Spellcast trait on this card").
import { describe, expect, it } from "vitest";

import type { CardUse, Step, TargetSpec } from "../../../src/lib/domain/card-effects/types";
import { sessionStartUses, startPlan, startUseLines } from "../../../src/lib/domain/session-features/start-uses";
import { cardEffect } from "../../../src/lib/srd/card-effects/index";
import { featureEffect } from "../../../src/lib/srd/feature-effects";

const one = { kind: "fixed", value: 1 } as const;
const clear = (to: "self" | "targets" | "picked" | "allies" | "selfAndAllies", pick?: TargetSpec): Step => ({ kind: "clear", to, track: "stress", amount: one, ...(pick ? { pick } : {}) });
const ally = (count: TargetSpec["count"], over: Partial<TargetSpec> = {}): TargetSpec => ({ side: "ally", range: "close", count, ...over });
const makeUse = (over: Partial<CardUse> = {}): CardUse => ({
  id: "main",
  name: "Dawn",
  activation: { kind: "auto", trigger: { kind: "timing", at: "sessionStart" } },
  steps: [clear("self")],
  ...over,
});
const plan = (over: Partial<CardUse>, allies: string[] = ["b", "c"]) => startPlan(makeUse(over), "a", allies);
const reason = (over: Partial<CardUse>, allies?: string[]) => {
  const p = plan(over, allies);
  return p.ok ? "runs" : p.reason;
};

describe("session-start uses", () => {
  it("finds the uses by their trigger, in the book's entries too", () => {
    expect(sessionStartUses(cardEffect("unleash-chaos")!).map((u) => u.id)).toEqual(["session-start"]);
    expect(sessionStartUses(featureEffect("ancestry:halfling:luckbringer")!).map((u) => u.id)).toEqual(["main"]);
    expect(sessionStartUses({ uses: [makeUse(), makeUse({ activation: { kind: "action" } }), makeUse({ activation: { kind: "auto", trigger: { kind: "timing", at: "sessionEnd" } } })] })).toHaveLength(1);
    // Homebrew is data: a malformed use is no session-start use, not a crash.
    expect(sessionStartUses({ uses: [null, {}] as never })).toEqual([]);
  });

  it("runs what leaves nothing to decide, with the picks made", () => {
    expect(plan({})).toEqual({ ok: true, targets: [], picked: [], allies: [], options: {} });
    expect(plan({ steps: [clear("selfAndAllies")] })).toMatchObject({ allies: ["b", "c"] });
    expect(plan({ targets: ally({ kind: "all" }), steps: [clear("targets")] })).toMatchObject({ targets: ["b", "c"] });
    expect(plan({ targets: ally({ kind: "all" }, { side: "selfOrAlly" }), steps: [clear("targets")] })).toMatchObject({ targets: ["a", "b", "c"] });
    // One possible answer: one ally, one option, one number.
    expect(plan({ targets: ally({ kind: "one" }), steps: [clear("targets")] }, ["b"])).toMatchObject({ targets: ["b"] });
    expect(plan({ steps: [clear("picked", ally({ kind: "one" }))] }, ["b"])).toMatchObject({ picked: ["b"] });
    expect(plan({ steps: [{ kind: "choose", id: "gift", label: "Gift", options: [{ id: "calm", label: "Calm", steps: [clear("self")] }] }] })).toMatchObject({ options: { gift: ["calm"] } });
    expect(reason({ choices: [{ id: "n", label: "N", min: 1, max: one }] })).toBe("runs");
    expect(startPlan(sessionStartUses(cardEffect("unleash-chaos")!)[0]!, "a", ["b"]).ok).toBe(true);
  });

  it("waits for a real decision, a roll, damage, or a part for the table", () => {
    expect(reason({ activation: { kind: "reaction", trigger: { kind: "timing", at: "sessionStart" } } })).toBe("reaction");
    expect(reason({ costs: [{ kind: "hope", amount: one }] })).toBe("cost");
    expect(reason({ steps: [{ kind: "pay", costs: [{ kind: "stress", amount: one }] }] })).toBe("cost");
    expect(reason({ choices: [{ id: "n", label: "N", min: 1 }] })).toBe("choice");
    expect(reason({ steps: [{ kind: "optional", id: "o", label: "O", steps: [clear("self")] }] })).toBe("choice");
    expect(reason({ steps: [{ kind: "choose", id: "c", label: "C", options: [{ id: "x", label: "X", steps: [] }, { id: "y", label: "Y", steps: [] }] }] })).toBe("choice");
    expect(reason({ steps: [{ kind: "clear", to: "selfAndAllies", track: "hp", amount: one, distribution: "split" }] })).toBe("choice");
    expect(reason({ targets: ally({ kind: "one" }), steps: [clear("targets")] })).toBe("target");
    expect(reason({ targets: ally({ kind: "upTo", n: one }), steps: [clear("targets")] })).toBe("target");
    expect(reason({ steps: [clear("picked", ally({ kind: "one" }))] })).toBe("target");
    expect(reason({ roll: { kind: "spellcast", difficulty: { kind: "gm" } } })).toBe("roll");
    expect(reason({ steps: [{ kind: "damage", to: "self", type: "magic", roll: { kind: "dice", dice: { count: one, sides: 6 } } }] })).toBe("damage");
    expect(reason({ requires: [{ kind: "situation", text: "In a natural environment" }] })).toBe("situation");
    expect(reason({ targets: { side: "enemy", range: "far", count: { kind: "all" } } })).toBe("table");
    expect(reason({ steps: [{ kind: "move", to: "self", mode: "move" }] })).toBe("table");
    expect(reason({ steps: [clear("triggerSource" as never)] })).toBe("table");
    // Deeper: a choice inside a dice check still waits.
    const check: Step = { kind: "check", dice: { count: one, sides: 6 }, test: { kind: "even" }, then: [{ kind: "pay", costs: [{ kind: "hope", amount: one }] }], otherwise: [] };
    expect(reason({ steps: [check] })).toBe("cost");
  });

  it("tells the GM in the editor which way each use goes", () => {
    const lines = startUseLines({
      uses: [
        makeUse(),
        makeUse({ id: "pay", name: "Pay", costs: [{ kind: "hope", amount: one }] }),
        makeUse({ id: "pick", name: "Pick", targets: ally({ kind: "one" }), steps: [clear("targets")] }),
        makeUse({ id: "act", activation: { kind: "action" } }),
      ],
    });
    expect(lines.map((l) => [l.useId, l.text])).toEqual([
      ["main", "runs by itself when the GM starts a session."],
      ["pay", "waits for the player: it has a cost."],
      ["pick", "runs by itself when only one character can be picked; otherwise it waits for the player."],
    ]);
  });
});
