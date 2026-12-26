import { fieldsOf, literalLabel, resolveNode, typeName, variantOf, variantsOf, type FormField, type Variant } from "../../../../../../src/lib/homebrew/editor/form";
import { isCompact } from "../../../../../../src/lib/homebrew/editor/layout";
import { getAt, type Draft } from "../../../../../../src/lib/homebrew/editor/state";
import { costText, diceText, gateText, limitText, numberText, stepSummary, summarizeUse } from "../../../../../../src/lib/homebrew/editor/summary";
import { fieldLabel, itemNoun, itemPlace } from "../../../../../../src/lib/homebrew/editor/words";
import type { Path } from "../../../../../../src/lib/homebrew/effect-schema/issues";
import type { DescriptorNode } from "../../../../../../src/lib/homebrew/effect-schema/types";

/**
 * How an effect is cut into phone screens: which part of the draft a path names, which parts are small enough to edit
 * where they stand, and what a closed part says in words. What the parts hold, their labels, summaries and checks are the
 * shared editor's (src/lib/homebrew/editor).
 */

type Obj = Readonly<Record<string, unknown>>;

export const isObject = (value: unknown): value is Obj => value !== null && typeof value === "object" && !Array.isArray(value);

/** The last field name on a path: what a value there is called (`["steps", 2]` -> "steps"). */
export function keyOf(path: Path): string {
  for (let i = path.length - 1; i >= 0; i--) {
    const part = path[i];
    if (typeof part === "string") return part;
  }
  return "";
}

export function chosenOf(node: DescriptorNode, value: unknown, key?: string): Variant | undefined {
  return variantOf(variantsOf(node, key) ?? [], value);
}

/** The node of the value at `path`, through whatever each union on the way holds now; undefined when nothing is there. */
export function nodeAt(root: DescriptorNode, draft: Draft, path: Path): DescriptorNode | undefined {
  let node = root;
  let value: unknown = draft;
  for (const part of path) {
    let holder = resolveNode(node);
    if (holder.t === "union" || holder.t === "enum") {
      const chosen = chosenOf(holder, value);
      if (chosen === undefined) return undefined;
      holder = resolveNode(chosen.node);
    }
    let next: DescriptorNode | undefined;
    if (holder.t === "object") next = holder.fields[part]?.type;
    else if (holder.t === "tuple") next = holder.of[Number(part)];
    else if (holder.t === "array" || holder.t === "record") next = holder.of;
    value = getAt(value, [part]);
    if (next === undefined || value === undefined) return undefined;
    node = next;
  }
  return node;
}

/** One control: a text, a number, yes or no, a choice of plain values. */
export function isSimple(node: DescriptorNode): boolean {
  const r = resolveNode(node);
  if (r.t === "union") return (variantsOf(r) ?? []).every((v) => v.shape === "literal");
  return r.t !== "array" && r.t !== "tuple" && r.t !== "object" && r.t !== "record";
}

export type FieldSplit = { shown: FormField[]; absent: FormField[] };

/** An object's fields: the ones it has, and the ones it can still get (a required one that is missing included). */
export function splitFields(node: DescriptorNode, value: unknown, hide: readonly string[] = []): FieldSplit {
  const present = isObject(value) ? value : {};
  const fields = fieldsOf(node).filter((field) => !hide.includes(field.key));
  return { shown: fields.filter((field) => field.key in present), absent: fields.filter((field) => !(field.key in present)) };
}

/** A step opens as its own screen however small it is, so a use's screen lists its steps in words. */
const STEPS = new Set(["Step", "AdversaryStep"]);

/**
 * Whether a part is edited where it stands instead of on a screen of its own: dice, amounts, a trigger with plain fields.
 * `depth`: how many choices inside choices still fit.
 */
export function fitsInline(node: DescriptorNode, value: unknown, depth = 2): boolean {
  if (STEPS.has(typeName(node) ?? "")) return false;
  if (isSimple(node)) return true;
  const r = resolveNode(node);
  const small = (n: DescriptorNode, left: number) => splitFields(n, value).shown.every((field) => fitsInline(field.node, getAt(value, [field.key]), left));
  if (r.t === "object") return isCompact(typeName(node)) && small(node, depth);
  if (r.t !== "union" || depth === 0) return false;
  const chosen = chosenOf(r, value);
  if (chosen?.shape === "list") return false;
  return chosen?.shape !== "object" || small(chosen.node, depth - 1);
}

