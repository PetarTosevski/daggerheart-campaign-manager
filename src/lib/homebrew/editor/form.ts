// The effect editor's forms, read from the generated descriptor (plan homebrew, tracer HB11): which fields an object
// has and what they are called, which variants a union offers ("Damage", "Mark Stress", "Fixed number", …), which
// variant a value is, and the starting value of a new field, step or condition. The web editor
// (src/components/homebrew/effect-editor) renders these; the phone (PH2) reuses them. Pure: no React, no DOM. The
// descriptor is large: import this module only where effects are edited (the Homebrew route, behind next/dynamic).

import { EFFECT_DESCRIPTOR } from "../effect-schema/descriptor";
import { formatPath, type Path } from "../effect-schema/issues";
import type { DescriptorLiteral, DescriptorNode, EffectKind } from "../effect-schema/types";
import { fieldHelp } from "./layout";
import { freshId } from "./state";
import { fieldLabel, humanize } from "./words";

/** The node a ref names, followed until it is not a ref. */
export function resolveNode(node: DescriptorNode): DescriptorNode {
  let n = node;
  while (n.t === "ref") {
    const def = EFFECT_DESCRIPTOR.defs[n.name];
    if (!def) throw new Error(`The effect descriptor has no type ${n.name}.`);
    n = def;
  }
  return n;
}

/** The descriptor node of an effect kind's whole entry. */
export const rootNode = (kind: EffectKind): DescriptorNode => EFFECT_DESCRIPTOR.roots[kind];

/** The name of the first named type a node is (`Step`, `DiceExpr`), if it is a ref. */
export const typeName = (node: DescriptorNode): string | undefined => (node.t === "ref" ? node.name : undefined);

// ------------------------------------------------------------------------------------------------ words

const DIE_FIELDS = new Set(["sides", "die", "dieSides"]);

