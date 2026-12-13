// Reference checks for homebrew effects (plan homebrew, tracer HB2), run on a value whose shape is valid: ids that must be
// unique and names that must point at something inside the same entry. The runner looks choices and options up by id
// (RunContext.choices / options / optionals), so a duplicate or a dangling name would make a use silently do nothing.
// Pure: no imports besides the issue shape.
//
// Unique: use ids in an entry (in one adversary feature); `choices` ids, `choose` and `optional` step ids within a use
// (one namespace, the runner's pick ids); option ids within a `choose` step; feature names in an adversary's list.
// Must exist in the entry (any use, or an upgrade's added steps and options):
// - a `chosen` number (`{kind: "chosen", choice}`): a `choices` id;
// - a `chosen` gate (`{kind: "chosen", choice, option}`): a `choose` step and one of its options;
// - `distinctFrom` on a `choose` step: another `choose` step;
// - `useId` on an `exhaust` step and on an upgrade: a use; an upgrade's `patch.chooseId`: a `choose` step.
// Not checked: picks the table supplies at run time (`choice` on a `trait` / `weaponTrait` mod and a `setStance` step,
// `direction.choice` on `moveLimit`, a `delegate`'s `choiceFrom`: the player picks a trait, a stance, a Beastform, read
// from RunContext.options without a declared step, as Versatile Fighter, CB p.330, and Beastform, CB p.30, do), and
// names outside the entry: feature ids (`featureEffect`, `endEffect.of`), other features' options (`optionRemoved`),
// adversary ids (`summon`, `changeForm`).

import { formatPath, type EffectIssue, type Path } from "./issues";
import type { EffectKind } from "./types";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** What one entry (a card, a feature, one adversary feature) declares. */
interface Declared {
  uses: Set<string>;
  choices: Set<string>;
  chooses: Map<string, Set<string>>;
  optionals: Set<string>;
}

export function checkReferences(kind: EffectKind, value: unknown): EffectIssue[] {
  const issues: EffectIssue[] = [];
  const at = (path: Path, message: string) => issues.push({ path: formatPath(path), message });
  if (kind === "adversary" && Array.isArray(value)) {
    const names = new Set<string>();
    const ids = new Set<string>();
    value.forEach((entry, i) => {
      if (!isObj(entry)) return;
      const name = str(entry.feature);
      if (name !== undefined) {
        if (names.has(name)) at([i, "feature"], `Two features are named "${name}".`);
        names.add(name);
      }
      const id = str(entry.adversaryId);
      if (id !== undefined) ids.add(id);
      checkEntry(entry, [i], at);
    });
    if (ids.size > 1) at([], `Every feature must belong to the same adversary (found ${[...ids].map((x) => `"${x}"`).join(", ")}).`);
  } else if (isObj(value)) checkEntry(value, [], at);
  return issues;
}

