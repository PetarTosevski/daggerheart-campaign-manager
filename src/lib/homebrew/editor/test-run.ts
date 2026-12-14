// The effect editor's test run (plan homebrew, tracer HB14): before saving, the GM runs a draft through the same pure
// runner the table uses (cards: card-effects/run.ts, features: feature-effects/run.ts, adversaries:
// adversary-effects/run.ts) on sample creatures with sample dice the GM can set, and reads what the engine would do in
// words, plus the parts that stay with the GM (manual steps, moves and picks the table makes). Nothing is written.
//
// The runners are large: the web editor imports this module with a dynamic import() when the GM presses "Test run", so
// neither the page nor the editor's chunk carries them. Shared with the phone (PH2). Pure: no React, no DOM.
//
// The sample: a level 5 PC (you) with Hope 4 of 6, nothing marked, 3 card tokens, Proficiency 2, Spellcast 2, a d8+2
// physical melee weapon; one adversary target (Difficulty 12, 6 HP, thresholds 8 / 14) and one PC ally. An adversary
// effect runs as a tier 2 adversary with the spotlight and its Fear confirmed, against the PC. Every number choice takes
// its minimum, every `choose` step its first option(s), every optional step is taken. Upgrades are not applied (they
// need a sheet). These mirror HB2's dry run (effect-schema/dry-run.ts), which runs on save with fixed dice.

import type { AdversaryFeatureEffect } from "../../domain/adversary-effects/types";
import { run as runAdversary, type AdversaryPlanStep } from "../../domain/adversary-effects/run";
import { run as runCard, type ActorState } from "../../domain/card-effects/run";
import type { CardEffect } from "../../domain/card-effects/types";
import type { Combatant } from "../../domain/combat-actions/damage";
import { runFeature } from "../../domain/feature-effects/run";
import type { FeatureEffect } from "../../domain/feature-effects/types";
import { validateEffectValue } from "../effect-schema/validate";
import type { EffectKind } from "../effect-schema/types";
import { SAMPLE_DICE, sampleRng } from "./sample-dice";
import type { Draft } from "./state";
import { durationText } from "./summary";
import { humanize } from "./words";

const YOU = "sample-you";
const TARGET = "sample-target";
const ALLY = "sample-ally";
const ADVERSARY = "sample-adversary";
const ADVERSARY_ALLY = "sample-adversary-ally";

const NAMES: Readonly<Record<string, string>> = {
  [YOU]: "you",
  [TARGET]: "the target",
  [ALLY]: "your ally",
  [ADVERSARY]: "the adversary",
  [ADVERSARY_ALLY]: "an adversary ally",
};

const actor = (): ActorState => ({
  id: YOU,
  side: "pc",
  evasion: 10,
  thresholds: { major: 7, severe: 14 },
  hp: 0,
  hpMax: 6,
  stress: 0,
  stressMax: 6,
  armor: 0,
  armorMax: 3,
  defeated: false,
  conditions: [],
  hope: 4,
  hopeMax: 6,
  traits: { agility: 2, strength: 1, finesse: 1, instinct: 0, presence: 0, knowledge: 2 },
  spellcast: 2,
  proficiency: 2,
  level: 5,
  tier: 2,
  loadoutDomains: [],
  vaultDomains: [],
  armorWorn: true,
  activeCardEffects: [],
  cardTokens: 3,
  featureUses: [],
  weapons: { primary: { damage: "d8+2 phy", trait: "agility", damageType: "physical", range: "melee" } },
});

const adversary = (id: string): Combatant => ({ id, side: "adversary", difficulty: 12, thresholds: { major: 8, severe: 14 }, hp: 0, hpMax: 6, stress: 0, stressMax: 3, defeated: false, conditions: [] });

const pc = (id: string): Combatant => ({ id, side: "pc", evasion: 11, thresholds: { major: 6, severe: 12 }, hp: 0, hpMax: 6, stress: 0, stressMax: 6, armor: 0, armorMax: 3, defeated: false, conditions: [] });

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

