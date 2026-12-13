// @vitest-environment node
// Plan homebrew, tracer HB11: the effect editor's pure model (src/lib/homebrew/editor). Every SRD card effect opens as
// forms (no part the descriptor cannot show) and saves back equal; edits add, remove, duplicate and reorder uses and
// steps without touching the old draft; summaries and validation messages read in words. docs/tasks/TASK-HB11.md.
import { describe, expect, it } from "vitest";

import { checkDraft, describePath, fixMessage, messagesAt, parsePath } from "@/lib/homebrew/editor/check";
import { defaultValue, fieldsOf, formGaps, helpText, isStepList, literalLabel, newItem, resolveNode, rootNode, switchedValue, variantOf, variantsOf } from "@/lib/homebrew/editor/form";
import { applyEdit, canMove, effectText, freshId, getAt, newCardEffect, openEffect } from "@/lib/homebrew/editor/state";
import { costText, diceText, limitText, numberText, stepSummary, summarizeUse } from "@/lib/homebrew/editor/summary";
import { humanize } from "@/lib/homebrew/editor/words";
import { CARD_EFFECTS } from "@/lib/srd/card-effects";

const card = (id: string) => {
  const entry = CARD_EFFECTS.get(id);
  if (!entry) throw new Error(`no card ${id}`);
  return structuredClone(entry) as unknown;
};

describe("every SRD card effect in the editor", () => {
  it("opens as forms and saves back equal when nothing is changed (196 cards)", () => {
    expect(CARD_EFFECTS.size).toBe(196);
    const problems: string[] = [];
    for (const [id, entry] of CARD_EFFECTS) {
      const text = JSON.stringify(entry);
      const opened = openEffect(text);
      if (!opened.ok) {
        problems.push(`${id}: ${opened.reason}`);
        continue;
      }
      for (const gap of formGaps(rootNode("card"), opened.draft)) problems.push(`${id} ${gap.path}: ${gap.problem}`);
      const check = checkDraft("card", opened.draft);
      if (!check.ok) problems.push(`${id}: ${check.issues.map((i) => fixMessage(opened.draft, i)).join("; ")}`);
      if (effectText(opened.draft) !== text) problems.push(`${id}: saved text differs`);
      for (const use of (opened.draft as { uses: unknown[] }).uses) {
        expect(summarizeUse(use)).not.toMatch(/undefined/);
        for (const step of (use as { steps: unknown[] }).steps) expect(stepSummary(step)).not.toMatch(/undefined|\?$/);
      }
    }
    expect(problems).toEqual([]);
  });

  it("switching every union value to its own variant changes nothing", () => {
    for (const [, entry] of [...CARD_EFFECTS].slice(0, 40)) {
      const visit = (node: Parameters<typeof resolveNode>[0], value: unknown) => {
        const variants = variantsOf(node);
        if (variants) {
          const v = variantOf(variants, value);
          expect(v).toBeDefined();
          if (v?.shape === "object") expect(switchedValue(value, v)).toEqual(value);
          return;
        }
        const r = resolveNode(node);
        if (r.t === "object" && value && typeof value === "object") for (const f of fieldsOf(r)) if (f.key in value) visit(f.node, (value as Record<string, unknown>)[f.key]);
        if (r.t === "array" && Array.isArray(value)) value.forEach((item) => visit(r.of, item));
      };
      visit(rootNode("card"), entry);
    }
  });
});

