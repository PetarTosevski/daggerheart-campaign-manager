// One-line plain summaries for the effect editor (plan homebrew, tracer HB11): "Deal 1d8+1 magic damage to the
// targets", "Pay 1 Hope", "Mark 1 Stress (self)". Each use and each step shows one above its form, and the
// validation messages name parts by them. They read the draft loosely (a half-edited step still gets a line) and fall
// back to the step's kind in words. Shared with the phone (PH2). Pure: no React, no DOM, no descriptor.

import { humanize } from "./words";

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj | undefined => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const word = (v: unknown): string => (typeof v === "string" ? humanize(v).toLowerCase() : typeof v === "number" ? String(v) : "?");

/** "2d6+3", "(Proficiency)d8", "1d6+Spellcast". */
export function diceText(dice: unknown): string {
  const d = obj(dice);
  if (!d) return "?";
  const count = numberText(d.count);
  const sides = typeof d.sides === "number" ? d.sides : "?";
  const countText = /^\d+$/.test(count) ? count : `(${count})`;
  const plus = d.plus === undefined ? "" : signed(numberText(d.plus));
  return `${countText}d${sides}${plus}`;
}

const signed = (text: string) => (/^-/.test(text) ? text : `+${text}`);

/** A number source in words: "2", "your Spellcast", "the chosen number", "1d4". */
export function numberText(source: unknown): string {
  const s = obj(source);
  if (!s) return "?";
  switch (s.kind) {
    case "fixed":
      return typeof s.value === "number" ? String(s.value) : "?";
    case "trait":
      return `your ${word(s.trait)}`;
    case "spellcast":
      return "your Spellcast";
    case "proficiency":
      return "your Proficiency";
    case "level":
      return "your level";
    case "chosen":
      return `the chosen ${str(s.choice) ?? "number"}`;
    case "spent":
      return `the ${word(s.resource)} spent`;
    case "dice":
      return diceText(s.dice);
    case "cardTokens":
      return "the card's tokens";
    case "gmFear":
      return "the GM's Fear";
    case "rollTotal":
      return "the roll's total";
    case "triggerAmount":
      return "the trigger's amount";
    default:
      return typeof s.kind === "string" ? humanize(s.kind).toLowerCase() : "?";
  }
}

const RESOURCE: Readonly<Record<string, string>> = { hope: "Hope", stress: "Stress", hp: "HP", armor: "Armor Slot", tokens: "token", fear: "Fear" };

/** A cost in words: "1 Hope", "2 Stress", "a handful of gold", "1 Hope or 1 Stress". */
export function costText(cost: unknown): string {
  const c = obj(cost);
  if (!c) return "?";
  if (c.kind === "gold") return `${typeof c.handfuls === "number" ? c.handfuls : "?"} handful(s) of gold`;
  if (c.kind === "either") return list(c.options).map((option) => list(option).map(costText).join(" and ") || "nothing").join(" or ");
  const resource = typeof c.kind === "string" ? (RESOURCE[c.kind] ?? humanize(c.kind)) : "?";
  return `${numberText(c.amount)} ${resource}`;
}

const costsText = (costs: unknown) => list(costs).map(costText).join(", ");

const RECIPIENT: Readonly<Record<string, string>> = {
  self: "you",
  targets: "the targets",
  picked: "picked creatures",
  triggerSource: "the trigger's source",
  triggerSubject: "the trigger's subject",
  allies: "your allies",
  selfAndAllies: "you and your allies",
  chooser: "the chooser",
};

const whoText = (to: unknown) => (typeof to === "string" ? (RECIPIENT[to] ?? humanize(to).toLowerCase()) : "");
const onWho = (step: Obj) => (step.to === undefined ? "" : ` (${whoText(step.to)})`);

/** A use limit in words: "once per rest", "3 times per session". */
export function limitText(limit: unknown): string {
  const l = obj(limit);
  if (!l) return "";
  const times = typeof l.times === "number" ? l.times : 1;
  return `${times === 1 ? "once" : times === 2 ? "twice" : `${times} times`} per ${word(l.per)}`;
}

/** A duration in words ("until your next rest"). */
export function durationText(duration: unknown): string {
  switch (duration) {
    case "temporary":
      return "temporarily";
    case "rest":
      return "until your next rest";
    case "longRest":
      return "until your next long rest";
    case "session":
      return "for the session";
    case "scene":
      return "for the scene";
    case "hit":
      return "until hit";
    case "nextRoll":
      return "for the next roll";
    case "manual":
      return "until the GM ends it";
    case "permanent":
      return "permanently";
    default:
      return "";
  }
}

const conditionText = (ref: unknown): string => {
  const c = obj(ref);
  if (!c) return "a condition";
  if (c.kind === "standard") return word(c.condition);
  if (c.kind === "tag") return `“${str(c.tag) ?? "?"}”`;
  return "a condition";
};

const damageRollText = (roll: unknown): string => {
  const r = obj(roll);
  if (!r) return "?";
  switch (r.kind) {
    case "dice":
      return diceText(r.dice);
    case "weapon":
      return `${word(r.weapon)} weapon`;
    case "flat":
      return numberText(r.amount);
    case "standardAttack":
      return "standard attack";
    default:
      return typeof r.kind === "string" ? humanize(r.kind).toLowerCase() : "?";
  }
};