/** Whether the part at `path` opens as its own screen. A list stands on its parent's screen, a list in a list does not. */
export function isScreen(root: DescriptorNode, draft: Draft, path: Path): boolean {
  if (path.length === 0) return true;
  const node = nodeAt(root, draft, path);
  if (node === undefined) return false;
  if (resolveNode(node).t === "array") return typeof path[path.length - 1] === "number";
  return !fitsInline(node, getAt(draft, path));
}

/** The screens to go through from `base` to the part at `path` (the last one shows it). */
export function screensTo(root: DescriptorNode, draft: Draft, base: Path, path: Path): Path[] {
  const screens: Path[] = [base];
  for (let length = base.length + 1; length <= path.length; length++) {
    const prefix = path.slice(0, length);
    if (isScreen(root, draft, prefix)) screens.push(prefix);
  }
  return screens;
}

// -------------------------------------------------------------------------------------------------------------- words

const SUMMARIES: Readonly<Record<string, (value: unknown) => string>> = {
  AdversaryCost: costText,
  AdversaryFeatureUse: summarizeUse,
  AdversaryStep: stepSummary,
  CardUse: summarizeUse,
  Cost: costText,
  DiceExpr: diceText,
  Gate: gateText,
  Limit: limitText,
  NumberSource: numberText,
  Step: stepSummary,
};

const FIELDS_SAID = 4;

const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function fieldsText(node: DescriptorNode, value: unknown, depth: number): string {
  return splitFields(node, value)
    .shown.filter((field) => getAt(value, [field.key]) !== false)
    .slice(0, FIELDS_SAID)
    .map((field) => {
      const held = getAt(value, [field.key]);
      return held === true ? field.label : partText(field.node, held, field.key, depth + 1);
    })
    .filter((text) => text !== "")
    .join(", ");
}

/** A closed part in one line of words: the shared summary where there is one, else its kind and its main fields. */
export function partText(node: DescriptorNode, value: unknown, key = "", depth = 0): string {
  const summary = SUMMARIES[typeName(node) ?? ""];
  if (summary !== undefined) return upperFirst(summary(value));
  const r = resolveNode(node);
  switch (r.t) {
    case "string":
      return typeof value === "string" ? value : "";
    case "number":
    case "boolean":
    case "lit":
      return typeof value === "number" || typeof value === "boolean" || typeof value === "string" ? literalLabel(value, key) : "";
    case "union":
    case "enum": {
      const chosen = chosenOf(r, value, key);
      if (chosen === undefined) return "Not set";
      if (chosen.shape === "literal") return chosen.label;
      if (chosen.shape !== "object") return partText(chosen.node, value, key, depth);
      const more = depth > 1 ? "" : fieldsText(chosen.node, value, depth);
      return more === "" ? chosen.label : `${chosen.label}: ${more}`;
    }
    case "array":
    case "tuple": {
      const items = Array.isArray(value) ? value : [];
      if (items.length === 0) return "None yet";
      return `${items.length} ${itemNoun(key)}${items.length === 1 ? "" : "s"}`;
    }
    case "object":
    case "record":
      return depth > 1 ? "" : fieldsText(node, value, depth);
    case "ref":
      return "";
  }
}

/** What a list item is called on its row and its screen: "Use 2: Power Push", "Step 3". */
export function itemTitle(listKey: string, item: unknown, index: number): string {
  const title = `${upperFirst(itemNoun(listKey))} ${index + 1}`;
  const name = isObject(item) ? (listKey === "uses" ? (item.name ?? item.id) : item.label) : undefined;
  return (listKey === "uses" || listKey === "options") && typeof name === "string" && name !== "" ? `${title}: ${name}` : title;
}

/** The part's name as a screen heading. */
export function partTitle(draft: Draft, path: Path): string {
  const last = path[path.length - 1];
  if (typeof last === "number") return itemTitle(keyOf(path), getAt(draft, path), last);
  return last === undefined ? "Effects" : fieldLabel(last);
}

/** A list item's place in the whole entry, for its buttons ("Use 1, step 3"); a list inside a list says its item too. */
export function placeOf(path: Path): string {
  const place = itemPlace(path);
  const last = path[path.length - 1];
  return typeof last === "number" && typeof path[path.length - 2] === "number" ? `${place}, item ${last + 1}` : place;
}

/** "a step", "an ending". */
export const oneOf = (noun: string): string => `${/^[aeiou]/.test(noun) && noun !== "use" ? "an" : "a"} ${noun}`;
