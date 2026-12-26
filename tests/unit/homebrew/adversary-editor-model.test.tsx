// @vitest-environment node
// Plan homebrew HB16: what the adversary editor works on without a screen. The strict parsers of the attack modifier (a
// number or dice) and the countdown (a number or a label); a copy of every SRD adversary keeps what the book prints, its
// effects open as forms and save back byte-equal; the adversary-only parts have forms; an effect follows its feature
// through a rename and a move and goes with it. docs/tasks/TASK-HB16.md.
import { describe, expect, it } from "vitest";

import { bookEffect, effectsTextOf, fromSrd, linkEffects, readAttackModifier, readCountdown, swapFeatures, unlinkFeature, validateCustom } from "@/lib/adversaries/custom";
import { parseAttackModifier } from "@/lib/domain/adversary-actions/attack";
import { ADVERSARY_STEP_KINDS, ADVERSARY_TRIGGER_KINDS } from "@/lib/domain/adversary-effects/types";
import { parseCountdownLabel } from "@/lib/domain/countdowns/labels";
import { RuleError } from "@/lib/errors/app-error";
import { checkDraft, fixMessage } from "@/lib/homebrew/editor/check";
import { defaultValue, formGaps, rootNode, variantsOf } from "@/lib/homebrew/editor/form";
import { summarizeUse } from "@/lib/homebrew/editor/summary";
import { ADVERSARIES } from "@/lib/srd/adversaries";

const byId = (id: string) => ADVERSARIES.find((a) => a.id === id)!;
const ref = (name: string) => ({ t: "ref", name }) as const;

describe("the attack modifier: a number or dice", () => {
  it.each([
    [3, 3],
    [-10, -10],
    ["3", 3],
    [" +3 ", 3],
    ["−1", -1],
    ["+2d4", "+2d4"],
    ["2d4", "+2d4"],
    ["d6", "+1d6"],
    ["10D20", "+10d20"],
  ])("%j is stored as %j", (typed, stored) => {
    expect(readAttackModifier(typed)).toBe(stored);
  });

  it.each([21, -11, 1.5, Number.NaN, "", "+", "21", "2d", "0d6", "11d6", "999d6", "2d7", "2d100", "-2d4", "2d4+1", "2d4 phy", "99999999d6", "1e3", "two"])("refuses %j", (typed) => {
    expect(readAttackModifier(typed)).toBeNull();
    const bear = fromSrd(byId("bear"));
    expect(() => validateCustom({ ...bear, attack: { ...bear.attack, modifier: typed } })).toThrow(RuleError);
  });

  it("what is stored is what the roller reads", () => {
    expect(parseAttackModifier(readAttackModifier("2D4")!)).toEqual({ flat: 0, dice: { count: 2, sides: 4 } });
  });
});

describe("the countdown: a number or a label", () => {
  it.each([
    [5, 5],
    ["5", 5],
    ["Countdown (5)", 5],
    ["Countdown", "Countdown"],
    ["  Countdown  (Loop 1d6) ", "Countdown (Loop 1d6)"],
    ["Long-Term Countdown (8)", "Long-Term Countdown (8)"],
    ["Doom Countdown (1d6+1)", "Doom Countdown (1d6+1)"],
  ])("%j is stored as %j", (typed, stored) => {
    expect(readCountdown(typed)).toBe(stored);
  });

  it.each([0, 101, 2.5, "", "0", "Loop", "Countdown (0)", "Countdown (Loop 999)", "Countdown (99d6)", "Countdown (9999999d6)", "Countdown (1d7)", "Countdown (1d6+999)", "Countdown (soon)", `${"x".repeat(60)} Countdown (6)`])("refuses %j", (typed) => {
    expect(readCountdown(typed)).toBeNull();
    const bear = fromSrd(byId("bear"));
    expect(() => validateCustom({ ...bear, features: [{ ...bear.features[0]!, countdown: typed }] })).toThrow(RuleError);
  });
});

