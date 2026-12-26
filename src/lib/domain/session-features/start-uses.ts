// Uses that trigger at the start of a session (plan homebrew HB22; user 2026-12-24: "if we can automate anything lets
// automate it"): which of a card's, feature's or item's uses they are, and whether one can run by itself. Pure and without
// any SRD list: bundled into Convex (convex/lib/sessionStartUses.ts runs them) and read by the feature editor's panel.
//
// A use runs by itself when nothing is left to decide. Dice are the server's; a pick with one possible answer is made
// here. It waits for its player when it has a cost, a choice (a number, an option, an optional part, a split), several
// characters to pick among, a roll of its own, damage, a condition only the table can judge, or a part the server does
// not write (a move, a map area, a change to another roll). Ranges are not measured: a session starts off the map, so
// the party counts as together (docs/tasks/TASK-HB22.md, open questions).
//
// ```ts
// for (const use of sessionStartUses(effect)) {
//   const plan = startPlan(use, me, allies);
//   if (plan.ok) run(effect, { ...context, targets: plan.targets, … });
//   else WAIT_TEXT[plan.reason];   // "it asks for a choice"
// }
// ```
import type { CardUse, NumberChoice, Requirement, Step, TargetSpec } from "../card-effects/types";

/** Why a session-start use waits for its player. */
export type WaitReason = "reaction" | "cost" | "choice" | "target" | "roll" | "damage" | "situation" | "table";

export const WAIT_TEXT: Readonly<Record<WaitReason, string>> = {
  reaction: "the player decides whether to use it",
  cost: "it has a cost",
  choice: "it asks for a choice",
  target: "it needs a pick among several characters",
  roll: "it asks for a roll",
  damage: "it deals damage",
  situation: "it has a condition only the table can judge",
  table: "it has a part for the map or the table",
};

/** Who and what the server picks for a use that runs by itself (character ids; `options` by `choose` step). */
export type StartPicks = { targets: readonly string[]; picked: readonly string[]; allies: readonly string[]; options: Record<string, readonly string[]> };
export type StartPlan = ({ ok: true } & StartPicks) | { ok: false; reason: WaitReason };

/** Whether a use triggers at the start of a session (a homebrew entry is data, so a malformed use reads as "no"). */
export function startsSession(use: CardUse | null | undefined): boolean {
  const activation = use?.activation;
  if (activation === undefined || !("trigger" in activation)) return false;
  return activation.trigger?.kind === "timing" && activation.trigger.at === "sessionStart";
}

/** An entry's uses that trigger at the start of a session, in order. */
export function sessionStartUses(effect: { readonly uses: readonly CardUse[] }): CardUse[] {
  return effect.uses.filter(startsSession);
}

/** Steps the server writes on a sheet or the GM's Fear by itself; any other kind waits for the table. */
const RUNS: ReadonlySet<Step["kind"]> = new Set<Step["kind"]>([
  "markHp", "markStress", "markArmor", "clear", "hope", "fear", "condition", "clearCondition", "effect", "tokens", "toVault",
  "manual", "delegate", "resource", "inventory", "exhaust", "downtime",
]);

/** A number the player can't really pick: one value only. */
const oneValue = (c: NumberChoice) => c.values?.length === 1 || (c.max?.kind === "fixed" && c.max.value <= c.min);

const judged = (r: Requirement) => r.kind === "situation" && r.check === undefined;