/** The label of a literal value in a select (`"veryClose"` -> "Very close"; a die field's 8 -> "d8"). */
export function literalLabel(value: DescriptorLiteral, key?: string): string {
  if (typeof value === "number") return key !== undefined && DIE_FIELDS.has(key) ? `d${value}` : String(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return humanize(value);
}

/**
 * A plain help line from a type's JSDoc: plan bookkeeping (`NV4:`, `Plan lanes, V (widened):`, `SD0 (NV5, widened):`)
 * and backticks dropped, the first sentence kept, at most 160 characters. Empty when nothing is left.
 */
export function helpText(doc: string | undefined): string {
  if (!doc) return "";
  let text = doc.replace(/`/g, "").replace(/\s+/g, " ").trim();
  const prefix = /^(?:Plan lanes, [A-Z0-9]+(?: \([^)]*\))?|NV\d+[a-z]?(?: \([^)]*\))?|SD\d+(?: \([^)]*\))?|dcm-[\w.]+(?: \([^)]*\))?|[A-Z]{1,3}\d+[a-z]?)\s*[:,]\s*/;
  for (let i = 0; i < 4 && prefix.test(text); i++) text = text.replace(prefix, "");
  const sentence = /^(.+?[.!?])(?:\s|$)/.exec(text);
  text = sentence ? sentence[1] : text;
  return text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text;
}

// ------------------------------------------------------------------------------------------------ variants

/** One choice a union (or an enum) offers. `id` is stable for a select's value. */
export interface Variant {
  id: string;
  label: string;
  help: string;
  /** The member's node (a ref kept as written). */
  node: DescriptorNode;
  /** The literal for literal members, the `kind` for object members with one. */
  literal?: DescriptorLiteral;
  kind?: DescriptorLiteral;
  shape: "literal" | "string" | "number" | "boolean" | "list" | "object";
}

const kindOf = (node: DescriptorNode): DescriptorLiteral | undefined => {
  const r = resolveNode(node);
  if (r.t !== "object") return undefined;
  const kind = r.fields.kind?.type;
  return kind?.t === "lit" ? kind.value : undefined;
};

const variantCache = new Map<DescriptorNode, Map<string, readonly Variant[]>>();

/** The variants of a union or enum node (refs followed, nested unions flattened); `null` for any other node. */
export function variantsOf(node: DescriptorNode, key?: string): readonly Variant[] | null {
  const r = resolveNode(node);
  if (r.t !== "union" && r.t !== "enum") return null;
  const byKey = variantCache.get(r) ?? new Map<string, readonly Variant[]>();
  variantCache.set(r, byKey);
  const cacheKey = key !== undefined && DIE_FIELDS.has(key) ? key : "";
  const cached = byKey.get(cacheKey);
  if (cached) return cached;
  const out: Variant[] = [];
  const seen = new Set<string>();
  const push = (v: Variant) => {
    if (v.shape === "literal" && seen.has(v.id)) return;
    let id = v.id;
    for (let i = 2; seen.has(id); i++) id = `${v.id}#${i}`;
    seen.add(id);
    out.push({ ...v, id });
  };
  const visit = (n: DescriptorNode, doc: string | undefined) => {
    const m = resolveNode(n);
    if (m.t === "enum") {
      for (const value of m.values) push({ id: `lit:${JSON.stringify(value)}`, label: literalLabel(value, key), help: "", node: { t: "lit", value }, literal: value, shape: "literal" });
      return;
    }
    if (m.t === "union") {
      for (const member of m.members) visit(member.type, member.doc);
      return;
    }
    if (m.t === "lit") {
      push({ id: `lit:${JSON.stringify(m.value)}`, label: literalLabel(m.value, key), help: helpText(doc), node: n, literal: m.value, shape: "literal" });
      return;
    }
    if (m.t === "string" || m.t === "number" || m.t === "boolean") {
      push({ id: `type:${m.t}`, label: m.t === "string" ? "Text" : m.t === "number" ? "Number" : "Yes or no", help: helpText(doc), node: n, shape: m.t });
      return;
    }
    if (m.t === "array" || m.t === "tuple") {
      push({ id: "list", label: "A list", help: helpText(doc), node: n, shape: "list" });
      return;
    }
    const kind = kindOf(n);
    const name = typeName(n);
    push({
      id: kind !== undefined ? `kind:${String(kind)}` : `object:${name ?? out.length}`,
      label: kind !== undefined ? literalLabel(kind) : name !== undefined ? humanize(name) : "Details",
      help: helpText(doc),
      node: n,
      kind,
      shape: "object",
    });
  };
  visit(r, undefined);
  byKey.set(cacheKey, out);
  return out;
}

/** Whether an object value fits an object node: every required field present, no unknown field. */
function fits(node: DescriptorNode, value: Record<string, unknown>): boolean {
  const r = resolveNode(node);
  if (r.t !== "object") return false;
  for (const [k, f] of Object.entries(r.fields)) if (!f.optional && !(k in value)) return false;
  for (const k of Object.keys(value)) if (!(k in r.fields)) return false;
  for (const [k, f] of Object.entries(r.fields)) {
    if (f.type.t === "lit" && k in value && value[k] !== f.type.value) return false;
  }
  return true;
}

/** The variant a value is, or `undefined` when none matches (a value the editor cannot show as a form). */
export function variantOf(variants: readonly Variant[], value: unknown): Variant | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== "object") {
    return (
      variants.find((v) => v.shape === "literal" && v.literal === value) ??
      variants.find((v) => v.shape === typeof value)
    );
  }
  if (Array.isArray(value)) return variants.find((v) => v.shape === "list");
  const objects = variants.filter((v) => v.shape === "object");
  const kind = (value as { kind?: unknown }).kind;
  const keyed = objects.filter((v) => v.kind !== undefined);
  const candidates = keyed.length > 0 ? keyed.filter((v) => v.kind === kind) : objects;
  if (candidates.length <= 1) return candidates[0];
  return candidates.find((v) => fits(v.node, value as Record<string, unknown>)) ?? candidates[0];
}

// ------------------------------------------------------------------------------------------------ fields

/** One field of an object as a form shows it. */
export interface FormField {
  key: string;
  label: string;
  help: string;
  optional: boolean;
  node: DescriptorNode;
}

/**
 * An object node's fields in the descriptor's order, without the `kind` its variant select already shows. Help is the
 * plain line from layout.ts (HB14) where there is one, else the JSDoc's first sentence.
 */
export function fieldsOf(node: DescriptorNode): readonly FormField[] {
  const r = resolveNode(node);
  if (r.t !== "object") return [];
  return Object.entries(r.fields)
    .filter(([key, f]) => !(key === "kind" && f.type.t === "lit"))
    .map(([key, f]) => ({ key, label: fieldLabel(key), help: fieldHelp(key, helpText(f.doc)), optional: f.optional === true, node: f.type }));
}

/** Whether a node holds a list of steps (a step list gets summaries, a kind picker and reorder). */
export function isStepList(node: DescriptorNode): boolean {
  const r = resolveNode(node);
  return r.t === "array" && r.of.t === "ref" && (r.of.name === "Step" || r.of.name === "AdversaryStep");
}

// ------------------------------------------------------------------------------------------------ new values

/**
 * The starting value of a node: the smallest value of its shape. Text is empty, numbers are 1 (a die count, a use
 * limit), yes-or-no is no, an enum takes its first value, a union its first variant, an object its required fields.
 */
