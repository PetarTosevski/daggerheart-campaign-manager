// The zod validator of homebrew effects (plan homebrew, tracer HB2), built from the generated descriptor (./descriptor.ts)
// on first use, never when the module loads (dcm-uh6r). Objects are strict (an unknown field is refused). A union picks
// its member by the value's shape and, for objects, by `kind`, so a refusal names the field that is wrong instead of
// "no member matched": an unknown kind is refused at `<path>.kind` with the kinds that are allowed there.

import { z } from "zod";

import { EFFECT_DESCRIPTOR } from "./descriptor";
import { formatPath, type EffectIssue, type Path } from "./issues";
import type { DescriptorLiteral, DescriptorNode, EffectKind } from "./types";

type Schema = z.ZodType<unknown>;

const PLAIN_TYPE: Record<string, string> = {
  string: "text",
  number: "a number",
  boolean: "true or false",
  array: "a list",
  object: "an object",
  tuple: "a list",
  record: "an object",
};

const listValues = (values: readonly DescriptorLiteral[]) => values.map((v) => JSON.stringify(v)).join(", ");

/** Plain messages for zod's issues; a missing field reads "Missing field.", an unknown one "Unknown field.". */
export function plainIssues(issues: readonly z.core.$ZodIssue[], base: Path = []): EffectIssue[] {
  const out: EffectIssue[] = [];
  for (const issue of issues) {
    const path: Path = [...base, ...(issue.path as (string | number)[])];
    switch (issue.code) {
      case "unrecognized_keys":
        for (const key of issue.keys) out.push({ path: formatPath([...path, key]), message: "Unknown field." });
        break;
      case "invalid_type":
        out.push({
          path: formatPath(path),
          message: /received undefined$/.test(issue.message) ? "Missing field." : `Must be ${PLAIN_TYPE[issue.expected] ?? issue.expected}.`,
        });
        break;
      case "invalid_value":
        out.push({ path: formatPath(path), message: issue.values.length === 1 ? `Must be ${listValues(issue.values as DescriptorLiteral[])}.` : `Must be one of: ${listValues(issue.values as DescriptorLiteral[])}.` });
        break;
      default:
        out.push({ path: formatPath(path), message: issue.message });
    }
  }
  return out;
}

/** The node a ref names, followed until it is not a ref. */
function resolve(node: DescriptorNode): DescriptorNode {
  let n = node;
  while (n.t === "ref") {
    const def = EFFECT_DESCRIPTOR.defs[n.name];
    if (!def) throw new Error(`The effect descriptor has no type ${n.name}.`);
    n = def;
  }
  return n;
}

/** A union's members with nested unions and enums flattened: each is a literal or a non-union node (refs kept). */
function alternatives(node: Extract<DescriptorNode, { t: "union" | "enum" }>, out: DescriptorNode[] = []): DescriptorNode[] {
  if (node.t === "enum") {
    for (const value of node.values) out.push({ t: "lit", value });
    return out;
  }
  for (const member of node.members) {
    const r = resolve(member.type);
    if (r.t === "union" || r.t === "enum") alternatives(r, out);
    else out.push(member.type);
  }
  return out;
}

const kindOf = (node: DescriptorNode): DescriptorLiteral | undefined => {
  const r = resolve(node);
  if (r.t !== "object") return undefined;
  const kind = r.fields.kind?.type;
  return kind?.t === "lit" ? kind.value : undefined;
};

/** One schema per descriptor node object (identity), so refs and repeated members are built once. */
let built: Map<DescriptorNode, Schema> | undefined;
let defs: Map<string, Schema> | undefined;

function schemaOf(node: DescriptorNode): Schema {
  built ??= new Map();
  const cached = built.get(node);
  if (cached) return cached;
  const schema = make(node);
  built.set(node, schema);
  return schema;
}

function defSchema(name: string): Schema {
  defs ??= new Map();
  let schema = defs.get(name);
  if (!schema) {
    const def = EFFECT_DESCRIPTOR.defs[name];
    if (!def) throw new Error(`The effect descriptor has no type ${name}.`);
    schema = schemaOf(def);
    defs.set(name, schema);
  }
  return schema;
}

function make(node: DescriptorNode): Schema {
  switch (node.t) {
    case "string":
      return z.string();
    case "number":
      return z.number();
    case "boolean":
      return z.boolean();
    case "lit":
      return z.literal(node.value);
    case "enum":
      return z.literal(node.values as DescriptorLiteral[]);
    case "array":
      return z.array(schemaOf(node.of));
    case "tuple":
      return z.tuple(node.of.map(schemaOf) as [Schema, ...Schema[]]);
    case "record":
      return z.record(z.string(), schemaOf(node.of));
    case "ref": {
      const name = node.name;
      return z.lazy(() => defSchema(name));
    }
    case "object":
      return z.strictObject(Object.fromEntries(Object.entries(node.fields).map(([key, f]) => [key, f.optional ? schemaOf(f.type).optional() : schemaOf(f.type)])));
    case "union":
      return unionSchema(node);
  }
}