/** The picks a use needs: numbers at their minimum, each `choose` step's first option(s), every `optional` step taken. */
function picksOf(use: Obj) {
  const choices: Record<string, number> = {};
  for (const c of Array.isArray(use.choices) ? use.choices : []) if (isObj(c) && typeof c.id === "string" && typeof c.min === "number") choices[c.id] = c.min;
  const options: Record<string, string[]> = {};
  const optionals: string[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (isObj(v)) {
      if (v.kind === "choose" && typeof v.id === "string" && Array.isArray(v.options)) {
        const count = isObj(v.count) && v.count.kind === "fixed" && typeof v.count.value === "number" ? Math.max(1, v.count.value) : 1;
        options[v.id] = v.options.slice(0, count).flatMap((o) => (isObj(o) && typeof o.id === "string" ? [o.id] : []));
      }
      if (v.kind === "optional" && typeof v.id === "string") optionals.push(v.id);
      Object.values(v).forEach(walk);
    }
  };
  walk(use.steps);
  return { choices, options, optionals };
}

/** One use's test run. */
export interface TestRunUse {
  useId: string;
  /** The use's name (an adversary's: "Feature: use"). */
  name: string;
  ok: boolean;
  /** What the engine would do, in order, in words. */
  lines: string[];
  /** What stays with the GM and the table: manual steps, moves, picks, rolls the engine asks for. */
  manual: string[];
  /** Why the runner refused (a requirement, a cost the sample cannot pay, a missing choice), when it did. */
  refusal?: string;
}

export type TestRunResult = { ok: true; uses: TestRunUse[] } | { ok: false; reason: string };

const REFUSALS: Readonly<Record<string, string>> = {
  noUse: "There is no such use.",
  requirement: "A requirement is not met by the sample character",
  exhausted: "The use is spent",
  cost: "The sample character cannot pay the cost",
  choice: "A choice is missing or out of range",
  targets: "The targets do not fit",
  spotlight: "The adversary needs the spotlight",
  confirmFear: "The GM must confirm the Fear",
};

const name = (id: string) => NAMES[id] ?? "a creature";
const names = (ids: readonly string[]) => (ids.length === 0 ? "no one" : ids.map(name).join(" and "));
const RESOURCE: Readonly<Record<string, string>> = { hope: "Hope", stress: "Stress", hp: "HP", armor: "Armor Slot", tokens: "token", fear: "Fear", gold: "handful of gold" };
const conditionWords = (c: unknown) => (isObj(c) ? (c.kind === "standard" ? humanize(String(c.condition)).toLowerCase() : `“${String(c.tag ?? c.label ?? "a condition")}”`) : "a condition");
const diceWords = (dice: readonly { value: number; sides: number; dropped?: boolean }[]) => dice.filter((d) => !d.dropped).map((d) => `${d.value} on a d${d.sides}`).join(", ");

