#!/usr/bin/env node
// Generates src/lib/srd/loot.ts: the loot (item) and consumable tables of the Core Rulebook (CB pp.129-133) and
// Hope & Fear (HF pp.54-59) as typed data (plan .omc/plans/homebrew.yaml, tracer LT1).
//
//   node scripts/srd/gen-loot.mjs --core <core.txt> --hf <hopefear.txt> [--check]
//
// <core.txt> and <hopefear.txt> are the text of the two books, extracted locally from the PDFs in .reference-private/
// (one "===== PAGE <n> =====" line per PDF page, each page's text on one line). The books and their text are never
// committed and nothing in CI runs this script: the generated file is committed instead.
// --check prints the cross-checks and writes nothing.
//
// In both books the PDF page n carries the printed page n - 1 (the running footer "<page> Chapter 2: ..." on every
// page of these tables says so; the script checks it). Each entry's text is the book's, verbatim: only the
// extraction's line-break spacing is collapsed and a hyphen at a line end is joined ("non-  intoxicating").
// Frame-only gear (Andaluria's monster-hunting equipment, Colossus' Tools of the Trade) lives in the frame chapters,
// not in these tables, and is not read.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = join(ROOT, "src/lib/srd/loot.ts");

/** The four tables: book, kind, PDF pages (printed page = PDF page - 1) and the number of rows. */
const TABLES = [
  { book: "core", source: "core", kind: "item", pdfPages: [130, 131, 132], rows: 60 },
  { book: "core", source: "core", kind: "consumable", pdfPages: [133, 134], rows: 60 },
  { book: "hf", source: "hope-and-fear", kind: "item", pdfPages: [55, 56, 57], rows: 60 },
  { book: "hf", source: "hope-and-fear", kind: "consumable", pdfPages: [58, 59, 60], rows: 60 },
];

/**
 * Entries whose name the capitalisation rule below cannot find, by "<book>:<kind>:<roll>" -> name as printed.
 * Each was checked against the book text.
 */
const NAME_OVERRIDES = {
  "hf:item:50": "Temporal Sanctuary", // HF p.55: the text starts "A PC who takes a rest"
  "hf:item:55": "Phobophage’s Circlet", // HF p.56: the text starts "When the GM spends a Fear"
};

function args() {
  const out = { check: false };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--check") out.check = true;
    else if (argv[i] === "--core") out.core = argv[++i];
    else if (argv[i] === "--hf") out.hf = argv[++i];
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (!out.core || !out.hf) {
    console.error("usage: node scripts/srd/gen-loot.mjs --core <core.txt> --hf <hopefear.txt> [--check]");
    process.exit(2);
  }
  return out;
}

const slug = (name) =>
  name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** PDF page number -> that page's text. */
function pages(text) {
  const out = new Map();
  const marks = [...text.matchAll(/^===== PAGE (\d+) =====$/gm)];
  marks.forEach((m, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
    out.set(Number(m[1]), text.slice(m.index + m[0].length, end).replace(/\s+/g, " ").trim());
  });
  return out;
}

const FOOTER = /\s(\d{2,3}) Chapter 2: (?:Loot|Items|Consumables)\b/;
const HEADER = /ROLL (?:Loot|LOOT) description /g;

/**
 * One page's table rows as text: the chapter intro before the first "ROLL Loot description" header, the running
 * footer, the art captions (all capitals) and the "USING CONSUMABLES" sidebar are cut.
 */
function tableText(body, pdfPage, report) {
  const footer = body.match(FOOTER);
  if (!footer) report.push(`PDF page ${pdfPage}: no running footer found`);
  else if (Number(footer[1]) !== pdfPage - 1) report.push(`PDF page ${pdfPage}: footer says printed page ${footer[1]}`);
  let text = footer ? body.slice(0, footer.index) : body;
  const first = text.search(HEADER);
  if (first < 0) throw new Error(`PDF page ${pdfPage}: no ROLL header`);
  text = text.slice(first).replace(HEADER, "");
  const sidebar = text.indexOf(" USING CONSUMABLES ");
  if (sidebar >= 0) text = text.slice(0, sidebar);
  // Trailing art captions: two or more words without a lower-case letter after a sentence end.
  return text.replace(/([.!?”)])(?: [^a-z\s]*[A-Z][^a-z\s]*){2,}$/, "$1").trim();
}