const nested = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** One step in one line. */
export function stepSummary(step: unknown): string {
  const s = obj(step);
  if (!s) return "An empty step";
  const gates = list(s.when).map(gateText);
  return gates.length > 0 ? `${stepLine(s)}, ${gates.join(" and ")}` : stepLine(s);
}

const GATES: Readonly<Record<string, string>> = {
  success: "on a success",
  failure: "on a failure",
  critical: "on a critical success",
  withHope: "with Hope",
  withFear: "with Fear",
  hit: "on a hit",
  miss: "on a miss",
  targetMarkedHp: "if the target marked HP",
  targetDefeated: "if the target is defeated",
  targetStressFull: "if the target's Stress is full",
};

/** A gate ("only when") in words: "on a success", "if option “Fire” was chosen". */
export function gateText(gate: unknown): string {
  if (typeof gate === "string") return GATES[gate] ?? humanize(gate).toLowerCase();
  const g = obj(gate);
  if (g?.kind === "chosen") return `if “${str(g.option) ?? "?"}” was chosen`;
  if (g?.kind === "targetHas") return `if the target is ${conditionText(g.condition)}`;
  return "when a check passes";
}

function stepLine(s: Obj): string {
  switch (s.kind) {
    case "damage":
      return `Deal ${damageRollText(s.roll)} ${s.type === "both" ? "physical and magic" : word(s.type)} damage${s.direct ? " (direct)" : ""} to ${whoText(s.to) || "?"}`;
    case "markHp":
      return `Mark ${numberText(s.amount)} HP${onWho(s)}`;
    case "markStress":
      return `Mark ${numberText(s.amount)} Stress${onWho(s)}`;
    case "markArmor":
      return `Mark ${numberText(s.amount)} Armor Slot${onWho(s)}`;
    case "clear":
      return `Clear ${numberText(s.amount)} ${s.track === "hp" ? "HP" : word(s.track)}${onWho(s)}`;
    case "hope":
      return `${s.change === "lose" ? "Lose" : "Gain"} ${numberText(s.amount)} Hope${onWho(s)}`;
    case "fear":
      return `The GM ${s.change === "lose" ? "loses" : "gains"} ${numberText(s.amount)} Fear`;
    case "pay":
      return `Pay ${costsText(s.costs) || "nothing"}`;
    case "optional":
      return `Optional: ${str(s.label) || "?"}${list(s.costs).length ? ` (${costsText(s.costs)})` : ""}, ${nested(list(s.steps).length, "step")}`;
    case "choose":
      return `Choose: ${str(s.label) || "?"} (${nested(list(s.options).length, "option")})`;
    case "save":
      return `${whoText(s.to) ? `${humanize(whoText(s.to))} make` : "Make"} a ${s.trait === undefined ? "" : `${word(s.trait)} `}reaction roll`;
    case "check":
      return `Roll ${diceText(s.dice)} and check it`;
    case "followUp":
      return `Follow up: ${nested(list(s.steps).length, "step")}`;
    case "condition":
      return `${humanize(conditionText(s.condition))} ${durationText(s.duration)}${onWho(s)}`.replace(/\s+/g, " ").trim();
    case "clearCondition":
      return `Clear ${s.all ? "every condition" : conditionText(s.condition)}${onWho(s)}`;
    case "effect":
      return `${str(s.label) || "A lasting effect"} ${durationText(s.duration)}${onWho(s)}`.replace(/\s+/g, " ").trim();
    case "modifyDamage":
      return `Change the damage: ${word(obj(s.change)?.kind)}`;
    case "modifyRoll":
      return `Change the roll: ${word(obj(s.change)?.kind)}`;
    case "reduceDamage":
      return `Reduce the damage by ${numberText(s.amount)}`;
    case "reduceSeverity":
      return `Reduce the severity by ${typeof s.steps === "number" ? s.steps : "?"}`;
    case "move":
      return `Move: ${word(s.mode)}${s.range === undefined ? "" : ` to ${word(s.range)} range`}`;
    case "tokens":
      return `Tokens: ${word(s.op)}${s.amount === undefined ? "" : ` ${numberText(s.amount)}`}`;
    case "manual":
      return `At the table: ${str(s.text) || "?"}`;
    case "area":
      return `Area: ${str(obj(s.area)?.label) || "?"}`;
    default:
      return typeof s.kind === "string" ? humanize(s.kind) : "A step";
  }
}

const ACTIVATION: Readonly<Record<string, string>> = { action: "Action", reaction: "Reaction", rider: "Rider", auto: "Automatic", passive: "Passive" };

/** One use in one line: "Action · 1 Hope · once per rest · 3 steps". */
export function summarizeUse(use: unknown): string {
  const u = obj(use);
  if (!u) return "An empty use";
  const kind = str(obj(u.activation)?.kind);
  const parts = [kind ? (ACTIVATION[kind] ?? humanize(kind)) : "?"];
  if (list(u.costs).length) parts.push(costsText(u.costs));
  if (u.limit !== undefined) parts.push(limitText(u.limit));
  parts.push(nested(list(u.steps).length, "step"));
  return parts.join(" · ");
}
