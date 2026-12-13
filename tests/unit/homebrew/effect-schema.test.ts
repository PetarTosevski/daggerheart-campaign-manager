// @vitest-environment node
// Plan homebrew, tracer HB2: broken and abusive effect texts are refused with a path and a plain message; an unknown
// schemaVersion is refused on write and reads as text; the dry run never throws; the zod schema is built on first use.
import { describe, expect, it, vi } from "vitest";

import type { CardEffect } from "@/lib/domain/card-effects/types";
import { dryRun } from "@/lib/homebrew/effect-schema/dry-run";
import { EFFECT_LIMITS } from "@/lib/homebrew/effect-schema/limits";
import { EFFECT_SCHEMA_VERSION, readEffect, validateEffect } from "@/lib/homebrew/effect-schema/validate";

/** A small valid card: a spell attack with a choose step and a number choice. */
const card = (): CardEffect => ({
  cardId: "hb-test",
  uses: [
    {
      id: "main",
      name: "Test Bolt",
      activation: { kind: "action" },
      choices: [{ id: "hope", label: "Hope to spend", min: 0, max: { kind: "fixed", value: 3 } }],
      roll: { kind: "spellcast", difficulty: { kind: "target" } },
      targets: { side: "enemy", range: "far", count: { kind: "one" } },
      steps: [
        { kind: "damage", to: "targets", when: ["hit"], roll: { kind: "dice", dice: { count: { kind: "proficiency" }, sides: 8, plus: { kind: "chosen", choice: "hope" } } }, type: "magic" },
        {
          kind: "choose",
          id: "rider",
          label: "Rider",
          options: [
            { id: "push", label: "Push", steps: [{ kind: "manual", to: "targets", text: "Push them back." }] },
            { id: "slow", label: "Slow", steps: [{ kind: "manual", to: "targets", text: "They are slowed." }] },
          ],
        },
        { kind: "markStress", to: "targets", amount: { kind: "fixed", value: 1 }, when: [{ kind: "chosen", choice: "rider", option: "slow" }] },
      ],
    },
  ],
} as unknown as CardEffect);