/** Splits a table's text into rows: "<roll> <name> <text>", rolls 1..rows in order (Core prints "01".."09"). */
function rows(segments, rowCount, report, label) {
  const text = segments.map((s) => s.text).join(" ");
  const starts = [];
  let from = 0;
  for (let n = 1; n <= rowCount; n++) {
    const re = new RegExp(`(?:^| )0?${n} (?=[A-Z])`, "g");
    re.lastIndex = from;
    const m = re.exec(text);
    if (!m) {
      report.push(`${label}: row ${n} not found`);
      break;
    }
    starts.push({ roll: n, at: m.index, body: m.index + m[0].length });
    from = m.index + m[0].length;
  }
  // Page of a row: the segment its roll number is in.
  let offset = 0;
  const bounds = segments.map((s) => {
    const b = { page: s.page, start: offset, end: offset + s.text.length };
    offset += s.text.length + 1;
    return b;
  });
  return starts.map((s, i) => ({
    roll: s.roll,
    page: bounds.find((b) => s.at >= b.start - 1 && s.at < b.end).page,
    raw: text.slice(s.body, i + 1 < starts.length ? starts[i + 1].at : text.length).trim(),
  }));
}

/** Words that may stand in lower case inside a name ("Circle of the Void"). */
const NAME_LINKS = new Set(["of", "the"]);
const isCapital = (w) => /^[A-Z]/.test(w);

/**
 * Name and text of a row. The name is Title Case; the text starts with a capitalised word followed by a word that is
 * not ("You can", "Clear 1d4", "A creature"), so the name ends before the last capitalised word in front of the first
 * word that is neither capitalised nor a name link.
 */
function splitName(raw) {
  const words = raw.split(" ");
  let i = 0;
  while (i < words.length && (isCapital(words[i]) || NAME_LINKS.has(words[i]))) i++;
  let cut = i - 1;
  while (cut > 0 && NAME_LINKS.has(words[cut])) cut--;
  if (cut < 1) return null;
  return { name: words.slice(0, cut).join(" "), text: words.slice(cut).join(" ") };
}

