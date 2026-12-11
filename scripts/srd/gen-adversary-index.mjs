#!/usr/bin/env node
// Generates src/lib/srd/adversary-index.ts from src/lib/srd/adversaries.ts (RD4b): the fields the Adversaries route's
// list and count read on first load (id, name, tier, type, Horde size, motives, Difficulty, HP, Stress, source, frame,
// page), so the route loads the full stat blocks only when it opens one.
//
//   node scripts/srd/gen-adversary-index.mjs     # also run by gen-adversaries.mjs after it writes adversaries.ts
//
// tests/unit/srd-adversary-index.test.ts fails when the index and the table drift apart.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const TABLE = join(ROOT, "src/lib/srd/adversaries.ts");
const OUT = join(ROOT, "src/lib/srd/adversary-index.ts");

/** The index's fields, in the order they are written. Keep in step with `AdversaryIndexEntry`. */
export const INDEX_FIELDS = ["id", "name", "tier", "type", "hordePerHp", "motives", "difficulty", "hp", "stress", "source", "frameId", "page"];

export function indexEntry(def) {
  return Object.fromEntries(INDEX_FIELDS.filter((k) => def[k] !== undefined).map((k) => [k, def[k]]));
}

function serialize(entries) {
  const rows = entries.map((e) => `  ${JSON.stringify(e).replace(/"([A-Za-z]\w*)":/g, "$1:")},`).join("\n");
  return `// GENERATED FILE, do not edit by hand. Generator: scripts/srd/gen-adversary-index.mjs (RD4b), from adversaries.ts.
// Pure data: no framework imports, relative imports only. The Adversaries route's list rows and count; the full stat
// blocks are in ./adversaries (loaded when one opens).

import type { AdversaryDef } from "./types";

/** What the catalogue list and the route's count read of an adversary: its stat block without the long texts. */
export type AdversaryIndexEntry = Pick<AdversaryDef, "id" | "name" | "tier" | "type" | "hordePerHp" | "motives" | "difficulty" | "hp" | "stress" | "source" | "frameId" | "page">;

/** Every SRD adversary's index entry, in \`ADVERSARIES\` order. */
export const ADVERSARY_INDEX: readonly AdversaryIndexEntry[] = [
${rows}
];
`;
}

export async function writeAdversaryIndex() {
  const { ADVERSARIES } = await import(pathToFileURL(TABLE).href);
  writeFileSync(OUT, serialize(ADVERSARIES.map(indexEntry)));
  console.log(`wrote ${OUT} (${ADVERSARIES.length} entries)`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await writeAdversaryIndex();
