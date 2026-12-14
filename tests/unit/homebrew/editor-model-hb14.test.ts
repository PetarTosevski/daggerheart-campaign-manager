// @vitest-environment node
// Plan homebrew, tracer HB14: the effect editor's model, part 2 (src/lib/homebrew/editor). Every SRD feature effect
// opens as forms and saves back equal; triggers, requirements, state checks, gates, targets, number choices, options,
// conditions with their ends and escapes, areas and upgrades each have a form and can be built from nothing; the five
// starting points validate and run; the test run says in words what the engine would do and what stays with the GM.
// docs/tasks/TASK-HB14.md.
import { describe, expect, it } from "vitest";

import { checkDraft, fixMessage } from "@/lib/homebrew/editor/check";
import { defaultValue, formGaps, newItem, resolveNode, rootNode, variantsOf, fieldsOf } from "@/lib/homebrew/editor/form";
import { FIELD_HELP, NAMED_PARTS, isCompact, namedPart, sectionsFor } from "@/lib/homebrew/editor/layout";
import { parseDice, sampleRng, SAMPLE_DICE } from "@/lib/homebrew/editor/sample-dice";
import { applyEdit, effectText, getAt, openEffect } from "@/lib/homebrew/editor/state";
import { newEffect, STARTERS, starterUse } from "@/lib/homebrew/editor/starters";
import { stepSummary, summarizeUse } from "@/lib/homebrew/editor/summary";
import { testRun } from "@/lib/homebrew/editor/test-run";
import { EFFECT_DESCRIPTOR } from "@/lib/homebrew/effect-schema/descriptor";
import { dryRun } from "@/lib/homebrew/effect-schema/dry-run";
import { validateEffectValue } from "@/lib/homebrew/effect-schema/validate";
import { CARD_EFFECTS } from "@/lib/srd/card-effects";
import { FEATURE_EFFECTS } from "@/lib/srd/feature-effects";

const ref = (name: string) => ({ t: "ref", name }) as const;
const head = { featureId: "class:bard:homebrew:test", source: "class", owner: "bard" } as const;