/** A union: literals and primitives by `typeof`, a list by its one list member, an object by `kind`. */
function unionSchema(node: Extract<DescriptorNode, { t: "union" }>): Schema {
  let parts:
    | { literals: Set<DescriptorLiteral>; primitives: Set<string>; lists: DescriptorNode[]; objects: DescriptorNode[]; byKind: Map<DescriptorLiteral, DescriptorNode[]> }
    | undefined;
  const partsOf = () => {
    if (parts) return parts;
    const p = { literals: new Set<DescriptorLiteral>(), primitives: new Set<string>(), lists: [] as DescriptorNode[], objects: [] as DescriptorNode[], byKind: new Map<DescriptorLiteral, DescriptorNode[]>() };
    for (const alt of alternatives(node)) {
      const r = resolve(alt);
      if (r.t === "lit") p.literals.add(r.value);
      else if (r.t === "string" || r.t === "number" || r.t === "boolean") p.primitives.add(r.t);
      else if (r.t === "array" || r.t === "tuple") p.lists.push(alt);
      else {
        p.objects.push(alt);
        const kind = kindOf(alt);
        if (kind !== undefined) p.byKind.set(kind, [...(p.byKind.get(kind) ?? []), alt]);
      }
    }
    parts = p;
    return p;
  };

  return z.unknown().superRefine((value, ctx) => {
    const p = partsOf();
    const refuse = (message: string, path: Path = []) => ctx.addIssue({ code: "custom", message, path: [...path] });
    const add = (issues: readonly z.core.$ZodIssue[]) => {
      for (const issue of plainIssues(issues)) refuse(issue.message, splitPath(issue.path));
    };
    const forward = (alt: DescriptorNode) => {
      const result = schemaOf(alt).safeParse(value);
      if (!result.success) add(result.error.issues);
    };
    const expected = () => {
      const words = [...p.literals].map((v) => JSON.stringify(v));
      for (const prim of p.primitives) words.push(PLAIN_TYPE[prim]);
      if (p.lists.length) words.push("a list");
      if (p.objects.length) words.push("an object");
      return words.join(", ");
    };
    if (value === undefined) {
      refuse("Missing field.");
      return;
    }
    if (value === null || typeof value !== "object") {
      if (p.literals.has(value as DescriptorLiteral) || p.primitives.has(typeof value)) return;
      refuse(`Must be one of: ${expected()}.`);
      return;
    }
    if (Array.isArray(value)) {
      if (p.lists.length === 0) refuse(`Must be one of: ${expected()}.`);
      else forward(p.lists[0]);
      return;
    }
    if (p.objects.length === 0) {
      refuse(`Must be one of: ${expected()}.`);
      return;
    }
    const kind = (value as { kind?: unknown }).kind;
    const keyed = p.byKind.size > 0;
    const candidates = keyed ? (p.byKind.get(kind as DescriptorLiteral) ?? []) : p.objects;
    if (candidates.length === 0) {
      const kinds = [...p.byKind.keys()].map((k) => JSON.stringify(k)).join(", ");
      refuse(kind === undefined ? `Missing field: one of ${kinds}.` : `Unknown kind ${JSON.stringify(kind)}: must be one of ${kinds}.`, ["kind"]);
      return;
    }
    if (candidates.length === 1) {
      forward(candidates[0]);
      return;
    }
    // Several object members without a telling kind: the first that fits, else the one with the fewest problems.
    let best: z.core.$ZodIssue[] | undefined;
    for (const alt of candidates) {
      const result = schemaOf(alt).safeParse(value);
      if (result.success) return;
      if (!best || result.error.issues.length < best.length) best = result.error.issues;
    }
    add(best ?? []);
  });
}

/** `uses[0].steps[2]` -> ["uses", 0, "steps", 2] (issue paths carried through a union's refinement). */
function splitPath(path: string): (string | number)[] {
  const out: (string | number)[] = [];
  for (const m of path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) out.push(m[2] !== undefined ? Number(m[2]) : m[1]);
  return out;
}

let roots: Map<EffectKind, Schema> | undefined;

/** The zod schema of one effect kind; built on the first call. */
export function effectSchema(kind: EffectKind): Schema {
  roots ??= new Map();
  let schema = roots.get(kind);
  if (!schema) {
    schema = schemaOf(EFFECT_DESCRIPTOR.roots[kind]);
    roots.set(kind, schema);
  }
  return schema;
}

/** Whether a schema has been built yet (tests: nothing is built when the module loads). */
export const schemasBuilt = (): boolean => built !== undefined;

/**
 * The fields that hold step lists (`steps`, `onFail`, `then`, `extraSteps`, …): every field typed as a list of `Step` or
 * `AdversaryStep` anywhere in the descriptor. The step limit counts their items.
 */
let stepFields: ReadonlySet<string> | undefined;
export function stepListFields(): ReadonlySet<string> {
  if (stepFields) return stepFields;
  const out = new Set<string>();
  const seen = new Set<DescriptorNode>();
  const visit = (node: DescriptorNode) => {
    if (seen.has(node)) return;
    seen.add(node);
    switch (node.t) {
      case "object":
        for (const [key, f] of Object.entries(node.fields)) {
          if (f.type.t === "array" && f.type.of.t === "ref" && (f.type.of.name === "Step" || f.type.of.name === "AdversaryStep")) out.add(key);
          visit(f.type);
        }
        break;
      case "union":
        for (const m of node.members) visit(m.type);
        break;
      case "array":
      case "record":
        visit(node.of);
        break;
      case "tuple":
        node.of.forEach(visit);
        break;
      default:
        break;
    }
  };
  Object.values(EFFECT_DESCRIPTOR.defs).forEach(visit);
  stepFields = out;
  return out;
}