/** The characters a pick takes when it has one answer, else why it waits. */
function picksOf(spec: TargetSpec, self: string, allies: readonly string[]): readonly string[] | WaitReason {
  if (spec.companion || spec.companionRange || spec.among !== undefined || spec.points !== undefined || spec.excludeSubject) return "table";
  if (spec.area !== undefined && spec.area !== "aroundSelf") return "table";
  if (spec.side === "self") return [self];
  if (spec.side !== "ally" && spec.side !== "selfOrAlly") return "table";
  const pool = spec.side === "ally" || spec.excludeSelf ? allies : [self, ...allies];
  const { count } = spec;
  if (count.kind === "all") return pool;
  if (count.kind === "upTo" && count.rolledFirst) return "roll";
  if (pool.length > 1 || (count.kind !== "one" && (count.min ?? 0) > pool.length)) return "target";
  return pool;
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** Whether `use` of character `self` runs by itself with `allies` (the other active characters), and with whom. */
export function startPlan(use: CardUse, self: string, allies: readonly string[]): StartPlan {
  const wait = (reason: WaitReason): StartPlan => ({ ok: false, reason });
  if (use.activation.kind !== "auto") return wait("reaction");
  if ((use.costs ?? []).length > 0) return wait("cost");
  if (use.roll !== undefined || use.rolledBy !== undefined) return wait("roll");
  if (use.actor === "companion") return wait("table");
  if ((use.choices ?? []).some((c) => !oneValue(c))) return wait("choice");
  if ((use.requires ?? []).some(judged)) return wait("situation");

  let targets: readonly string[] = [];
  if (use.targets !== undefined) {
    if (use.targets.side === "trigger") return wait("table");
    const found = picksOf(use.targets as TargetSpec, self, allies);
    if (typeof found === "string") return wait(found);
    targets = found;
  }

  // One run has one `picked` and one `allies` list: steps that need different ones wait.
  const named: { picked: readonly string[] | null; allies: readonly string[] | null } = { picked: null, allies: null };
  const options: Record<string, readonly string[]> = {};

  const recipients = (step: Extract<Step, { to: unknown }>): WaitReason | null => {
    switch (step.to) {
      case "self":
      case "targets":
        return null;
      case "picked": {
        if (step.pick === undefined) return "target";
        const found = picksOf(step.pick, self, allies);
        if (typeof found === "string") return found;
        if (named.picked !== null && !sameIds(named.picked, found)) return "target";
        named.picked = found;
        return null;
      }
      case "allies":
      case "selfAndAllies": {
        const found = step.pick === undefined ? allies : picksOf(step.pick, self, allies);
        if (typeof found === "string") return found;
        const others = found.filter((id) => id !== self);
        if (named.allies !== null && !sameIds(named.allies, others)) return "target";
        named.allies = others;
        return null;
      }
      default:
        return "table";
    }
  };

  const walk = (steps: readonly Step[]): WaitReason | null => {
    for (const step of steps) {
      const reason = check(step);
      if (reason !== null) return reason;
    }
    return null;
  };

  const check = (step: Step): WaitReason | null => {
    if ((step.when ?? []).some((g) => typeof g === "object" && g.kind === "requires" && judged(g.requirement))) return "situation";
    switch (step.kind) {
      case "pay":
        return "cost";
      case "optional":
        return (step.costs ?? []).length > 0 ? "cost" : "choice";
      case "choose": {
        const only = step.options.length === 1 && step.by === undefined ? step.options[0] : undefined;
        if (only === undefined) return "choice";
        options[step.id] = [only.id];
        return walk(only.steps);
      }
      case "save":
        return "roll";
      case "followUp":
        return "target";
      case "damage":
        return "damage";
      case "check":
        return walk([...step.then, ...step.otherwise, ...(step.table ?? []).flatMap((row) => row.steps)]);
      default:
        break;
    }
    if (!RUNS.has(step.kind)) return "table";
    if ("distribution" in step && step.distribution === "split") return "choice";
    if (step.kind === "markHp" && step.reduceWith !== undefined) return "choice";
    if (step.kind === "delegate" && step.params?.choiceFrom !== undefined) return "choice";
    if (step.kind === "tokens" && (step.holder === "recipient" || step.name !== undefined)) return "table";
    if (step.kind === "inventory" && step.op !== "giveGold" && step.op !== "giveItem") return "table";
    if (step.kind === "downtime" && (step.op !== "extraMove" || step.at !== "nextRest")) return "table";
    const who = recipients(step);
    if (who !== null) return who;
    return (step.kind === "markArmor" || step.kind === "hope") && step.ifUnable !== undefined ? walk(step.ifUnable) : null;
  };

  const reason = walk(use.steps);
  if (reason !== null) return wait(reason);
  return { ok: true, targets, picked: named.picked ?? [], allies: named.allies ?? [], options };
}

/**
 * A use the session start runs by itself: nobody uses it by hand (the drawer and the hand offer no button), so a direct
 * call is refused too. Luckbringer without this would give the party Hope at any time.
 */
export function runsAtSessionStart(use: CardUse): boolean {
  return startsSession(use) && offeredActivation(use) !== "action";
}

/**
 * How the drawer and the hand offer a use: one that waits for its player at the start of a session is an action (they start
 * it), any other keeps its own activation. Party of three or more; a pick that a smaller party leaves no choice in may have run.
 */
export function offeredActivation(use: CardUse): CardUse["activation"]["kind"] {
  return startsSession(use) && !startPlan(use, "self", ["ally-1", "ally-2"]).ok ? "action" : use.activation.kind;
}

/** One line per session-start use of an entry, for the editor: whether it runs by itself or waits for the player. */
export function startUseLines(effect: { readonly uses: readonly CardUse[] }): { useId: string; name: string; text: string }[] {
  return sessionStartUses(effect).map((use) => {
    const plan = startPlan(use, "self", ["ally-1", "ally-2"]);
    const text = plan.ok
      ? "runs by itself when the GM starts a session."
      : plan.reason === "target" && (startPlan(use, "self", ["ally-1"]).ok || startPlan(use, "self", []).ok)
        ? "runs by itself when only one character can be picked; otherwise it waits for the player."
        : `waits for the player: ${WAIT_TEXT[plan.reason]}.`;
    return { useId: use.id, name: use.name, text };
  });
}
