// @vitest-environment node
// Plan homebrew, tracer HB2: the effect descriptor is generated from the vocabulary's types and covers all of it. Fails
// when src/lib/domain/{card,feature,adversary}-effects/types.ts change without `node scripts/srd/gen-effect-schema.mjs`.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { ADVERSARY_STEP_KINDS, ADVERSARY_TRIGGER_KINDS, type AdversaryFeatureUse } from "@/lib/domain/adversary-effects/types";
import { STEP_KINDS, type CardUse, type Upgrade, type UpgradePatch } from "@/lib/domain/card-effects/types";
import type { FeatureEffect } from "@/lib/domain/feature-effects/types";
import { EFFECT_DESCRIPTOR } from "@/lib/homebrew/effect-schema/descriptor";
import type { DescriptorNode } from "@/lib/homebrew/effect-schema/types";

import { buildDescriptor, OUT, serialize } from "../../../scripts/srd/gen-effect-schema.mjs";

/** Every key of T, checked by the compiler in both directions: a field added to the type fails this file's typecheck. */
const keysOf = <T>() => <const K extends readonly (keyof T)[]>(keys: K & ([keyof T] extends [K[number]] ? unknown : never)) => keys;

const CARD_USE_KEYS = keysOf<CardUse>()(["id", "name", "activation", "requires", "limit", "choices", "costs", "roll", "targets", "mods", "steps", "exclusive", "holdLimit", "actor", "rolledBy", "paidBy"]);
const UPGRADE_KEYS = keysOf<Upgrade>()(["when", "useId", "patch", "note"]);
const PATCH_KEYS = keysOf<UpgradePatch>()(["limitTimes", "dieSides", "diceCount", "range", "extraSteps", "chooseId", "extraOptions"]);
const ADVERSARY_USE_KEYS = keysOf<AdversaryFeatureUse>()(["id", "activation", "needsSpotlight", "requires", "limit", "costs", "roll", "targets", "groupAttack", "exclusive", "modifiers", "steps"]);
const FEATURE_KEYS = keysOf<FeatureEffect>()(["featureId", "source", "owner", "card", "uses", "upgrades"]);

const def = (name: string): DescriptorNode => {
  const node = EFFECT_DESCRIPTOR.defs[name];
  if (!node) throw new Error(`no ${name}`);
  return node;
};
const fieldsOf = (name: string) => {
  const node = def(name);
  if (node.t !== "object") throw new Error(`${name} is not an object`);
  return Object.keys(node.fields).sort();
};

/** The `kind` literals of a union def, nested unions and refs followed. */
function kindsOf(node: DescriptorNode, out = new Set<string>()): Set<string> {
  const n = node.t === "ref" ? def(node.name) : node;
  if (n.t === "union") for (const m of n.members) kindsOf(m.type, out);
  if (n.t === "object" && n.fields.kind?.type.t === "lit") out.add(String(n.fields.kind.type.value));
  return out;
}

describe("the effect descriptor", () => {
  it("is what the generator writes from today's types.ts (regenerate on a change)", () => {
    expect(readFileSync(OUT, "utf8")).toBe(serialize(buildDescriptor()));
  }, 30_000);

  it("roots the three kinds at their entry types", () => {
    expect(EFFECT_DESCRIPTOR.roots).toEqual({
      card: { t: "ref", name: "CardEffect" },
      feature: { t: "ref", name: "FeatureEffect" },
      adversary: { t: "array", of: { t: "ref", name: "AdversaryFeatureEffect" } },
    });
  });

  it("has every field of CardUse, Upgrade, UpgradePatch, AdversaryFeatureUse and FeatureEffect", () => {
    expect(fieldsOf("CardUse")).toEqual([...CARD_USE_KEYS].sort());
    expect(fieldsOf("Upgrade")).toEqual([...UPGRADE_KEYS].sort());
    expect(fieldsOf("UpgradePatch")).toEqual([...PATCH_KEYS].sort());
    expect(fieldsOf("AdversaryFeatureUse")).toEqual([...ADVERSARY_USE_KEYS].sort());
    expect(fieldsOf("FeatureEffect")).toEqual([...FEATURE_KEYS].sort());
  });

  it("has every step kind of Step and AdversaryStep and every adversary trigger kind", () => {
    expect([...kindsOf(def("Step"))].sort()).toEqual([...STEP_KINDS].sort());
    expect([...kindsOf(def("AdversaryStep"))].sort()).toEqual([...ADVERSARY_STEP_KINDS].sort());
    expect([...kindsOf(def("AdversaryTrigger"))].sort()).toEqual([...ADVERSARY_TRIGGER_KINDS].sort());
  });

  it("keeps the printed comments as field and member docs", () => {
    const upgrade = def("Upgrade");
    expect(upgrade.t === "object" && upgrade.fields.useId.doc).toMatch(/The use it changes/);
    const gate = def("Gate");
    expect(gate.t === "union" && gate.members.find((m) => m.type.t === "lit" && m.type.value === "hit")?.doc).toMatch(/Difficulty/);
  });
});