function checkEntry(entry: Obj, base: Path, at: (path: Path, message: string) => void) {
  const declared: Declared = { uses: new Set(), choices: new Set(), chooses: new Map(), optionals: new Set() };
  const uses = Array.isArray(entry.uses) ? entry.uses : [];

  // 1. Declarations, with duplicates.
  uses.forEach((use, i) => {
    if (!isObj(use)) return;
    const path = [...base, "uses", i];
    const id = str(use.id);
    if (id !== undefined) {
      if (declared.uses.has(id)) at([...path, "id"], `Two uses have the id "${id}".`);
      declared.uses.add(id);
    }
    const picks = new Set<string>();
    const pick = (pickId: string, where: Path) => {
      if (picks.has(pickId)) at(where, `Two choices or steps of this use have the id "${pickId}".`);
      picks.add(pickId);
    };
    if (Array.isArray(use.choices)) {
      use.choices.forEach((c, j) => {
        const cid = isObj(c) ? str(c.id) : undefined;
        if (cid === undefined) return;
        pick(cid, [...path, "choices", j, "id"]);
        declared.choices.add(cid);
      });
    }
    walk(use, path, (o, p) => declareStep(o, p, declared, pick, at));
  });
  const upgrades = Array.isArray(entry.upgrades) ? entry.upgrades : [];
  upgrades.forEach((upgrade, i) => {
    if (!isObj(upgrade) || !isObj(upgrade.patch)) return;
    const path = [...base, "upgrades", i, "patch"];
    const patch = upgrade.patch;
    // Added steps declare into the entry; their ids may repeat a use's own (the upgrade adds to that use).
    walk(patch.extraSteps, [...path, "extraSteps"], (o, p) => declareStep(o, p, declared, () => undefined, at));
    const chooseId = str(patch.chooseId);
    if (chooseId !== undefined && Array.isArray(patch.extraOptions)) {
      const options = declared.chooses.get(chooseId) ?? new Set<string>();
      for (const option of patch.extraOptions) if (isObj(option) && str(option.id) !== undefined) options.add(option.id as string);
      declared.chooses.set(chooseId, options);
    }
  });

  // 2. References.
  const check = (o: Obj, p: Path) => {
    const kind = o.kind;
    const choice = str(o.choice);
    if (kind === "chosen" && choice !== undefined) {
      const option = str(o.option);
      if (option === undefined) {
        if (!declared.choices.has(choice)) at([...p, "choice"], `No choice has the id "${choice}".`);
      } else {
        const options = declared.chooses.get(choice);
        if (!options) at([...p, "choice"], `No "choose" step has the id "${choice}".`);
        else if (!options.has(option)) at([...p, "option"], `The "choose" step "${choice}" has no option "${option}".`);
      }
    }
    const distinctFrom = str(o.distinctFrom);
    if (kind === "choose" && distinctFrom !== undefined && !declared.chooses.has(distinctFrom)) {
      at([...p, "distinctFrom"], `No "choose" step has the id "${distinctFrom}".`);
    }
    const useId = str(o.useId);
    if (kind === "exhaust" && useId !== undefined && !declared.uses.has(useId)) at([...p, "useId"], `No use has the id "${useId}".`);
  };
  uses.forEach((use, i) => walk(use, [...base, "uses", i], check));
  upgrades.forEach((upgrade, i) => {
    if (!isObj(upgrade)) return;
    const path = [...base, "upgrades", i];
    const useId = str(upgrade.useId);
    if (useId !== undefined && !declared.uses.has(useId)) at([...path, "useId"], `No use has the id "${useId}".`);
    if (isObj(upgrade.patch)) {
      const chooseId = str(upgrade.patch.chooseId);
      if (chooseId !== undefined && !declared.chooses.has(chooseId)) at([...path, "patch", "chooseId"], `No "choose" step has the id "${chooseId}".`);
      walk(upgrade.patch.extraSteps, [...path, "patch", "extraSteps"], check);
    }
  });
}

/** Declares a `choose` or `optional` step met while walking a use. */
function declareStep(o: Obj, p: Path, declared: Declared, pick: (id: string, where: Path) => void, at: (path: Path, message: string) => void) {
  const id = str(o.id);
  if (id === undefined || !Array.isArray(o.options) || o.kind !== "choose") {
    if (o.kind === "optional" && id !== undefined && Array.isArray(o.steps)) {
      pick(id, [...p, "id"]);
      declared.optionals.add(id);
    }
    return;
  }
  pick(id, [...p, "id"]);
  const options = declared.chooses.get(id) ?? new Set<string>();
  const own = new Set<string>();
  o.options.forEach((option, j) => {
    const oid = isObj(option) ? str(option.id) : undefined;
    if (oid === undefined) return;
    if (own.has(oid)) at([...p, "options", j, "id"], `Two options of this step have the id "${oid}".`);
    own.add(oid);
    options.add(oid);
  });
  declared.chooses.set(id, options);
}

/** Calls `visit` on every object inside `value` (itself included), depth first. */
function walk(value: unknown, path: Path, visit: (o: Obj, path: Path) => void) {
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, [...path, i], visit));
  else if (isObj(value)) {
    visit(value, path);
    for (const [key, child] of Object.entries(value)) walk(child, [...path, key], visit);
  }
}