/** One plan step in words, and whether the GM or the table does it. */
export function planStepText(step: AdversaryPlanStep): { text: string; manual: boolean } {
  const s = step as unknown as Obj & { kind: string };
  const auto = (text: string) => ({ text, manual: false });
  switch (step.kind) {
    case "pay":
      return auto(step.costs.length === 0 ? "Pays nothing" : `${step.paid ? "Pays" : "Would pay"} ${step.costs.map((c) => `${c.amount} ${RESOURCE[c.resource] ?? c.resource}`).join(", ")}${step.payerId && step.payerId !== YOU ? ` (${name(step.payerId)})` : ""}`);
    case "roll": {
      const r = step.roll;
      const hopeFear = r.hope || r.fear ? ` (Hope ${r.hope}, Fear ${r.fear})` : "";
      return auto(`Rolls ${r.record.total}${hopeFear}: ${r.critical ? "a critical success" : r.success ? "a success" : "a failure"}${r.withHope ? " with Hope" : r.withFear ? " with Fear" : ""}`);
    }
    case "hits":
      return auto(step.results.length === 0 ? "No targets to hit" : step.results.map((h) => `${humanize(name(h.id))}: ${h.hit ? "hit" : "miss"}`).join("; "));
    case "damageRoll":
      return auto(`Damage dice: ${diceWords(step.record.dice) || "none"}, total ${step.record.total} ${step.type === "both" ? "physical and magic" : step.type}`);
    case "damage":
      return auto(`${humanize(name(step.result.targetId))} takes ${step.result.taken} damage (${step.result.severity}), marking ${step.result.hpMarked} HP`);
    case "pcDamage":
      return auto(`${humanize(name(step.targetId))} would take ${step.amount} ${step.type === "both" ? "physical and magic" : step.type} damage${step.direct ? " (direct)" : ""}; Armor and thresholds are theirs to apply`);
    case "mark":
      return auto(`${humanize(name(step.targetId))} marks ${step.amount} ${RESOURCE[step.track] ?? step.track}`);
    case "clear":
      return auto(`${humanize(name(step.targetId))} clears ${step.amount} ${RESOURCE[step.track] ?? step.track}`);
    case "hope":
      return auto(`${humanize(name(step.targetId))} ${step.delta >= 0 ? "gains" : "loses"} ${Math.abs(step.delta)} Hope`);
    case "fear":
      return auto(`The GM ${step.delta >= 0 ? "gains" : "loses"} ${Math.abs(step.delta)} Fear`);
    case "condition":
      return auto(`${humanize(name(step.targetId))} becomes ${conditionWords(step.condition)} ${durationText(step.duration)}`.trim());
    case "clearCondition":
      return auto(`${humanize(name(step.targetId))} is no longer ${conditionWords(step.condition)}`);
    case "effect":
      return auto(`${humanize(name(step.targetId))} gains “${step.label}” ${durationText(step.duration)}`.trim());
    case "tokens":
      return auto(`Tokens: ${step.before} -> ${step.after}`);
    case "creatureTokens":
      return auto(`${humanize(name(step.targetId))}'s ${step.name} tokens: ${step.before} -> ${step.after}`);
    case "save":
      return auto(`${humanize(name(step.targetId))} ${step.autoFail ? "fails a reaction roll without rolling" : `rolls ${step.record.total} against ${step.difficulty}: ${step.success ? "succeeds" : "fails"}`}`);
    case "check":
      return auto(`Check: ${step.dice.join(", ")} = ${step.total}, ${step.passed ? "passes" : "fails"}${step.label ? ` (${step.label})` : ""}`);
    case "area":
      return auto(`An area appears: ${step.area.label}`);
    case "help":
      return auto(`${humanize(name(step.targetId))} gets a d${step.die} advantage die on their next action roll`);
    case "resource":
      return auto(`${humanize(name(step.targetId))}'s ${step.resource}: ${step.before} -> ${step.after}`);
    case "defeat":
      return auto(`${humanize(name(step.targetId))} is defeated`);
    case "exhaust":
      return auto("The use is spent until it refreshes");
    case "toVault":
      return auto(step.permanent ? "The card goes to the vault for good" : "The card goes to the vault");
    case "endEffect":
      return auto(`Ends ${step.own ? "this effect" : "an effect"} on ${name(step.targetId)}`);
    case "delegate":
      return step.done ? auto(step.summary ?? `Runs ${step.feature}`) : { text: `The server runs ${step.feature} for ${names(step.targetIds)}`, manual: false };
    case "prompt":
      return { text: step.text || `${humanize(step.prompt)} at the table`, manual: true };
    case "fold":
      return { text: `When it applies, changes ${s.step && isObj(s.step) ? humanize(String(s.step.kind)).toLowerCase() : "another roll or damage"}${step.amount === undefined ? "" : ` by ${step.amount === "any" ? "any amount" : step.amount}`} for ${names(step.targetIds)}`, manual: false };
    case "inventory":
    case "setStance":
    case "forcedAttack":
    case "changeForm":
    case "heldReroll":
    case "minionOffer":
      return auto(`${humanize(step.kind)}${"targetId" in step && typeof step.targetId === "string" ? ` (${name(step.targetId)})` : ""}`);
    case "summon":
      return { text: `Summons ${step.count} ${step.label}`, manual: true };
    case "countdown":
      return { text: `Countdown “${step.label}”: ${step.op}`, manual: true };
    case "spotlight":
      return { text: `Spotlight: ${step.who}`, manual: true };
    default:
      return auto(humanize(String(s.kind)));
  }
}

