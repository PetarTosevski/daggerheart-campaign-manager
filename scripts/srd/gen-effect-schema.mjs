#!/usr/bin/env node
// Generates src/lib/homebrew/effect-schema/descriptor.ts from the effect vocabulary's own TypeScript types (plan
// homebrew, tracer HB2): src/lib/domain/card-effects/types.ts (CardEffect: CardUse, Upgrade), feature-effects/types.ts
// (FeatureEffect) and adversary-effects/types.ts (AdversaryFeatureEffect: AdversaryFeatureUse). The descriptor is one
// plain JSON tree of every named type those three reach; the zod validator (./validate.ts) and the Homebrew editor's
// forms are both built from it, so a new step kind or field appears in both after a regenerate.
//
//   node scripts/srd/gen-effect-schema.mjs          # writes the descriptor
//   node scripts/srd/gen-effect-schema.mjs --check  # exits 1 when the committed descriptor is out of date
//
// tests/unit/homebrew/effect-schema-drift.test.ts fails when a types.ts changes without a regenerate.
//
// The descriptor's node shapes are `DescriptorNode` in src/lib/homebrew/effect-schema/types.ts:
// - a named type alias or interface becomes a `defs` entry and is referenced as {t: "ref", name};
// - a type alias whose declaration is a union keeps its members as written (a member that names another alias stays a
//   ref), each with the JSDoc comment written above it;
// - object members (interfaces, intersections, Omit<...>) list their fields with `optional` and the field's JSDoc;
// - unions of literals become {t: "enum", values}; `boolean` is its own node.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
export const OUT = join(ROOT, "src/lib/homebrew/effect-schema/descriptor.ts");

/**
 * The entry types the validator accepts, by the homebrew effect kind. An adversary's entry is the list of its features'
 * entries (`adversaryEffects(id)`), as one homebrew adversary row stores them.
 */
const ROOTS = {
  card: { file: "src/lib/domain/card-effects/types.ts", name: "CardEffect" },
  feature: { file: "src/lib/domain/feature-effects/types.ts", name: "FeatureEffect" },
  adversary: { file: "src/lib/domain/adversary-effects/types.ts", name: "AdversaryFeatureEffect", list: true },
};

const isProjectFile = (sf) => !sf.isDeclarationFile && !relative(ROOT, sf.fileName).startsWith("..");