export function defaultValue(node: DescriptorNode, depth = 0): unknown {
  if (depth > 12) return undefined;
  const r = resolveNode(node);
  switch (r.t) {
    case "string":
      return "";
    case "number":
      return 1;
    case "boolean":
      return false;
    case "lit":
      return r.value;
    case "enum":
      return r.values[0];
    case "union": {
      const first = variantsOf(r)?.[0];
      return first ? defaultValue(first.node, depth + 1) : undefined;
    }
    case "array":
    case "record":
      return r.t === "array" ? [] : {};
    case "tuple":
      return r.of.map((n) => defaultValue(n, depth + 1));
    case "object": {
      const out: Record<string, unknown> = {};
      for (const [key, f] of Object.entries(r.fields)) if (!f.optional) out[key] = defaultValue(f.type, depth + 1);
      return out;
    }
    case "ref":
      return undefined;
  }
}

// ------------------------------------------------------------------------------------------------ coverage

/** One place a stored value does not fit the editor's forms. */
export interface FormGap {
  path: string;
  problem: string;
}

/**
 * Walks a value with its node the way the editor renders it and lists every part it could not show as a form (a
 * union value no variant matches, a field the descriptor does not know). Empty for every value the validator accepts.
 */
export function formGaps(node: DescriptorNode, value: unknown, path: Path = []): FormGap[] {
  const gaps: FormGap[] = [];
  const walk = (n: DescriptorNode, v: unknown, p: Path) => {
    const r = resolveNode(n);
    switch (r.t) {
      case "union":
      case "enum": {
        const variant = variantOf(variantsOf(r) ?? [], v);
        if (!variant) gaps.push({ path: formatPath(p), problem: "no variant" });
        else if (variant.shape === "object" || variant.shape === "list") walk(variant.node, v, p);
        return;
      }
      case "object": {
        if (v === null || typeof v !== "object" || Array.isArray(v)) {
          gaps.push({ path: formatPath(p), problem: "not an object" });
          return;
        }
        for (const [key, child] of Object.entries(v)) {
          const f = r.fields[key];
          if (!f) gaps.push({ path: formatPath([...p, key]), problem: "unknown field" });
          else walk(f.type, child, [...p, key]);
        }
        return;
      }
      case "array":
        if (!Array.isArray(v)) gaps.push({ path: formatPath(p), problem: "not a list" });
        else v.forEach((item, i) => walk(r.of, item, [...p, i]));
        return;
      case "tuple":
        if (!Array.isArray(v)) gaps.push({ path: formatPath(p), problem: "not a list" });
        else v.forEach((item, i) => (r.of[i] ? walk(r.of[i], item, [...p, i]) : gaps.push({ path: formatPath([...p, i]), problem: "extra item" })));
        return;
      case "record":
        if (v === null || typeof v !== "object") gaps.push({ path: formatPath(p), problem: "not an object" });
        else for (const [key, child] of Object.entries(v)) walk(r.of, child, [...p, key]);
        return;
      default:
        return;
    }
  };
  walk(node, value, path);
  return gaps;
}

// ------------------------------------------------------------------------------------------------ edits that need forms

/**
 * The value after picking another variant: the variant's starting value, keeping the fields both share (a step's
 * `to`, `when` and `note`, a cost's `amount`), so switching "Mark Stress" to "Mark HP" keeps who and how many.
 */
export function switchedValue(current: unknown, variant: Variant): unknown {
  const fresh = defaultValue(variant.node);
  if (variant.shape !== "object" || current === null || typeof current !== "object" || Array.isArray(current)) return fresh;
  const fields = (resolveNode(variant.node) as Extract<DescriptorNode, { t: "object" }>).fields;
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(current)) {
    const f = fields[key];
    if (f && f.type.t !== "lit") kept[key] = value;
  }
  return { ...(fresh as Record<string, unknown>), ...kept };
}

const ID_BASES: Readonly<Record<string, string>> = { CardUse: "use", ChooseOption: "option", AdversaryChooseOption: "option", AdversaryFeatureUse: "use", NumberChoice: "choice" };

/**
 * A new item for a list node: the starting value of the item type (or of `variant`, for a list of a union such as
 * steps or costs). An item with an `id` gets one no other id in `draft` uses; a new use is called "New use".
 */
export function newItem(listNode: DescriptorNode, draft: unknown, variant?: Variant): unknown {
  const r = resolveNode(listNode);
  if (r.t !== "array") return undefined;
  const item = defaultValue(variant ? variant.node : r.of);
  if (item === null || typeof item !== "object" || Array.isArray(item) || !("id" in item)) return item;
  const name = typeName(r.of);
  const base = (name && ID_BASES[name]) ?? (variant?.kind !== undefined ? String(variant.kind) : "pick");
  const out: Record<string, unknown> = { ...item, id: freshId(draft, base) };
  if ("name" in out && out.name === "") out.name = "New use";
  return out;
}
