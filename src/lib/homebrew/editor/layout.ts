// How the effect editor lays its forms out (plan homebrew, tracer HB14): a use's fields in sections that follow how a
// GM reads a feature ("When", "Who", "Pays and picks", "Roll", "What happens"), plain help per field that replaces the
// vocabulary's technical JSDoc where it reads badly, the named parts the editor gives their own heading and help
// (triggers, requirements, state checks, gates, targets, number choices, options, conditions and their ends and
// escapes, areas, upgrades), and which values sit on one compact row (dice: "2 d6 + 3"). The forms themselves stay
// generic (form.ts); this only arranges them. Shared with the phone (PH2). Pure: no React, no DOM, no descriptor.

/** One section of a use's form, with the field keys it holds, in order. */
export interface FormSection {
  id: string;
  title: string;
  keys: readonly string[];
}

/**
 * A use's sections (`CardUse`, `AdversaryFeatureUse`). A key a use has that no section names goes to "More" at the end,
 * so a field added to the vocabulary later still shows.
 */
const USE_SECTIONS: readonly FormSection[] = [
  { id: "name", title: "Name", keys: ["id", "name"] },
  { id: "when", title: "When it can be used", keys: ["activation", "needsSpotlight", "requires", "limit"] },
  { id: "who", title: "Who it targets", keys: ["targets", "rolledBy", "actor", "paidBy", "exclusive", "holdLimit"] },
  { id: "pays", title: "What it costs and what the player picks", keys: ["costs", "choices"] },
  { id: "roll", title: "The roll", keys: ["roll"] },
  { id: "does", title: "What happens", keys: ["steps", "mods", "modifiers"] },
];

const USE_TYPES = new Set(["CardUse", "AdversaryFeatureUse"]);

/** Whether a named type is laid out in sections (a use). */
export const hasSections = (typeName: string | undefined): boolean => typeName !== undefined && USE_TYPES.has(typeName);

/** The sections for an object's field keys (all of them, present and absent): empty sections dropped, the rest in "More". */
export function sectionsFor(keys: readonly string[]): FormSection[] {
  const placed = new Set<string>();
  const out: FormSection[] = [];
  for (const s of USE_SECTIONS) {
    const own = s.keys.filter((k) => keys.includes(k));
    own.forEach((k) => placed.add(k));
    if (own.length) out.push({ ...s, keys: own });
  }
  const rest = keys.filter((k) => !placed.has(k));
  if (rest.length) out.push({ id: "more", title: "More", keys: rest });
  return out;
}

/** The parts the editor names (acceptance of HB14): the type, its heading in the form and a plain help line. */
export interface NamedPart {
  type: string;
  title: string;
  help: string;
}

export const NAMED_PARTS: readonly NamedPart[] = [
  { type: "Trigger", title: "Trigger", help: "What sets it off: an attack against you, damage to an ally, a roll, a rest, the start of a scene." },
  { type: "AdversaryTrigger", title: "Trigger", help: "What sets the adversary's feature off." },
  { type: "Requirement", title: "Requirement", help: "Something that must be true before the use is offered." },
  { type: "AdversaryRequirement", title: "Requirement", help: "Something that must be true before the feature is offered." },
  { type: "StateCheck", title: "State check", help: "A state the engine reads itself (a condition, flying, a lasting effect, Hope)." },
  { type: "Gate", title: "Only when", help: "The step runs only when this holds (a hit, a success, a chosen option)." },
  { type: "TargetSpec", title: "Targets", help: "Who it can target: which side, within what range, and how many." },
  { type: "NumberChoice", title: "Number choice", help: "A number the player picks when using it (how many Hope to spend, how many targets)." },
  { type: "ChooseOption", title: "Option", help: "One option the player can choose, with the steps it runs." },
  { type: "AdversaryChooseOption", title: "Option", help: "One option, with the steps it runs." },
  { type: "ConditionRef", title: "Condition", help: "A standard condition (Vulnerable, Restrained, Hidden) or a named one." },
  { type: "EndEvent", title: "Ends when", help: "An event that ends it early (the bearer is hit, attacks, moves, the caster is hit)." },
  { type: "RollEnd", title: "Ends on a roll", help: "A roll that ends it (the bearer succeeds on a roll of a trait)." },
  { type: "Escape", title: "Escape", help: "How the bearer can break free: a roll against a Difficulty, or a cost." },
  { type: "AreaSpec", title: "Area", help: "A lasting area on the map: its centre, radius, who it affects and what happens inside." },
  { type: "Upgrade", title: "Upgrade", help: "A later card, level or feature that changes this effect's numbers or adds steps." },
  { type: "UpgradePatch", title: "Changes", help: "What the upgrade changes: the use limit, the die, the dice count, the range, extra steps or options." },
  { type: "UpgradeWhen", title: "When it applies", help: "What the character must have for the upgrade to apply." },
  { type: "Limit", title: "Use limit", help: "How often it can be used: per rest, long rest, session or scene." },
  { type: "Cost", title: "Cost", help: "What the character pays to use it." },
  { type: "Mod", title: "Modifier", help: "An always-on change to a number, a roll or a trait." },
];