describe("every SRD feature effect in the editor", () => {
  it("opens as forms and saves back equal when nothing is changed (277 features)", () => {
    expect(FEATURE_EFFECTS.size).toBe(277);
    const problems: string[] = [];
    for (const [id, entry] of FEATURE_EFFECTS) {
      const text = JSON.stringify(entry);
      const opened = openEffect(text);
      if (!opened.ok) {
        problems.push(`${id}: ${opened.reason}`);
        continue;
      }
      for (const gap of formGaps(rootNode("feature"), opened.draft)) problems.push(`${id} ${gap.path}: ${gap.problem}`);
      const check = checkDraft("feature", opened.draft);
      if (!check.ok) problems.push(`${id}: ${check.issues.map((i) => fixMessage(opened.draft, i)).join("; ")}`);
      if (effectText(opened.draft) !== text) problems.push(`${id}: saved text differs`);
      for (const use of (opened.draft as { uses: { steps: unknown[] }[] }).uses) {
        if (/undefined/.test(summarizeUse(use))) problems.push(`${id}: use summary`);
        for (const step of use.steps) if (/undefined/.test(stepSummary(step))) problems.push(`${id}: step summary`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("the named parts each have a form", () => {
  it("every named part is in the descriptor, with variants or fields and a starting value the form can show", () => {
    for (const part of NAMED_PARTS) {
      expect(EFFECT_DESCRIPTOR.defs[part.type], part.type).toBeDefined();
      const variants = variantsOf(ref(part.type));
      const fields = fieldsOf(ref(part.type));
      expect((variants?.length ?? 0) + fields.length, part.type).toBeGreaterThan(0);
      const start = defaultValue(ref(part.type));
      expect(start, part.type).toBeDefined();
      expect(formGaps(ref(part.type), start), part.type).toEqual([]);
    }
    for (const type of ["Trigger", "Requirement", "StateCheck", "Gate", "TargetSpec", "NumberChoice", "ChooseOption", "EndEvent", "Escape", "AreaSpec", "Upgrade"]) {
      expect(namedPart(type)?.help, type).toBeTruthy();
    }
    expect(isCompact("DiceExpr")).toBe(true);
    expect(FIELD_HELP.escape).toMatch(/break free/);
  });

  it("lays a use out in sections, with anything unknown under More", () => {
    const keys = fieldsOf(ref("CardUse")).map((f) => f.key);
    const sections = sectionsFor(keys);
    expect(sections.map((s) => s.id)).toEqual(["name", "when", "who", "pays", "roll", "does"]);
    expect(sections.flatMap((s) => s.keys).sort()).toEqual([...keys].sort());
    expect(sectionsFor(["id", "brandNew"]).at(-1)).toEqual({ id: "more", title: "More", keys: ["brandNew"] });
    const adversaryKeys = fieldsOf(ref("AdversaryFeatureUse")).map((f) => f.key);
    expect(sectionsFor(adversaryKeys).flatMap((s) => s.keys).sort()).toEqual([...adversaryKeys].sort());
  });

  it("builds a whole feature from nothing: trigger, requirement with a state check, targets, a number choice, options, a gated condition with its ends and escape, an area and an upgrade", () => {
    let d: unknown = newEffect(head);
    const set = (path: (string | number)[], value: unknown) => (d = applyEdit(d, { op: "set", path, value }));
    const insert = (path: (string | number)[], item: unknown) => (d = applyEdit(d, { op: "insert", path, index: (getAt(d, path) as unknown[]).length, item }));
    const variant = (type: string, kind: string) => {
      const v = (variantsOf(ref(type)) ?? []).find((x) => x.kind === kind);
      if (!v) throw new Error(`no ${kind} in ${type}`);
      return v;
    };

    insert(["uses"], newItem({ t: "array", of: ref("CardUse") }, d));
    // Trigger: a reaction when attacked.
    set(["uses", 0, "activation"], { kind: "reaction", trigger: { ...(defaultValue(variant("Trigger", "whenAttacked").node) as object) } });
    // Requirement with a state check.
    set(["uses", 0, "requires"], []);
    insert(["uses", 0, "requires"], { kind: "situation", text: "While you have at least 2 Hope", check: defaultValue(variant("StateCheck", "flying").node) });
    // Targets and a number choice.
    set(["uses", 0, "targets"], defaultValue(ref("TargetSpec")));
    set(["uses", 0, "choices"], [{ ...(defaultValue(ref("NumberChoice")) as object), id: "hope", label: "Hope to spend" }]);
    // A choose step with two options, then a condition gated on one of them, with its ends and an escape.
    insert(["uses", 0, "steps"], { kind: "choose", id: "mode", label: "Pick one", options: [] });
    insert(["uses", 0, "steps", 0, "options"], { id: "fire", label: "Fire", steps: [] });
    insert(["uses", 0, "steps", 0, "options"], { id: "ice", label: "Ice", steps: [] });
    const condition = defaultValue(variant("Step", "condition").node) as Record<string, unknown>;
    insert(["uses", 0, "steps"], { ...condition, to: "targets" });
    set(["uses", 0, "steps", 1, "when"], []);
    insert(["uses", 0, "steps", 1, "when"], { kind: "chosen", choice: "mode", option: "ice" });
    insert(["uses", 0, "steps", 1, "when"], "hit");
    set(["uses", 0, "steps", 1, "endsOn"], [defaultValue(ref("EndEvent"))]);
    set(["uses", 0, "steps", 1, "escape"], { ...(defaultValue(ref("Escape")) as object), trait: "strength", difficulty: { kind: "fixed", value: 13 } });
    // Conditions (gates) reorder and remove.
    d = applyEdit(d, { op: "move", path: ["uses", 0, "steps", 1, "when"], from: 1, to: 0 });
    expect(getAt(d, ["uses", 0, "steps", 1, "when", 0])).toBe("hit");
    d = applyEdit(d, { op: "remove", path: ["uses", 0, "steps", 1, "when"], index: 0 });
    expect(getAt(d, ["uses", 0, "steps", 1, "when"])).toEqual([{ kind: "chosen", choice: "mode", option: "ice" }]);
    // An area step.
    insert(["uses", 0, "steps"], { kind: "area", to: "self", area: { ...(defaultValue(ref("AreaSpec")) as object), label: "Frost" } });
    // An upgrade.
    set(["upgrades"], [{ ...(defaultValue(ref("Upgrade")) as object), useId: "use" }]);

    const check = checkDraft("feature", d);
    expect(check.issues.map((i) => fixMessage(d, i))).toEqual([]);
    expect(formGaps(rootNode("feature"), d)).toEqual([]);
    expect(stepSummary(getAt(d, ["uses", 0, "steps", 1]))).toMatch(/if “ice” was chosen/);
  });
});

describe("starting points", () => {
  for (const starter of STARTERS) {
    it(`${starter.label}: validates and runs, as a card and as a feature`, () => {
      for (const [kind, entry] of [
        ["card", newEffect({ cardId: "hb-test" }, starter.id)],
        ["feature", newEffect(head, starter.id)],
      ] as const) {
        const checked = validateEffectValue(kind, entry);
        expect(checked.ok, `${kind}: ${JSON.stringify(checked)}`).toBe(true);
        if (!checked.ok) continue;
        const dry = dryRun(kind, checked.value);
        expect(dry.every((u) => u.ok), `${kind} dry run: ${JSON.stringify(dry)}`).toBe(true);
        const run = testRun(kind, entry);
        expect(run.ok && run.uses.every((u) => u.ok)).toBe(true);
      }
    });
  }

  it("a second starting use of the same kind gets a fresh id", () => {
    const d = newEffect({ cardId: "x" }, "attack");
    expect(starterUse("attack", d).id).toBe("attack-2");
    expect(newEffect({ cardId: "x" })).toEqual({ cardId: "x", uses: [] });
  });
});

describe("the test run", () => {
  it("says in words what an attack does with the sample dice, and what a miss does with others", () => {
    const run = testRun("card", newEffect({ cardId: "x" }, "attack"));
    if (!run.ok) throw new Error(run.reason);
    const lines = run.uses[0].lines.join("\n");
    expect(lines).toMatch(/Rolls 13 \(Hope 6, Fear 5\): a success with Hope/);
    expect(lines).toMatch(/The target: hit/);
    expect(lines).toMatch(/The target takes \d+ damage/);
    const miss = testRun("card", newEffect({ cardId: "x" }, "attack"), { dice: [1, 2] });
    if (!miss.ok) throw new Error(miss.reason);
    expect(miss.uses[0].lines.join("\n")).toMatch(/a failure with Fear/);
    expect(miss.uses[0].lines.join("\n")).not.toMatch(/takes/);
  });

  it("lists the manual parts as the GM's, and says why a use cannot run", () => {
    const vicious = structuredClone(CARD_EFFECTS.get("book-of-ava")) as unknown;
    const run = testRun("card", vicious, { useId: "ice-spike-summon" });
    if (!run.ok) throw new Error(run.reason);
    expect(run.uses).toHaveLength(1);
    expect(run.uses[0].manual).toEqual(["A large ice spike appears within Far range."]);
    const needy = applyEdit(newEffect({ cardId: "x" }, "heal"), { op: "set", path: ["uses", 0, "requires"], value: [{ kind: "hopeAtMost", value: 0 }] });
    const refused = testRun("card", needy);
    expect(refused.ok && refused.uses[0].refusal).toMatch(/requirement/i);
    expect(testRun("card", { cardId: "x", uses: [{}] })).toMatchObject({ ok: false, reason: expect.stringMatching(/^Fix the effect first/) });
  });

  it("parses sample dice and folds them into each die", () => {
    expect(parseDice("6, 5 3")).toEqual({ ok: true, dice: [6, 5, 3] });
    expect(parseDice("")).toMatchObject({ ok: false });
    expect(parseDice("7, 21")).toMatchObject({ ok: false });
    const rng = sampleRng([6, 12]);
    expect([rng(4), rng(12), rng(6)]).toEqual([2, 12, 6]);
    expect(SAMPLE_DICE.slice(0, 2)).toEqual([6, 5]);
  });

  it("runs every SRD feature and card without an engine error", () => {
    const errors: string[] = [];
    for (const [kind, map] of [
      ["card", CARD_EFFECTS],
      ["feature", FEATURE_EFFECTS],
    ] as const) {
      for (const [id, entry] of map) {
        const run = testRun(kind, structuredClone(entry));
        if (!run.ok) errors.push(`${id}: ${run.reason}`);
        else for (const u of run.uses) if (u.refusal?.startsWith("The engine stopped")) errors.push(`${id} ${u.useId}: ${u.refusal}`);
        if (run.ok) for (const u of run.uses) for (const line of [...u.lines, ...u.manual]) if (/undefined|NaN/.test(line)) errors.push(`${id} ${u.useId}: ${line}`);
      }
    }
    expect(errors).toEqual([]);
  });
});

describe("duplicating a step with nested picks", () => {
  it("gives the copy's optional and choose steps fresh ids, so the entry stays valid", () => {
    const entry = structuredClone(CARD_EFFECTS.get("vicious-entangle")) as unknown;
    const dup = applyEdit(entry, { op: "duplicate", path: ["uses", 0, "steps"], index: 2 });
    expect(getAt(dup, ["uses", 0, "steps", 3, "id"])).toBe("second-2");
    expect(checkDraft("card", dup).ok).toBe(true);

    const words = structuredClone(CARD_EFFECTS.get("inspirational-words")) as unknown;
    const wrapped = applyEdit(words, {
      op: "set",
      path: ["uses", 0, "steps"],
      value: [{ kind: "optional", id: "extra", label: "Extra", steps: [...(getAt(words, ["uses", 0, "steps"]) as unknown[]), { kind: "hope", to: "self", change: "gain", amount: { kind: "fixed", value: 1 }, when: [{ kind: "chosen", choice: "benefit", option: "hope" }] }] }],
    });
    expect(checkDraft("card", wrapped).issues).toEqual([]);
    const copied = applyEdit(wrapped, { op: "duplicate", path: ["uses", 0, "steps"], index: 0 });
    expect(getAt(copied, ["uses", 0, "steps", 1, "id"])).toBe("extra-2");
    expect(getAt(copied, ["uses", 0, "steps", 1, "steps", 0, "id"])).toBe("benefit-2");
    expect(getAt(copied, ["uses", 0, "steps", 1, "steps", 1, "when", 0])).toEqual({ kind: "chosen", choice: "benefit-2", option: "hope" });
    expect(getAt(copied, ["uses", 0, "steps", 0, "steps", 1, "when", 0])).toEqual({ kind: "chosen", choice: "benefit", option: "hope" });
    expect(checkDraft("card", copied).issues).toEqual([]);
    expect(resolveNode(ref("Step")).t).toBe("union");
  });
});