describe("a copy of every SRD adversary", () => {
  it("keeps the printed attack bonus and countdowns, and validates unchanged", () => {
    expect(ADVERSARIES).toHaveLength(267);
    for (const def of ADVERSARIES) {
      const { basedOn, ...copy } = fromSrd(def);
      expect(basedOn).toBe(def.id);
      const { effects, ...checked } = validateCustom(copy);
      expect(effects === copy.effects, def.id).toBe(true);
      expect([checked.attack.name, checked.attack.modifier], def.id).toEqual([def.attack.name.trim(), def.attack.modifier]);
      expect(checked.features, def.id).toEqual(copy.features);
      copy.features.forEach((f, i) => {
        const printed = def.features[i]!;
        expect([f.text, typeof f.countdown === "number" ? `Countdown (${f.countdown})` : f.countdown], def.id).toEqual([printed.text, printed.countdown]);
        // A label with a start still names one the server can build.
        if (typeof f.countdown === "string" && f.countdown !== "Countdown") expect(parseCountdownLabel(f.countdown), def.id).not.toBeNull();
      });
    }
    expect(fromSrd(byId("outer-realms-abomination")).attack).toMatchObject({ modifier: "+2d4", name: "Massive Pseudopod" });
  });

  it("opens as forms with no part missing and saves back equal; every effect has its feature", () => {
    const problems: string[] = [];
    let entries = 0;
    for (const def of ADVERSARIES) {
      const { effects, features } = fromSrd(def);
      const links = linkEffects(features, effects);
      if (links === null) {
        problems.push(`${def.id}: unreadable`);
        continue;
      }
      if (links.some((l) => l.feature === null)) problems.push(`${def.id}: an effect without a feature`);
      if (effectsTextOf(links, features) !== effects) problems.push(`${def.id}: saved text differs`);
      const draft = links.map((l) => l.entry);
      entries += draft.length;
      for (const gap of formGaps(rootNode("adversary"), draft)) problems.push(`${def.id} ${gap.path}: ${gap.problem}`);
      const check = checkDraft("adversary", draft);
      if (!check.ok) problems.push(`${def.id}: ${check.issues.map((i) => fixMessage(draft, i)).join("; ")}`);
      for (const e of draft) for (const use of e.uses as unknown[]) if (/undefined/.test(summarizeUse(use))) problems.push(`${def.id}: use summary`);
    }
    expect(problems).toEqual([]);
    expect(entries).toBeGreaterThan(500);
  });
});

describe("the adversary-only parts have forms", () => {
  const kinds = (type: string) => (variantsOf(ref(type)) ?? []).map((v) => v.kind);
  it.each([
    ["AdversaryTrigger", ADVERSARY_TRIGGER_KINDS],
    ["AdversaryStep", ADVERSARY_STEP_KINDS],
    ["AdversaryModifier", ["horde", "minion", "relentless", "spotlightCostsFear", "directAttacks", "attackDamage", "conditionAura", "selfCondition", "mod"]],
    ["AdversaryCost", ["fear", "stress"]],
  ])("%s", (type, expected) => {
    expect(kinds(type)).toEqual(expect.arrayContaining([...expected]));
    for (const v of variantsOf(ref(type))!) expect(formGaps(v.node, defaultValue(v.node)), `${type} ${v.id}`).toEqual([]);
  });
});

describe("an effect follows its feature", () => {
  const bear = fromSrd(byId("bear"));
  const names = bear.features.map((f) => f.name);
  const link = () => linkEffects(bear.features, bear.effects)!;
  const stored = (text: string | undefined) => (JSON.parse(text ?? "[]") as { feature: string; uses: unknown[] }[]).map((e) => [e.feature, JSON.stringify(e.uses)]);

  it("a rename keeps it, under the new name, whatever name the typing passes through", () => {
    const renamed = bear.features.map((f, i) => (i === 0 ? { ...f, name: ` ${names[1]} II ` } : f));
    const before = stored(bear.effects);
    expect(stored(effectsTextOf(link(), renamed))).toEqual(before.map(([n, uses]) => [n === names[0] ? `${names[1]} II` : n, uses]));
  });

  it("a removed feature takes its effect with it; the others keep theirs", () => {
    const features = bear.features.slice(1);
    const text = effectsTextOf(unlinkFeature(link(), 0), features);
    expect(stored(text)).toEqual(stored(bear.effects).filter(([n]) => n !== names[0]));
    expect(effectsTextOf([], [])).toBeUndefined();
  });

  it("a move keeps each effect with its feature", () => {
    const features = [bear.features[1]!, bear.features[0]!, ...bear.features.slice(2)];
    expect(effectsTextOf(swapFeatures(link(), 0, 1), features)).toBe(bear.effects);
  });

  it("an effect no feature names is kept apart; unreadable text is null", () => {
    expect(linkEffects(bear.features.slice(1), bear.effects)!.filter((l) => l.feature === null).map((l) => l.entry.feature)).toEqual([names[0]]);
    expect(linkEffects(bear.features, "not json")).toBeNull();
    expect(linkEffects(bear.features, "{}")).toBeNull();
    expect(bookEffect("bear", ` ${names[0]} `)).toEqual(JSON.parse(bear.effects!)[0]);
    expect(bookEffect("bear", "Nothing")).toBeUndefined();
  });
});
