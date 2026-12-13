// The effect descriptor's node shapes (plan homebrew, tracer HB2). scripts/srd/gen-effect-schema.mjs writes
// ./descriptor.ts in this shape from the vocabulary's TypeScript types; ./validate.ts builds the zod validator from it and
// the Homebrew editor builds its forms from it. Pure types: no imports.

/** A literal value: a string, number or boolean literal type. */
export type DescriptorLiteral = string | number | boolean;

/** One member of a union, with the JSDoc comment written above it in types.ts. */
export interface DescriptorMember {
  type: DescriptorNode;
  doc?: string;
}

/** One field of an object, with its JSDoc comment. */
export interface DescriptorField {
  type: DescriptorNode;
  optional?: true;
  doc?: string;
}

export type DescriptorNode =
  | { t: "string" }
  | { t: "number" }
  | { t: "boolean" }
  | { t: "lit"; value: DescriptorLiteral }
  /** A union of literals without comments (`DieSides`, `Recipient`). */
  | { t: "enum"; values: readonly DescriptorLiteral[] }
  | { t: "union"; members: readonly DescriptorMember[] }
  | { t: "array"; of: DescriptorNode }
  | { t: "tuple"; of: readonly DescriptorNode[] }
  | { t: "object"; fields: Readonly<Record<string, DescriptorField>> }
  | { t: "record"; of: DescriptorNode }
  /** A named type alias or interface: `EffectDescriptor.defs[name]`. */
  | { t: "ref"; name: string };

/**
 * The homebrew effect kinds: a domain card's entry (`CardEffect`), a feature's entry (`FeatureEffect`), an adversary's
 * entries (`AdversaryFeatureEffect[]`, one per feature, as `adversaryEffects(id)` returns them).
 */
export const EFFECT_KINDS = ["card", "feature", "adversary"] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];

export interface EffectDescriptor {
  /** The root type of each kind: a ref to `CardEffect`, to `FeatureEffect`, an array of `AdversaryFeatureEffect`. */
  roots: Readonly<Record<EffectKind, DescriptorNode>>;
  /** Every named type the roots reach, by name. */
  defs: Readonly<Record<string, DescriptorNode>>;
}