const check = (value: unknown, kind: "card" | "feature" | "adversary" = "card") => validateEffect(kind, JSON.stringify(value));
const issuesOf = (value: unknown, kind: "card" | "feature" | "adversary" = "card") => {
  const result = check(value, kind);
  if (result.ok) throw new Error("expected a refusal");
  return result.issues;
};
/** A JSON value the tests poke at by path, broken on purpose. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the edits write shapes the types forbid, by design
type Loose = any;
const edit = (f: (c: Loose) => void) => {
  const c: Loose = structuredClone(card());
  f(c);
  return c;
};

describe("validateEffect", () => {
  it("accepts the sample card", () => {
    const result = check(card());
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.value).toEqual(card());
  });

  it("refuses an unknown step kind at its kind, naming the allowed kinds", () => {
    const [issue] = issuesOf(edit((c) => (c.uses[0].steps[0].kind = "explode")));
    expect(issue.path).toBe("uses[0].steps[0].kind");
    expect(issue.message).toMatch(/^Unknown kind "explode": must be one of .*"damage"/);
  });

  it("refuses an unknown field", () => {
    expect(issuesOf(edit((c) => (c.uses[0].steps[0].bonus = 2)))).toEqual([{ path: "uses[0].steps[0].bonus", message: "Unknown field." }]);
  });

  it("refuses a missing field", () => {
    expect(issuesOf(edit((c) => delete c.uses[0].name))).toEqual([{ path: "uses[0].name", message: "Missing field." }]);
  });

  it("refuses a wrong type and a value outside an enum", () => {
    expect(issuesOf(edit((c) => (c.uses[0].name = 3)))).toEqual([{ path: "uses[0].name", message: "Must be text." }]);
    const [sides] = issuesOf(edit((c) => (c.uses[0].steps[0].roll.dice.sides = 7)));
    expect(sides).toEqual({ path: "uses[0].steps[0].roll.dice.sides", message: "Must be one of: 4, 6, 8, 10, 12, 20." });
    const [gate] = issuesOf(edit((c) => (c.uses[0].steps[0].when = ["sometimes"])));
    expect(gate.path).toBe("uses[0].steps[0].when[0]");
    expect(gate.message).toMatch(/^Must be one of: "success", "failure"/);
  });

  it("refuses duplicate use, choice, step and option ids", () => {
    expect(issuesOf(edit((c) => c.uses.push(structuredClone(c.uses[0]))))).toContainEqual({ path: "uses[1].id", message: 'Two uses have the id "main".' });
    expect(issuesOf(edit((c) => (c.uses[0].steps[1].id = "hope")))).toContainEqual({ path: "uses[0].steps[1].id", message: 'Two choices or steps of this use have the id "hope".' });
    expect(issuesOf(edit((c) => (c.uses[0].steps[1].options[1].id = "push")))).toContainEqual({ path: "uses[0].steps[1].options[1].id", message: 'Two options of this step have the id "push".' });
  });

  it("refuses a reference to a choice, step or option that does not exist", () => {
    expect(issuesOf(edit((c) => (c.uses[0].steps[0].roll.dice.plus.choice = "gold")))).toEqual([{ path: "uses[0].steps[0].roll.dice.plus.choice", message: 'No choice has the id "gold".' }]);
    expect(issuesOf(edit((c) => (c.uses[0].steps[2].when[0].choice = "other")))).toEqual([{ path: "uses[0].steps[2].when[0].choice", message: 'No "choose" step has the id "other".' }]);
    expect(issuesOf(edit((c) => (c.uses[0].steps[2].when[0].option = "burn")))).toEqual([{ path: "uses[0].steps[2].when[0].option", message: 'The "choose" step "rider" has no option "burn".' }]);
    expect(issuesOf(edit((c) => c.uses[0].steps.push({ kind: "exhaust", to: "self", per: "rest", useId: "other" })))).toEqual([{ path: "uses[0].steps[3].useId", message: 'No use has the id "other".' }]);
  });

  it("checks a feature's upgrades against its uses and choose steps", () => {
    const feature = { featureId: "class:test:hb", source: "class", owner: "test", uses: card().uses, upgrades: [{ when: { kind: "level", atLeast: 5 }, useId: "nope", patch: { chooseId: "rider", extraOptions: [{ id: "burn", label: "Burn", steps: [] }] } }] };
    expect(issuesOf(feature, "feature")).toEqual([{ path: "upgrades[0].useId", message: 'No use has the id "nope".' }]);
    feature.upgrades[0].useId = "main";
    // The upgrade's added option is a valid gate target.
    feature.uses = structuredClone(feature.uses);
    (feature.uses[0].steps[2] as Loose).when[0].option = "burn";
    expect(check(feature, "feature").ok).toBe(true);
  });

  it("refuses an adversary list with two features of one name or two adversaries", () => {
    const feature = { adversaryId: "hb-x", feature: "Bite", uses: [{ id: "main", activation: { kind: "action" }, needsSpotlight: true, steps: [{ kind: "manual", to: "targets", text: "Bite." }] }] };
    expect(check([feature], "adversary").ok).toBe(true);
    expect(issuesOf([feature, feature], "adversary")).toContainEqual({ path: "[1].feature", message: 'Two features are named "Bite".' });
    expect(issuesOf([feature, { ...feature, adversaryId: "hb-y", feature: "Claw" }], "adversary")).toEqual([{ path: "", message: 'Every feature must belong to the same adversary (found "hb-x", "hb-y").' }]);
  });

  describe("limits", () => {
    it("bytes", () => {
      const big = edit((c) => (c.uses[0].steps[0].note = "x".repeat(EFFECT_LIMITS.bytes)));
      expect(issuesOf(big)[0].message).toMatch(/^Too large: \d+ bytes, at most 24576\.$/);
    });
    it("depth", () => {
      let deep: unknown = { kind: "fixed", value: 1 };
      for (let i = 0; i < 40; i++) deep = { kind: "calc", of: deep };
      expect(issuesOf(edit((c) => (c.uses[0].steps[0].roll.dice.plus = deep)))).toEqual([{ path: "", message: "Nested too deep: at most 32 levels." }]);
      // Far deeper than the stack would allow a recursive check: still a plain refusal.
      let abyss = "1";
      for (let i = 0; i < 10_000; i++) abyss = `[${abyss}]`;
      expect(validateEffect("card", abyss)).toEqual({ ok: false, issues: [{ path: "", message: "Nested too deep: at most 32 levels." }] });
    });
    it("uses, steps and features", () => {
      const manyUses = edit((c) => (c.uses = Array.from({ length: 21 }, (_, i) => ({ ...c.uses[0], id: `u${i}` }))));
      expect(issuesOf(manyUses)).toContainEqual({ path: "uses", message: "Too many uses: at most 20." });
      const manySteps = edit((c) => (c.uses[0].steps = Array.from({ length: 201 }, () => ({ kind: "manual", to: "self", text: "x" }))));
      expect(issuesOf(manySteps)).toEqual([{ path: "", message: "Too many steps: 201, at most 200." }]);
      const feature = { adversaryId: "hb-x", feature: "F", uses: [{ id: "main", activation: { kind: "action" }, needsSpotlight: true, steps: [] }] };
      const many = Array.from({ length: 21 }, (_, i) => ({ ...feature, feature: `F${i}` }));
      expect(issuesOf(many, "adversary")).toEqual([{ path: "", message: "Too many features: at most 20." }]);
    });
    it("dice count, numbers and text length", () => {
      expect(issuesOf(edit((c) => (c.uses[0].steps[0].roll.dice.count = { kind: "fixed", value: 500 })))).toEqual([
        { path: "uses[0].steps[0].roll.dice.count.value", message: "Too many dice: at most 20." },
        { path: "uses[0].steps[0].roll.dice.count.value", message: "Must be a whole number from -100 to 100." },
      ]);
      expect(issuesOf(edit((c) => (c.uses[0].choices[0].min = 0.5)))).toEqual([{ path: "uses[0].choices[0].min", message: "Must be a whole number from -100 to 100." }]);
      expect(issuesOf(edit((c) => (c.uses[0].name = "n".repeat(501))))).toEqual([{ path: "uses[0].name", message: "Too long: at most 500 characters." }]);
    });
  });

  it("refuses text that is not JSON", () => {
    expect(validateEffect("card", "{ uses: [")).toEqual({ ok: false, issues: [{ path: "", message: "Not valid JSON." }] });
  });
});

describe("schemaVersion", () => {
  it("is refused on write when unknown", () => {
    expect(validateEffect("card", JSON.stringify(card()), EFFECT_SCHEMA_VERSION + 1)).toEqual({ ok: false, issues: [{ path: "", message: "Unknown schema version 2: this version writes 1." }] });
  });

  it("reads as text only, never a throw, when unknown or no longer valid", () => {
    expect(readEffect("card", JSON.stringify(card()), 99)).toEqual({ mode: "text", reason: "Unknown schema version 99.", issues: [] });
    expect(readEffect("card", "not json", EFFECT_SCHEMA_VERSION)).toMatchObject({ mode: "text", reason: "Not valid JSON." });
    expect(readEffect("card", JSON.stringify({ cardId: "x", uses: [{}] }), EFFECT_SCHEMA_VERSION)).toMatchObject({ mode: "text", reason: "uses[0].id: Missing field." });
    expect(readEffect("card", JSON.stringify(card()), EFFECT_SCHEMA_VERSION)).toEqual({ mode: "effect", value: card() });
  });
});

describe("dryRun", () => {
  it("returns each use's plan steps", () => {
    const [use] = dryRun("card", card());
    expect(use).toMatchObject({ useId: "main", ok: true });
    if (!use.ok) throw new Error("refused");
    expect(use.steps.map((s) => s.kind)).toContain("damage");
  });

  it("returns the reason a use cannot run", () => {
    const costly = edit((c) => (c.uses[0].costs = [{ kind: "hope", amount: { kind: "fixed", value: 6 } }])) as unknown as CardEffect;
    expect(dryRun("card", costly)[0]).toMatchObject({ useId: "main", ok: false, reason: "cost" });
  });

  it("never throws, even on a value the validator would refuse", () => {
    const broken = { cardId: "x", uses: [{ id: "main", steps: [{ kind: "damage" }] }] } as unknown as CardEffect;
    expect(() => dryRun("card", broken)).not.toThrow();
    expect(dryRun("card", broken)[0]).toMatchObject({ ok: false });
    expect(dryRun("adversary", null as never)).toMatchObject([{ ok: false, reason: "error" }]);
  });
});

describe("the zod schema", () => {
  it("is built on first use, not when the module loads (dcm-uh6r)", async () => {
    vi.resetModules();
    const schema = await import("@/lib/homebrew/effect-schema/schema");
    await import("@/lib/homebrew/effect-schema/validate");
    expect(schema.schemasBuilt()).toBe(false);
    schema.effectSchema("feature");
    expect(schema.schemasBuilt()).toBe(true);
  });
});