const PARTS = new Map(NAMED_PARTS.map((p) => [p.type, p]));

/** The named part a type is, if any. */
export const namedPart = (typeName: string | undefined): NamedPart | undefined => (typeName === undefined ? undefined : PARTS.get(typeName));

/**
 * Plain help for fields whose JSDoc reads technically (it carries engine terms, book quotes or plan notes). Keys are
 * field names, the same in every type that has them; a field not here keeps its JSDoc's first sentence (form.ts).
 */
export const FIELD_HELP: Readonly<Record<string, string>> = {
  id: "A short name for this part, unique in the effect (letters, numbers and dashes). Other parts refer to it.",
  name: "The name the player sees on the Use button.",
  activation: "How it is used: an action, a reaction to a trigger, a rider on another roll, automatically, or always on.",
  requires: "What must be true before the use is offered.",
  limit: "How often it can be used.",
  choices: "Numbers the player picks when using it.",
  costs: "What the character pays to use it.",
  roll: "The roll the use makes, and against what.",
  targets: "Who it can target.",
  mods: "Always-on changes to numbers, rolls or traits.",
  steps: "What happens, in order.",
  when: "The step runs only when every one of these holds.",
  to: "Who the step happens to.",
  amount: "How many.",
  duration: "How long it lasts.",
  endsOn: "Events that end it early.",
  endsOnCaster: "Events on the caster that end it.",
  endsOnRoll: "A roll that ends it.",
  escape: "How the bearer can break free.",
  condition: "The condition it gives or checks.",
  label: "The words the player sees.",
  note: "A note shown to the GM; it changes nothing.",
  text: "The words shown at the table; the GM resolves them by hand.",
  upgrades: "Later cards, levels or features that change this effect.",
  options: "The options the player can choose from.",
  pick: "Which creatures the player picks for this step.",
  exclusive: "Only one creature can hold it at a time: a new use ends the previous one.",
  holdLimit: "Up to this many creatures can hold it at once; past that, the oldest ends.",
  area: "The shape the targets are in.",
  areaRange: "The radius of the shape.",
  range: "How far.",
  count: "How many.",
  side: "Which side.",
  trigger: "What sets it off.",
  difficulty: "The number to meet or beat.",
  check: "A state the engine reads itself; without it the player confirms the words.",
};

/** The help line for a field: the plain one above, else the vocabulary's own (already shortened). */
export const fieldHelp = (key: string, fallback: string): string => FIELD_HELP[key] ?? fallback;

/** Named types drawn on one compact row ("Count, Die, Plus" side by side). */
const COMPACT_TYPES = new Set(["DiceExpr"]);

/** Whether a named type's fields sit on one row (dice). */
export const isCompact = (typeName: string | undefined): boolean => typeName !== undefined && COMPACT_TYPES.has(typeName);
