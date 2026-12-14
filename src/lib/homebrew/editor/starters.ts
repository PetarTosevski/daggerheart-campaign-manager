// Starting points for a new effect (plan homebrew, tracer HB14): the GM builds an effect from nothing by picking one of
// five shapes (an attack, a heal, a buff, a reaction, a passive) and editing it. Each is a small, valid use in the
// existing vocabulary that the runner can run (tests/unit/homebrew/editor-model-hb14.test.ts validates and test-runs
// every one, for cards and features). Shared with the phone (PH2). Pure: no React, no DOM, no descriptor.

import type { CardUse } from "../../domain/card-effects/types";
import type { FeatureSource } from "../../domain/feature-effects/types";
import { freshId, type Draft } from "./state";

export const STARTER_IDS = ["attack", "heal", "buff", "reaction", "passive"] as const;
export type StarterId = (typeof STARTER_IDS)[number];

export interface Starter {
  id: StarterId;
  label: string;
  /** What the starting use does, in words (shown under the picker). */
  help: string;
}

export const STARTERS: readonly Starter[] = [
  { id: "attack", label: "Attack", help: "A Spellcast Roll against one enemy within Far range; on a hit, Proficiency d8 magic damage." },
  { id: "heal", label: "Heal", help: "Spend a Hope: you or an ally within Close range clears a Hit Point." },
  { id: "buff", label: "Buff", help: "Spend a Hope: you or an ally within Close range gains +1 Evasion until the end of the scene." },
  { id: "reaction", label: "Reaction", help: "When you would take damage, mark a Stress to reduce its severity by one threshold." },
  { id: "passive", label: "Passive", help: "Always on: +1 to your Evasion." },
];

const one = { kind: "fixed", value: 1 } as const;

const USES: Readonly<Record<StarterId, CardUse>> = {
  attack: {
    id: "attack",
    name: "Attack",
    activation: { kind: "action" },
    roll: { kind: "spellcast", difficulty: { kind: "target" } },
    targets: { side: "enemy", range: "far", count: { kind: "one" } },
    steps: [{ kind: "damage", to: "targets", when: ["hit"], roll: { kind: "dice", dice: { count: { kind: "proficiency" }, sides: 8 } }, type: "magic" }],
  },
  heal: {
    id: "heal",
    name: "Heal",
    activation: { kind: "action" },
    costs: [{ kind: "hope", amount: one }],
    targets: { side: "selfOrAlly", range: "close", count: { kind: "one" } },
    steps: [{ kind: "clear", to: "targets", track: "hp", amount: one }],
  },
  buff: {
    id: "buff",
    name: "Buff",
    activation: { kind: "action" },
    costs: [{ kind: "hope", amount: one }],
    targets: { side: "selfOrAlly", range: "close", count: { kind: "one" } },
    steps: [{ kind: "effect", to: "targets", label: "Buff", mods: [{ kind: "stat", stat: "evasion", delta: one }], duration: "scene" }],
  },
  reaction: {
    id: "reaction",
    name: "Reaction",
    activation: { kind: "reaction", trigger: { kind: "whenYouWouldTakeDamage" } },
    costs: [{ kind: "stress", amount: one }],
    steps: [{ kind: "reduceSeverity", to: "self", steps: 1 }],
  },
  passive: {
    id: "passive",
    name: "Passive",
    activation: { kind: "passive" },
    mods: [{ kind: "stat", stat: "evasion", delta: one }],
    steps: [],
  },
};

/** A starting use, with an id no other id in `draft` uses (a second "Attack" becomes `attack-2`). */
export function starterUse(starter: StarterId, draft: Draft = null): CardUse {
  const use = structuredClone(USES[starter]) as CardUse;
  return { ...use, id: freshId(draft, use.id) };
}

/** What a new feature effect names: the feature's id, where it comes from and its owner (`FeatureEffect`). */
export interface FeatureHead {
  featureId: string;
  source: FeatureSource;
  owner: string;
}

/**
 * A new effect entry: a card's (`{cardId, uses}`) or a feature's (`{featureId, source, owner, uses}`), with no use, or
 * with the starting use `starter`.
 */
export function newEffect(head: { cardId: string } | FeatureHead, starter?: StarterId): Draft {
  return { ...head, uses: starter ? [starterUse(starter)] : [] };
}