/** Verbatim text with the extraction's spacing fixed. */
const clean = (s) =>
  s
    .replace(/([a-z])- (?=[a-z])/g, "$1-")
    .replace(/ ([.,;:!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

/** Captions printed beside the tables, normalised, to cross-check the names found. */
const norm = (s) =>
  s
    .toUpperCase()
    .replace(/[’']/g, "")
    .replace(/[^A-Z0-9]/g, "");

/** Which rarities' dice (CB p.129 / HF p.54 rolling guide) can roll this sum. */
const RARITY_DICE = { common: [1, 2], uncommon: [2, 3], rare: [3, 4], legendary: [4, 5] };
const raritiesFor = (roll) =>
  Object.entries(RARITY_DICE)
    .filter(([, dice]) => dice.some((d) => roll >= d && roll <= d * 12))
    .map(([r]) => r);

function build(table, bookPages, report) {
  const label = `${table.book} ${table.kind}s`;
  const segments = table.pdfPages.map((p) => ({ page: p - 1, text: tableText(bookPages.get(p), p, report) }));
  const captions = norm(table.pdfPages.map((p) => bookPages.get(p)).join(" "));
  return rows(segments, table.rows, report, label).flatMap((row) => {
    const key = `${table.book}:${table.kind}:${row.roll}`;
    const override = NAME_OVERRIDES[key];
    if (override && !row.raw.startsWith(`${override} `)) throw new Error(`${key}: override does not match the book`);
    const split = override ? { name: override, text: row.raw.slice(override.length + 1) } : splitName(row.raw);
    if (!split) {
      report.push(`${label} ${row.roll}: unreadable, left out: ${row.raw.slice(0, 80)}`);
      return [];
    }
    const name = clean(split.name);
    return [
      {
        id: slug(name),
        name,
        kind: table.kind,
        roll: row.roll,
        rarities: raritiesFor(row.roll),
        text: clean(split.text),
        source: table.source,
        page: row.page,
        captioned: captions.split(norm(name)).length > 2,
      },
    ];
  });
}

function serialize(defs) {
  const body = JSON.stringify(defs, null, 2)
    .replace(/^(\s*)"([A-Za-z]\w*)":/gm, "$1$2:")
    .replace(/\[\n\s*([^\]{}]*?)\n\s*\]/g, (_, list) => `[${list.replace(/,\n\s*/g, ", ")}]`);
  return `// GENERATED FILE, do not edit by hand. Generator: scripts/srd/gen-loot.mjs (plan .omc/plans/homebrew.yaml, LT1).
// Rerun: node scripts/srd/gen-loot.mjs --core <core.txt> --hf <hopefear.txt>, with the two books' text extracted
// locally from .reference-private/ (never committed). The loot (item) and consumable tables of the Core Rulebook
// (pp.129-133) and Hope & Fear (pp.54-59), verbatim. Pure data: imports only ./loot-types; import this leaf module
// directly, never through the srd barrel.

import type { LootDef } from "./loot-types";

/** Every SRD loot item and consumable, in book order: Core items, Core consumables, H&F items, H&F consumables. */
export const LOOT: readonly LootDef[] = ${body};
`;
}

function main() {
  const opts = args();
  const books = { core: pages(readFileSync(opts.core, "utf8")), hf: pages(readFileSync(opts.hf, "utf8")) };
  const report = [];
  const tables = TABLES.map((t) => ({ t, defs: build(t, books[t.book], report) }));
  const defs = tables.flatMap((x) => x.defs);

  // Two tables may print the same name: the later one gets the book suffix.
  const seen = new Set();
  for (const d of defs) {
    if (seen.has(d.id)) {
      const id = `${d.id}-${d.source === "core" ? "core" : "hf"}-${d.kind}`;
      report.push(`duplicate id ${d.id} (${d.source} ${d.kind} ${d.roll}) -> ${id}`);
      d.id = id;
    }
    seen.add(d.id);
  }

  for (const { t, defs: list } of tables) {
    console.log(`${t.book} ${t.kind}s: ${list.length} rows (pages ${[...new Set(list.map((d) => d.page))].join(", ")})`);
  }
  console.log(`total ${defs.length}; unique ids ${new Set(defs.map((d) => d.id)).size}`);
  const uncaptioned = defs.filter((d) => !d.captioned);
  console.log(`names also printed as an art caption: ${defs.length - uncaptioned.length}; not captioned (checked by eye): ${uncaptioned.length}`);
  const suspicious = defs.filter((d) => /\b(fi|fl) [a-z]|[A-Z]{3,} [A-Z]{3,}|[-]|  /.test(d.text) || !/[.!”)]$/.test(d.text));
  console.log(`texts with ligature splits, caption runs, private-use characters or no closing stop: ${suspicious.length}`);
  for (const d of suspicious) console.log(`  ${d.source} ${d.kind} ${d.roll} ${d.name}: ${d.text}`);
  console.log(`report: ${report.length}`);
  for (const line of report) console.log("  " + line);
  if (process.env.LOOT_LIST) for (const d of defs) console.log(`${d.source}\t${d.kind}\t${d.roll}\tp.${d.page}\t${d.captioned ? "C" : "-"}\t${d.name}\t| ${d.text}`);

  for (const { t, defs: list } of tables) {
    if (list.length !== t.rows) throw new Error(`${t.book} ${t.kind}s: expected ${t.rows} rows, got ${list.length}`);
  }
  if (!opts.check) {
    const fields = ["id", "name", "kind", "roll", "rarities", "text", "source", "page"];
    writeFileSync(OUT, serialize(defs.map((d) => Object.fromEntries(fields.map((f) => [f, d[f]])))));
    console.log(`wrote ${OUT}`);
  }
}

main();
