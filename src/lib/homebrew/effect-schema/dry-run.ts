// The dry run of a homebrew effect (plan homebrew, tracer HB2; risk "User-authored effects"): every use of a valid entry
// runs once through the pure runner (cards: card-effects/run.ts, features: feature-effects/run.ts, adversaries:
// adversary-effects/run.ts) on a fixture actor, one target and one ally, with fixed dice. A save shows the GM what each
// use would do, or why it cannot run. Never throws: a runner error comes back as `reason: "error"`.
//
// The fixture: a level 5 PC with Hope 4 of 6, no Stress, HP or Armor marked, 3 card tokens, Proficiency 2, Spellcast 2,
// a d8+2 physical melee weapon; a Difficulty 12 adversary target with 6 HP; a PC ally. An adversary runs as a tier 2
// adversary with the spotlight, 3 Fear spent on confirmation, against the PC. Every `choices` number takes its minimum,
// every `choose` step its first option(s). Dice cycle through fixed values (never equal Hope and Fear dice in a row).
// Upgrades are not applied (they need a sheet).

import type { AdversaryFeatureEffect } from "../../domain/adversary-effects/types";
import { run as runAdversary, type AdversaryPlanStep } from "../../domain/adversary-effects/run";
import { run as runCard, type ActorState, type PlanStep } from "../../domain/card-effects/run";
import type { CardEffect, CardUse } from "../../domain/card-effects/types";
import type { Combatant } from "../../domain/combat-actions/damage";
import type { Rng } from "../../domain/dice/index";
import { runFeature } from "../../domain/feature-effects/run";
import type { FeatureEffect } from "../../domain/feature-effects/types";
import type { EffectKind } from "./types";
import type { EffectValue } from "./validate";

export type DryRunUse =
  | { feature?: string; useId: string; ok: true; steps: readonly (PlanStep | AdversaryPlanStep)[] }
  | { feature?: string; useId: string; ok: false; reason: string; detail: string };

/**
 * The dice: 6, 5, 3, 2, 4, 1, 5, 3, again, folded into the die's size. The first duality roll is 6 / 5 (11 with Hope, so
 * the fixture's Spellcast 2 or Agility 2 hits Difficulty 12); two d12s in a row never tie (no critical).
 */
export function fixedRng(): Rng {
  const cycle = [6, 5, 3, 2, 4, 1, 5, 3];
  let i = 0;
  return (sides: number) => ((cycle[i++ % cycle.length] - 1) % sides) + 1;
}

const actor = (): ActorState => ({
  id: "dry-run-pc",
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

const adversary = (id: string): Combatant => ({
  id,
  side: "adversary",
  difficulty: 12,
  thresholds: { major: 8, severe: 14 },
  hp: 0,
  hpMax: 6,
  stress: 0,
  stressMax: 3,
  defeated: false,
  conditions: [],
});

const pc = (id: string): Combatant => ({
  id,
  side: "pc",
  evasion: 11,
  thresholds: { major: 6, severe: 12 },
  hp: 0,
  hpMax: 6,
  stress: 0,
  stressMax: 6,
  armor: 0,
  armorMax: 3,
  defeated: false,
  conditions: [],
});

/** The picks a use needs: each `choices` number at its minimum, each `choose` step's first option(s). */
function picksOf(use: { choices?: CardUse["choices"]; steps: readonly unknown[] }) {
  const choices: Record<string, number> = {};
  for (const c of use.choices ?? []) choices[c.id] = c.min;
  const options: Record<string, string[]> = {};
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      const o = v as { kind?: unknown; id?: unknown; options?: unknown; count?: { kind?: unknown; value?: unknown } };
      if (o.kind === "choose" && typeof o.id === "string" && Array.isArray(o.options)) {
        const count = o.count?.kind === "fixed" && typeof o.count.value === "number" ? Math.max(1, o.count.value) : 1;
        options[o.id] = o.options.slice(0, count).map((option: { id: string }) => option.id);
      }
      Object.values(o).forEach(walk);
    }
  };
  walk(use.steps);
  return { choices, options };
}

const errorUse = (useId: string, error: unknown, feature?: string): DryRunUse => ({
  ...(feature === undefined ? {} : { feature }),
  useId,
  ok: false,
  reason: "error",
  detail: error instanceof Error ? error.message : String(error),
});

function dryRunCard(effect: CardEffect | FeatureEffect, feature: boolean): DryRunUse[] {
  return effect.uses.map((use): DryRunUse => {
    try {
      const { choices, options } = picksOf(use);
      const target = adversary("dry-run-target");
      const context = { actor: actor(), gmFear: 3, rng: fixedRng(), targets: [target], picked: [target], allies: [pc("dry-run-ally")], choices, options };
      const result = feature ? runFeature(effect as FeatureEffect, use.id, context) : runCard(effect as CardEffect, { ...context, useId: use.id });
      return result.ok ? { useId: use.id, ok: true, steps: result.plan.steps } : { useId: use.id, ok: false, reason: result.reason, detail: result.detail };
    } catch (error) {
      return errorUse(use.id, error);
    }
  });
}

function dryRunAdversary(effects: readonly AdversaryFeatureEffect[]): DryRunUse[] {
  return effects.flatMap((effect) =>
    effect.uses.map((use): DryRunUse => {
      try {
        const { options } = picksOf(use);
        const target = pc("dry-run-target");
        const result = runAdversary(effect, {
          adversaryId: effect.adversaryId,
          self: adversary("dry-run-adversary"),
          attack: { name: "Claws", modifier: 2, range: "melee", damage: "1d8+2 phy" },
          tier: 2,
          gmFear: 3,
          spotlit: true,
          fearConfirmed: true,
          useId: use.id,
          targets: [target],
          picked: [target],
          allies: [adversary("dry-run-ally")],
          options,
          rng: fixedRng(),
        });
        return result.ok
          ? { feature: effect.feature, useId: use.id, ok: true, steps: result.plan.steps }
          : { feature: effect.feature, useId: use.id, ok: false, reason: result.reason, detail: result.detail };
      } catch (error) {
        return errorUse(use.id, error, effect.feature);
      }
    }),
  );
}

/**
 * Runs every use of a valid entry (`validateEffect`'s value) once. Each use comes back with its plan's steps, or the
 * runner's refusal (`noUse`, `requirement`, `cost`, `choice`, `targets`, …) or `error` with the message. Never throws.
 */
export function dryRun<K extends EffectKind>(kind: K, entry: EffectValue[K]): DryRunUse[] {
  try {
    if (kind === "adversary") return dryRunAdversary(entry as EffectValue["adversary"]);
    return dryRunCard(entry as CardEffect | FeatureEffect, kind === "feature");
  } catch (error) {
    return [errorUse("", error)];
  }
}
