// Words for the effect editor (plan homebrew, tracer HB11): camelCase names from the vocabulary in plain English.
// Shared by the forms (./form.ts) and the summaries (./summary.ts). Pure: no imports.

const WORDS: Readonly<Record<string, string>> = {
  hp: "HP",
  gm: "GM",
  pc: "PC",
  pcs: "PCs",
  id: "Id",
  d20: "d20",
};

/** `diceCount` -> "Dice count", `veryClose` -> "Very close", `hp` -> "HP". */
export function humanize(word: string): string {
  const parts = word
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((p) => WORDS[p.toLowerCase()] ?? p.toLowerCase());
  const text = parts.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Field labels that read better than the field's name. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  sides: "Die",
  dieSides: "Die",
  plus: "Plus",
  to: "Who",
  pick: "Picked creatures",
  when: "Only when",
  per: "Per",
  times: "Times",
  onFail: "On a failed save",
  onSuccess: "On a successful save",
  then: "If it passes",
  otherwise: "If it fails",
  mods: "Modifiers",
  requires: "Requirements",
  costs: "Costs",
  steps: "Steps",
  uses: "Uses",
  note: "Note",
  limit: "Use limit",
  activation: "Activation",
  roll: "Roll",
  targets: "Targets",
  choices: "Number choices",
  options: "Options",
};

/** The label of an object's field. */
export const fieldLabel = (key: string): string => FIELD_LABELS[key] ?? humanize(key);

const ITEM_NOUNS: Readonly<Record<string, string>> = {
  uses: "use",
  steps: "step",
  onFail: "step",
  onSuccess: "step",
  then: "step",
  otherwise: "step",
  extraSteps: "step",
  ifUnable: "step",
  attackerSteps: "step",
  onEnter: "step",
  onCross: "step",
  onActInside: "step",
  costs: "cost",
  costEach: "cost",
  mods: "modifier",
  requires: "requirement",
  when: "condition",
  modsWhen: "condition",
  options: "option",
  extraOptions: "option",
  choices: "number choice",
  upgrades: "upgrade",
  endsOn: "ending",
  endsOnCaster: "ending",
  table: "row",
  autoFail: "condition",
  values: "value",
};

/** What one item of a list field is called ("step", "cost", "condition"); "item" for any other list. */
export const itemNoun = (key: string): string => ITEM_NOUNS[key] ?? "item";

/**
 * A list item's place in words, unique in the entry: `["uses", 0, "steps", 2, "costs", 0]` -> "Use 1, step 3, cost 1".
 * The editor names its Move / Duplicate / Remove buttons with it.
 */
export function itemPlace(path: readonly (string | number)[]): string {
  const words: string[] = [];
  for (let i = 0; i < path.length; i++) {
    const part = path[i];
    const next = path[i + 1];
    if (typeof part === "string" && typeof next === "number") {
      words.push(`${itemNoun(part)} ${next + 1}`);
      i++;
    }
  }
  const text = words.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