/** The JSDoc comments in `text` from `from` to `to`, joined on one line, or undefined. */
function docBetween(text, from, to) {
  const docs = [];
  for (const m of text.slice(from, to).matchAll(/\/\*\*([\s\S]*?)\*\//g)) {
    docs.push(
      m[1]
        .split("\n")
        .map((line) => line.replace(/^\s*\*\s?/, "").trim())
        .filter(Boolean)
        .join(" "),
    );
  }
  const doc = docs.join(" ").trim();
  return doc === "" ? undefined : doc;
}

/** A property's JSDoc: the comments between the end of what came before it and its first token. */
const leadingDoc = (node, sf) => docBetween(sf.text, node.pos, node.getStart(sf));

export function buildDescriptor() {
  const files = Object.values(ROOTS).map((r) => join(ROOT, r.file));
  const program = ts.createProgram(files, {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
  });
  const checker = program.getTypeChecker();
  const defs = {};
  const declOf = new Map(); // def name -> declaration file, to refuse two types of one name
  const inProgress = new Set();

  /** The name a type is referenced by, when it is a non-generic alias or interface declared in the project. */
  function namedOf(type) {
    const alias = type.aliasSymbol;
    if (alias && !type.aliasTypeArguments?.length) {
      const decl = alias.declarations?.[0];
      if (decl && isProjectFile(decl.getSourceFile())) return { name: alias.name, decl };
    }
    const sym = type.symbol;
    if (sym && sym.flags & ts.SymbolFlags.Interface && !(type.objectFlags & ts.ObjectFlags.Reference && type.typeArguments?.length)) {
      const decl = sym.declarations?.[0];
      if (decl && isProjectFile(decl.getSourceFile())) return { name: sym.name, decl };
    }
    return undefined;
  }

  function ref(type) {
    const named = namedOf(type);
    if (!named) return convert(type);
    const { name, decl } = named;
    const file = relative(ROOT, decl.getSourceFile().fileName);
    const seen = declOf.get(name);
    if (seen && seen !== file) throw new Error(`Two vocabulary types are named ${name}: ${seen} and ${file}.`);
    declOf.set(name, file);
    if (!(name in defs) && !inProgress.has(name)) {
      inProgress.add(name);
      defs[name] = defNode(type, decl);
      inProgress.delete(name);
    }
    return { t: "ref", name };
  }

  /** A named type's body: a union alias keeps its written members (and their docs), anything else is converted. */
  function defNode(type, decl) {
    if (ts.isTypeAliasDeclaration(decl) && ts.isUnionTypeNode(decl.type)) {
      const sf = decl.getSourceFile();
      const members = [];
      decl.type.types.forEach((member, i) => {
        const node = ref(checker.getTypeFromTypeNode(member));
        // A member's comment sits before its `|`, so read from the end of the member before it.
        const doc = docBetween(sf.text, i === 0 ? decl.type.pos : decl.type.types[i - 1].end, member.getStart(sf));
        if (node.t === "enum" && !doc) {
          // A member that is itself a literal union written inline (rare): fold it in.
          for (const v of node.values) members.push({ type: { t: "lit", value: v } });
        } else members.push(doc ? { type: node, doc } : { type: node });
      });
      return simplifyUnion(members);
    }
    return convert(type, true);
  }

  /** All-literal members without docs collapse to an enum; a single member stands alone. */
  function simplifyUnion(members) {
    if (members.every((m) => m.type.t === "lit")) return { t: "enum", values: members.map((m) => m.type.value) };
    return { t: "union", members };
  }

  function stripUndefined(type) {
    if (!(type.flags & ts.TypeFlags.Union)) return type;
    const kept = type.types.filter((t) => !(t.flags & ts.TypeFlags.Undefined));
    if (kept.length === type.types.length) return type;
    if (kept.length === 1) return kept[0];
    return { flags: ts.TypeFlags.Union, types: kept, synthetic: true };
  }

  function convertUnion(types) {
    const hasTrue = types.some((t) => t.flags & ts.TypeFlags.BooleanLiteral && checker.typeToString(t) === "true");
    const hasFalse = types.some((t) => t.flags & ts.TypeFlags.BooleanLiteral && checker.typeToString(t) === "false");
    const rest = hasTrue && hasFalse ? types.filter((t) => !(t.flags & ts.TypeFlags.BooleanLiteral)) : types;
    const members = rest.map((t) => ({ type: ref(t) }));
    if (hasTrue && hasFalse) members.push({ type: { t: "boolean" } });
    if (members.length === 1) return members[0].type;
    return simplifyUnion(members);
  }

  /** Converts a type to a node; `top` converts a named type's own body instead of referencing it. */
  function convert(type, top = false) {
    if (type.synthetic) return convertUnion(type.types);
    const f = type.flags;
    if (f & ts.TypeFlags.StringLiteral) return { t: "lit", value: type.value };
    if (f & ts.TypeFlags.NumberLiteral) return { t: "lit", value: type.value };
    if (f & ts.TypeFlags.BooleanLiteral) return { t: "lit", value: checker.typeToString(type) === "true" };
    if (f & ts.TypeFlags.String) return { t: "string" };
    if (f & ts.TypeFlags.Number) return { t: "number" };
    if (f & ts.TypeFlags.Boolean) return { t: "boolean" };
    if (f & ts.TypeFlags.Union) return convertUnion(type.types);
    if (checker.isArrayType(type)) return { t: "array", of: ref(checker.getTypeArguments(type)[0]) };
    if (checker.isTupleType(type)) return { t: "tuple", of: checker.getTypeArguments(type).map((t) => ref(t)) };
    if (f & ts.TypeFlags.Object || f & ts.TypeFlags.Intersection) {
      if (!top && namedOf(type)) return ref(type);
      return objectNode(type);
    }
    throw new Error(`Unsupported type in the effect vocabulary: ${checker.typeToString(type)}`);
  }

  function objectNode(type) {
    if (checker.getSignaturesOfType(type, ts.SignatureKind.Call).length) throw new Error(`A function type in the vocabulary: ${checker.typeToString(type)}`);
    const index = checker.getIndexInfoOfType(type, ts.IndexKind.String);
    const props = checker.getPropertiesOfType(type);
    if (index && props.length === 0) return { t: "record", of: ref(index.type) };
    if (index) throw new Error(`An object with both fields and an index signature: ${checker.typeToString(type)}`);
    const fields = {};
    for (const prop of props) {
      const decl = prop.valueDeclaration ?? prop.declarations?.[0];
      const optional = (prop.flags & ts.SymbolFlags.Optional) !== 0;
      // The written type keeps its alias (an optional field's checker type is a new union with `undefined`, alias lost).
      const written = decl && (ts.isPropertySignature(decl) || ts.isPropertyDeclaration(decl)) && decl.type ? checker.getTypeFromTypeNode(decl.type) : undefined;
      const propType = written ?? stripUndefined(checker.getTypeOfSymbol(prop));
      const field = { type: ref(propType) };
      if (optional) field.optional = true;
      const doc = decl ? leadingDoc(decl, decl.getSourceFile()) : undefined;
      if (doc) field.doc = doc;
      fields[prop.name] = field;
    }
    return { t: "object", fields };
  }

  const roots = {};
  for (const [kind, { file, name, list }] of Object.entries(ROOTS)) {
    const sf = program.getSourceFile(join(ROOT, file));
    const decl = sf.statements.find((s) => (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) && s.name.text === name);
    if (!decl) throw new Error(`${name} is not declared in ${file}.`);
    const node = ref(checker.getTypeAtLocation(decl.name));
    roots[kind] = list ? { t: "array", of: node } : node;
  }
  const sorted = Object.fromEntries(Object.keys(defs).sort().map((k) => [k, defs[k]]));
  return { roots, defs: sorted };
}

export function serialize(descriptor) {
  return `// GENERATED FILE, do not edit by hand. Generator: scripts/srd/gen-effect-schema.mjs (plan homebrew, HB2), from
// src/lib/domain/{card,feature,adversary}-effects/types.ts. Pure data: no imports besides the node types. Load it only
// where effects are validated or edited (the Homebrew route, a save on the server); it is large.

import type { EffectDescriptor } from "./types";

export const EFFECT_DESCRIPTOR: EffectDescriptor = {
  roots: ${JSON.stringify(descriptor.roots)},
  defs: {
${Object.entries(descriptor.defs)
  .map(([name, node]) => `    ${name}: ${JSON.stringify(node)},`)
  .join("\n")}
  },
};
`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = serialize(buildDescriptor());
  if (process.argv.includes("--check")) {
    const current = readFileSync(OUT, "utf8");
    if (current !== text) {
      console.error(`${relative(ROOT, OUT)} is out of date: run node scripts/srd/gen-effect-schema.mjs`);
      process.exit(1);
    }
    console.log(`${relative(ROOT, OUT)} is up to date`);
  } else {
    writeFileSync(OUT, text);
    console.log(`wrote ${relative(ROOT, OUT)} (${Object.keys(JSON.parse(JSON.stringify(buildDescriptor())).defs).length} types)`);
  }
}