function describe(useId: string, useName: string, result: { ok: true; steps: readonly AdversaryPlanStep[] } | { ok: false; reason: string; detail: string }): TestRunUse {
  if (!result.ok) return { useId, name: useName, ok: false, lines: [], manual: [], refusal: `${REFUSALS[result.reason] ?? humanize(result.reason)}: ${result.detail}` };
  const lines: string[] = [];
  const manual: string[] = [];
  for (const step of result.steps) {
    const { text, manual: byHand } = planStepText(step);
    (byHand ? manual : lines).push(text);
  }
  return { useId, name: useName, ok: true, lines, manual };
}

const errorUse = (useId: string, useName: string, error: unknown): TestRunUse => ({ useId, name: useName, ok: false, lines: [], manual: [], refusal: `The engine stopped: ${error instanceof Error ? error.message : String(error)}` });

/**
 * Runs a draft once per use (or only `useId`) with the sample creatures and `dice`. A draft the validator refuses is not
 * run (`ok: false` with the first message): fix it first. Never throws.
 */
export function testRun(kind: EffectKind, draft: Draft, options: { dice?: readonly number[]; useId?: string } = {}): TestRunResult {
  const checked = validateEffectValue(kind, draft);
  if (!checked.ok) return { ok: false, reason: `Fix the effect first: ${checked.issues[0]?.message ?? "it is not valid."}` };
  const dice = options.dice ?? SAMPLE_DICE;
  const wanted = (id: string) => options.useId === undefined || options.useId === id;
  if (kind === "adversary") {
    const uses: TestRunUse[] = [];
    for (const effect of checked.value as readonly AdversaryFeatureEffect[]) {
      for (const use of effect.uses) {
        if (!wanted(use.id)) continue;
        const label = `${effect.feature}${effect.uses.length > 1 ? `: ${use.id}` : ""}`;
        try {
          const { options: picked } = picksOf(use as unknown as Obj);
          const target = pc(TARGET);
          const result = runAdversary(effect, {
            adversaryId: effect.adversaryId,
            self: adversary(ADVERSARY),
            attack: { name: "Claws", modifier: 2, range: "melee", damage: "1d8+2 phy" },
            tier: 2,
            gmFear: 3,
            spotlit: true,
            fearConfirmed: true,
            useId: use.id,
            targets: [target],
            picked: [target],
            allies: [adversary(ADVERSARY_ALLY)],
            options: picked,
            rng: sampleRng(dice),
          });
          uses.push(describe(use.id, label, result.ok ? { ok: true, steps: result.plan.steps } : result));
        } catch (error) {
          uses.push(errorUse(use.id, label, error));
        }
      }
    }
    return { ok: true, uses };
  }
  const effect = checked.value as CardEffect | FeatureEffect;
  const uses = effect.uses.filter((u) => wanted(u.id)).map((use): TestRunUse => {
    try {
      const { choices, options: picked, optionals } = picksOf(use as unknown as Obj);
      const target = adversary(TARGET);
      const context = { actor: actor(), gmFear: 3, rng: sampleRng(dice), targets: [target], picked: [target], allies: [pc(ALLY)], choices, options: picked, optionals };
      const result = kind === "feature" ? runFeature(effect as FeatureEffect, use.id, context) : runCard(effect as CardEffect, { ...context, useId: use.id });
      return describe(use.id, use.name, result.ok ? { ok: true, steps: result.plan.steps } : result);
    } catch (error) {
      return errorUse(use.id, use.name, error);
    }
  });
  return { ok: true, uses };
}