describe("forms from the descriptor", () => {
  it("lists a step list's kinds with plain labels and help", () => {
    const steps = fieldsOf(variantsOf(resolveNode({ t: "ref", name: "CardUse" }))?.[0]?.node ?? resolveNode({ t: "ref", name: "CardUse" })).find((f) => f.key === "steps");
    expect(steps && isStepList(steps.node)).toBe(true);
    const kinds = variantsOf({ t: "ref", name: "Step" }) ?? [];
    expect(kinds.map((k) => k.kind)).toEqual(expect.arrayContaining(["damage", "markStress", "choose", "save", "check", "optional", "manual"]));
    expect(kinds.find((k) => k.kind === "markStress")?.label).toBe("Mark stress");
    expect(kinds.every((k) => !/`|NV\d|Plan lanes/.test(k.help))).toBe(true);
  });

  it("labels fields and literal values in words, dice as dN", () => {
    const dice = fieldsOf({ t: "ref", name: "DiceExpr" });
    expect(dice.map((f) => [f.key, f.label, f.optional])).toEqual([
      ["count", "Count", false],
      ["sides", "Die", false],
      ["plus", "Plus", true],
      ["sidesOf", "Sides of", true],
    ]);
    expect(variantsOf({ t: "ref", name: "DieSides" }, "sides")?.map((v) => v.label)).toEqual(["d4", "d6", "d8", "d10", "d12", "d20"]);
    expect(literalLabel("veryClose")).toBe("Very close");
    expect(humanize("markHp")).toBe("Mark HP");
    expect(helpText("NV4: \"mark N fewer\" after the damage. More text.")).toBe("\"mark N fewer\" after the damage.");
  });

  it("starts new values small and valid in shape", () => {
    expect(defaultValue({ t: "ref", name: "NumberSource" })).toEqual({ kind: "fixed", value: 1 });
    expect(defaultValue({ t: "ref", name: "DiceExpr" })).toEqual({ count: { kind: "fixed", value: 1 }, sides: 4 });
    const use = newItem({ t: "array", of: { t: "ref", name: "CardUse" } }, { cardId: "x", uses: [{ id: "use" }] });
    expect(use).toEqual({ id: "use-2", name: "New use", activation: { kind: "action" }, steps: [] });
  });

  it("keeps who, when and note when a step switches kind", () => {
    const steps = variantsOf({ t: "ref", name: "Step" }) ?? [];
    const markHp = steps.find((s) => s.kind === "markHp");
    if (!markHp) throw new Error("no markHp");
    const before = { kind: "markStress", to: "targets", amount: { kind: "fixed", value: 2 }, note: "n" };
    expect(switchedValue(before, markHp)).toEqual({ kind: "markHp", to: "targets", amount: { kind: "fixed", value: 2 }, note: "n" });
  });
});

describe("edits", () => {
  const draft = () => ({
    cardId: "x",
    uses: [{ id: "main", name: "Main", activation: { kind: "action" }, steps: [{ kind: "manual", to: "self", text: "a" }, { kind: "manual", to: "self", text: "b" }, { kind: "manual", to: "self", text: "c" }] }],
  });

  it("set, unset, insert, remove, move and duplicate, never changing the old draft", () => {
    const d = draft();
    const frozen = JSON.stringify(d);
    const moved = applyEdit(d, { op: "move", path: ["uses", 0, "steps"], from: 2, to: 0 });
    expect((getAt(moved, ["uses", 0, "steps"]) as { text: string }[]).map((s) => s.text)).toEqual(["c", "a", "b"]);
    const removed = applyEdit(moved, { op: "remove", path: ["uses", 0, "steps"], index: 1 });
    expect((getAt(removed, ["uses", 0, "steps"]) as { text: string }[]).map((s) => s.text)).toEqual(["c", "b"]);
    const inserted = applyEdit(removed, { op: "insert", path: ["uses", 0, "steps"], index: 1, item: { kind: "manual", to: "self", text: "z" } });
    expect(getAt(inserted, ["uses", 0, "steps", 1, "text"])).toBe("z");
    const set = applyEdit(inserted, { op: "set", path: ["uses", 0, "limit"], value: { per: "rest" } });
    expect(getAt(set, ["uses", 0, "limit", "per"])).toBe("rest");
    const unset = applyEdit(set, { op: "unset", path: ["uses", 0, "limit"] });
    expect(getAt(unset, ["uses", 0])).not.toHaveProperty("limit");
    const dup = applyEdit(unset, { op: "duplicate", path: ["uses"], index: 0 });
    expect((getAt(dup, ["uses"]) as { id: string }[]).map((u) => u.id)).toEqual(["main", "main-2"]);
    expect(JSON.stringify(d)).toBe(frozen);
    expect(checkDraft("card", dup).ok).toBe(true);
  });

  it("refuses moves past either end", () => {
    expect(canMove(0, -1, 3)).toBe(false);
    expect(canMove(2, 1, 3)).toBe(false);
    expect(canMove(1, 1, 3)).toBe(true);
    const d = draft();
    expect(applyEdit(d, { op: "move", path: ["uses", 0, "steps"], from: 0, to: 5 })).toBe(d);
  });

  it("finds fresh ids and opens a new card effect", () => {
    expect(freshId({ uses: [{ id: "use" }, { id: "use-2" }] }, "use")).toBe("use-3");
    expect(checkDraft("card", newCardEffect("hb-storm")).ok).toBe(true);
    expect(openEffect("{not json").ok).toBe(false);
  });
});

describe("summaries", () => {
  it("reads steps, uses and parts in words", () => {
    expect(diceText({ count: { kind: "fixed", value: 2 }, sides: 6, plus: { kind: "fixed", value: 3 } })).toBe("2d6+3");
    expect(diceText({ count: { kind: "proficiency" }, sides: 8 })).toBe("(your Proficiency)d8");
    expect(numberText({ kind: "spellcast" })).toBe("your Spellcast");
    expect(costText({ kind: "either", options: [[{ kind: "hope", amount: { kind: "fixed", value: 1 } }], [{ kind: "stress", amount: { kind: "fixed", value: 1 } }]] })).toBe("1 Hope or 1 Stress");
    expect(limitText({ per: "longRest" })).toBe("once per long rest");
    expect(stepSummary({ kind: "damage", to: "targets", roll: { kind: "dice", dice: { count: { kind: "fixed", value: 1 }, sides: 8, plus: { kind: "fixed", value: 1 } } }, type: "physical" })).toBe(
      "Deal 1d8+1 physical damage to the targets",
    );
    expect(stepSummary({ kind: "markStress", to: "self", amount: { kind: "fixed", value: 1 } })).toBe("Mark 1 Stress (you)");
    expect(summarizeUse(card("vicious-entangle") && (card("vicious-entangle") as { uses: unknown[] }).uses[0])).toMatch(/^Action/);
  });
});

describe("validation messages", () => {
  it("keeps refusals by path and says where to look", () => {
    const d = applyEdit(card("vicious-entangle"), { op: "set", path: ["uses", 0, "steps", 0, "amount"], value: { kind: "fixed", value: 500 } });
    const steps = getAt(d, ["uses", 0, "steps"]) as { kind: string }[];
    const at = steps.findIndex((s) => s.kind === "damage");
    const bad = applyEdit(card("vicious-entangle"), { op: "set", path: ["uses", 0, "steps", at, "roll", "dice", "sides"], value: 7 });
    const check = checkDraft("card", bad);
    expect(check.ok).toBe(false);
    expect(messagesAt(check, ["uses", 0, "steps", at, "roll", "dice", "sides"])[0]).toMatch(/Must be one of/);
    const message = fixMessage(bad, check.issues[0]);
    expect(message).toMatch(/^Use 1 “Vicious Entangle”, step 1 \(Deal 1d7\+1 physical damage to the targets, on a hit\), Roll, Dice, Die: Must be one of/);
    expect(parsePath("uses[0].steps[2].kind")).toEqual(["uses", 0, "steps", 2, "kind"]);
    expect(describePath(bad, "")).toBe("The effect");
  });
});
