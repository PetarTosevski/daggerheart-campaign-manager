/**
 * Effects that trigger at the start of a session, run by `sessions.start` (plan homebrew HB22, docs/tasks/TASK-HB22.md;
 * user 2026-12-24: they run by themselves, a House rules switch turns that off).
 *
 * What runs: each ACTIVE character's loadout cards and held features (class to community, given homebrew ones, equipped
 * and carried homebrew items; `ownedHere`, so a replaced feature is left out) whose use has the trigger timing
 * `sessionStart`, in the campaign's version. `startPlan` (src/lib/domain/session-features/start-uses.ts) says whether a use
 * leaves nothing to decide; one that does waits for its player: nothing changes and the log names it.
 *
 * How: through the engine a use from the drawer or hand runs in: `cardActor`, the runners `run` / `runFeature` (limits,
 * upgrades, D5 delegation), `actorSheetAfter` for the holder and `writeSheetChanges` for the others. No map, no roll. The
 * uses run one after another on the sheets so far (the caller's: after the class hooks and the built-in session
 * features), so two effects on one sheet add up. Nothing is written here: the caller saves each sheet once, in the
 * session start's undo group. A use that is refused, or throws, changes nothing and is named; it never stops the start.
 *
 * Luckbringer (Halfling, CB p.64): its book use only names the built-in code (`delegate: luckbringer`), which
 * `sessionStartFeatures` runs for the book's version and a text-only copy, so those are skipped here. Everywhere else that
 * step gives its Hope here, once per holder (a copy with steps of its own that keeps it; HB17 switched the built-in off).
 */
import { ConvexError } from "convex/values";

import { run, type RunContext, type RunPlan, type RunRefusal } from "../../src/lib/domain/card-effects/run";
import { stressOverflowNotes } from "../../src/lib/domain/card-effects/rule-notes";
import type { CardEffect, CardUse, Step } from "../../src/lib/domain/card-effects/types";
import { LUCKBRINGER_FEATURE } from "../../src/lib/domain/class-features/built-in";
import { builtInOff } from "../../src/lib/domain/class-features/built-in-off";
import type { FeatureScope } from "../../src/lib/domain/class-features/types";
import type { Combatant } from "../../src/lib/domain/combat-actions/index";
import type { Rng } from "../../src/lib/domain/dice/index";
import { delegatedKeys } from "../../src/lib/domain/feature-effects/delegate";
import { holdingsFor, type OwnedFeature } from "../../src/lib/domain/feature-effects/owned";
import { featureEffectIn } from "../../src/lib/domain/feature-effects/passives";
import { runFeature, sheetNumbers } from "../../src/lib/domain/feature-effects/run";
import type { FeatureEffect } from "../../src/lib/domain/feature-effects/types";
import { applyUpgrades } from "../../src/lib/domain/feature-effects/upgrades";
import { grantExtraMove } from "../../src/lib/domain/rest/feature-moves";
import { holdsLuckbringer } from "../../src/lib/domain/session-features/holders";
import { sessionStartUses, startPlan, startsSession, WAIT_TEXT, type StartPicks, type WaitReason } from "../../src/lib/domain/session-features/start-uses";
import { RuleError } from "../../src/lib/errors/app-error";
import type { HomebrewOverlay } from "../../src/lib/homebrew/overlay";
import { entryEffectsOf } from "../../src/lib/homebrew/resolve/effects";
import { resolveCard } from "../../src/lib/homebrew/resolve/card";
import { resolveCardEffect } from "../../src/lib/homebrew/resolve/card-effect";
import type { HomebrewBase } from "../../src/lib/homebrew/types";
import type { RuleModes } from "../../src/lib/rules/registry";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import type { Doc, Id } from "../_generated/dataModel";
import { afterUnstoppable, endOnSheet } from "./cardRows";
import { actorSheetAfter, cardActor, handfulsOf, ownsEffect, pcCombatant, sheetModsOn, tokenKeyOf, writeSheetChanges, type Delegated } from "./cardRunner";
import { storedSheet } from "./characterSheet";
import { ownedHere } from "./featureOwned";
import { actorFill, expandedLimitKey, extraMoveGrantsOf, factsOf, giftsOf, giveTo, ownFacts, renameIds, storedLimitKey, withFeatureCaster } from "./featureRunner";
import { handSharedWithPlayers } from "./handSharing";
import { unshakableText, unshakePlan, type UnshakableRoll } from "./unshakable";

export type StartMember = { character: Doc<"characters">; sheet: CharacterSheet };

/** A line about one effect: `full` for the GM, `shown` for the session log every member reads (`hidden`: they differ). */
export type StartLine = { full: string; shown: string; hidden: boolean };

export type StartUsesResult = {
  /** The active characters' sheets after the effects, in the order given. */
  sheets: CharacterSheet[];
  lines: StartLine[];
  /** What the effects changed on the GM's Fear (within 0 to 12 from `gmFear`). */
  fearDelta: number;
  /** D4 Stress overflow on Manual: the GM's notes for the Stress the effects marked past a full track. */
  overflowNotes: string[];
};

/** One session-start use a character holds. */
type HeldUse = {
  name: string;
  text: string;
  id: string;
  use: CardUse;
  entry: { kind: "card"; effect: CardEffect } | { kind: "feature"; effect: FeatureEffect; held: readonly OwnedFeature[] };
};

/**
 * The most sheet writes the effects of one start make: a party of six fits about 42 effects that reach everyone. Past
 * it the rest is named, not run, so the mutation stays well inside its second (30 such effects took 150 to 500 ms on a
 * throttled laptop).
 */
export const MAX_START_WRITES = 300;

// ---------------------------------------------------------------- what each character holds

/** The Hope the built-in Luckbringer gives, as a step: "everyone in your party gains a Hope" (CB p.64). */
const partyHopeStep = (when: Step["when"]): Step => ({ kind: "hope", to: "selfAndAllies", change: "gain", amount: { kind: "fixed", value: 1 }, ...(when ? { when } : {}) });

const isPartyHope = (value: object): value is Extract<Step, { kind: "delegate" }> => {
  const step = value as { kind?: unknown; feature?: unknown };
  return step.kind === "delegate" && step.feature === "luckbringer";
};

/** `value` (a use, at any depth) with each `delegate: luckbringer` step as the Hope it names. */
function withPartyHope<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v: unknown) => withPartyHope(v)) as T;
  if (value === null || typeof value !== "object") return value;
  if (isPartyHope(value)) return partyHopeStep(value.when) as T;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withPartyHope(v as unknown)])) as T;
}

/** A homebrew row whose effect text does not read but names the start of a session. */
const unreadable = (row: HomebrewBase | undefined): boolean =>
  row?.effects !== undefined && row.effects.includes('"sessionStart"') && entryEffectsOf(row) === null;

/**
 * A character's session-start uses, cards first, then the features in drawer order; and the names of held homebrew
 * whose session-start effect can't be read. `builtIn`: also the Luckbringer that `sessionStartFeatures` runs (the
 * Manual notes name it too).
 */
function usesOf(sheet: CharacterSheet, campaign: Doc<"campaigns">, overlay: HomebrewOverlay, builtIn: boolean): { uses: HeldUse[]; broken: string[] } {
  const uses: HeldUse[] = [];
  const broken = new Set<string>();
  const guarded = (name: string, collect: () => void) => {
    try {
      collect();
    } catch {
      broken.add(name);
    }
  };
  const nameOf = (effect: { uses: readonly CardUse[] }, use: CardUse, name: string) => (sessionStartUses(effect).length > 1 ? `${name} (${use.name})` : name);

  for (const id of sheet.domainCards.loadout) {
    const row = overlay.cards.get(id);
    if (unreadable(row)) broken.add(row!.name);
    guarded(row?.name ?? id, () => {
      const card = resolveCard(overlay, id);
      const effect = resolveCardEffect(overlay, id);
      if (card === undefined || effect === undefined) return;
      for (const use of sessionStartUses(effect)) uses.push({ id, name: nameOf(effect, use, card.name), text: card.text, use, entry: { kind: "card", effect } });
    });
  }

  guarded("A homebrew feature", () => {
    const held = ownedHere(sheet, campaign, overlay);
    const builtInRuns = !builtInOff(overlay, LUCKBRINGER_FEATURE) && holdsLuckbringer(sheet);
    for (const f of held) {
      const row = overlay.features.get(f.featureId);
      if (unreadable(row)) broken.add(row!.name);
      if (f.featureId === LUCKBRINGER_FEATURE && builtInRuns && !builtIn) continue;
      guarded(f.name, () => {
        const entry = featureEffectIn(overlay, f.featureId);
        if (entry === undefined || !entry.uses.some(startsSession)) return;
        const effect: FeatureEffect = { ...entry, uses: entry.uses.map((u) => (startsSession(u) && delegatedKeys(u).includes("luckbringer") ? withPartyHope(u) : u)) };
        // The use as it runs, its upgrades applied (`runFeature` applies them to the entry the same way).
        const upgraded = applyUpgrades(effect, holdingsFor(sheet, held, effect.owner));
        for (const use of sessionStartUses(upgraded)) {
          if (f.uses !== undefined && !f.uses.includes(use.id)) continue;
          uses.push({ id: f.featureId, name: nameOf(upgraded, use, f.name), text: f.text, use, entry: { kind: "feature", effect, held } });
        }
      });
    }
  });

  // An item without a printed feature is held for its effect alone, so an unreadable one is in no list above.
  for (const id of [sheet.primaryWeaponId, sheet.secondaryWeaponId, sheet.armorId, ...sheet.inventory.map((line) => line.ref)]) {
    const row = id ? (overlay.weapons.get(id) ?? overlay.armor.get(id) ?? overlay.loot.get(id)) : undefined;
    if (unreadable(row)) broken.add(row!.name);
  }
  return { uses, broken: [...broken] };
}

// ---------------------------------------------------------------- what a use changed, in words

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const labelOf = (e: { text: string }) => e.text.split("; ")[0] ?? "";

/** What changed on one sheet, for the log. Read from the sheets, so caps and skipped marks are already in it. */
function changesOf(before: CharacterSheet, after: CharacterSheet, tokenKey: string): string[] {
  const out: string[] = [];
  const hope = after.hope - before.hope;
  if (hope !== 0) out.push(`${hope > 0 ? "gains" : "loses"} ${Math.abs(hope)} Hope`);
  const track = (delta: number, words: (n: number) => string) => {
    if (delta !== 0) out.push(`${delta > 0 ? "marks" : "clears"} ${words(Math.abs(delta))}`);
  };
  track(after.stress - before.stress, (n) => `${n} Stress`);
  track(after.hp - before.hp, (n) => count(n, "Hit Point"));
  track(after.armorMarked - before.armorMarked, (n) => count(n, "Armor Slot"));
  for (const c of after.conditions) if (!before.conditions.includes(c)) out.push(`is ${c[0]!.toUpperCase()}${c.slice(1)}`);
  for (const c of before.conditions) if (!after.conditions.includes(c)) out.push(`is no longer ${c[0]!.toUpperCase()}${c.slice(1)}`);
  const had = new Set(before.effects.map((e) => `${e.id}|${e.text}`));
  for (const e of after.effects) if (!had.has(`${e.id}|${e.text}`) && !after.conditions.some((c) => c === labelOf(e))) out.push(`gets “${labelOf(e)}”`);
  const tokens = (s: CharacterSheet) => (s.cardTokens ?? []).find((t) => t.cardId === tokenKey)?.count ?? 0;
  if (tokens(after) !== tokens(before)) out.push(`has ${count(tokens(after), "token")} on it`);
  const { favor } = after.classState;
  if (favor !== before.classState.favor && favor !== undefined) out.push(`has ${favor} Favor`);
  const focus = after.classState.martial?.focus;
  if (focus !== before.classState.martial?.focus && focus !== undefined) out.push(`has ${focus} Focus`);
  if (before.domainCards.loadout.length > after.domainCards.loadout.length) out.push("vaults the card");
  if (after.hpMax !== before.hpMax) out.push(`has ${after.hpMax} Hit Point slots`);
  if (after.stressMax !== before.stressMax) out.push(`has ${after.stressMax} Stress slots`);
  return out;
}

/** "everyone clears 1 Stress; Ash gains 1 Hope": the same words of several characters are said once. */
function sentence(changes: readonly { name: string; words: readonly string[] }[], party: number): string[] {
  const byWords = new Map<string, string[]>();
  for (const { name, words } of changes) for (const w of words) byWords.set(w, [...(byWords.get(w) ?? []), name]);
  return [...byWords].flatMap(([words, names]) => (party > 1 && names.length === party ? [`everyone ${words}`] : names.map((n) => `${n} ${words}`)));
}

// ---------------------------------------------------------------- running one use

/** What a refused or failed use says in the log. */
class Refused extends Error {}
/** A use that turned out to need its player while it ran (nothing was kept). */
class Waits extends Error {
  constructor(readonly reason: WaitReason) {
    super(reason);
  }
}

function refusalWords(r: RunRefusal): string {
  switch (r.reason) {
    case "exhausted":
      return `it is spent: ${r.detail}`;
    case "requirement":
      return "its condition isn't met";
    case "cost":
      return `short of ${r.detail}`;
    default:
      return r.detail;
  }
}

/** The plan steps the server writes for a use without a map, a cost or a roll; anything else waits for the player. */
function assertWritten(plan: RunPlan): void {
  for (const s of plan.steps) {
    switch (s.kind) {
      case "mark":
      case "clear":
      case "hope":
      case "fear":
      case "condition":
      case "clearCondition":
      case "effect":
      case "resource":
      case "tokens":
      case "toVault":
      case "exhaust":
      case "check":
      case "inventory":
        break;
      case "pay":
        if (s.costs.length > 0) throw new Waits("cost");
        break;
      case "hits":
        break;
      case "delegate":
        if (!s.done) throw new Waits("table");
        break;
      case "prompt":
        if (s.prompt === "manual") break;
        throw new Waits(s.prompt === "choose" || s.prompt === "split" ? "choice" : "table");
      default:
        throw new Waits("table");
    }
  }
}

type Table = {
  campaign: Doc<"campaigns">;
  overlay: HomebrewOverlay;
  modes: RuleModes;
  scope: FeatureScope;
  /** The active characters' ids in order, their names, and their sheets so far. */
  ids: readonly Id<"characters">[];
  names: ReadonlyMap<string, string>;
  sheets: Map<string, CharacterSheet>;
  combatants: WeakMap<CharacterSheet, Combatant>;
  gmFear: number;
  rng: Rng;
};

/** Runs a use through its engine with the server's picks; the plan, and the dice it rolled. */
function runUse(t: Table, self: Id<"characters">, held: HeldUse, picks: StartPicks): { plan: RunPlan; delegated?: Delegated; dice: string[] } {
  const { overlay } = t;
  const sheet = t.sheets.get(self)!;
  const others = t.ids.filter((id) => id !== self);
  const combatant = (id: string): Combatant => {
    const s = t.sheets.get(id)!;
    let c = t.combatants.get(s);
    if (c === undefined) {
      c = pcCombatant(id, s, overlay);
      t.combatants.set(s, c);
    }
    return c;
  };
  const base = cardActor(self, sheet, tokenKeyOf(held.id), undefined, t.modes.multiclassSpellcast, overlay);
  const actor = {
    ...base,
    ...(held.entry.kind === "feature" ? actorFill(sheet, sheetNumbers(sheet, t.scope), null) : {}),
    facts: { ...factsOf(sheet, false, overlay), ...ownFacts(sheet, held.id, overlay), armorMax: base.armorMax },
    featureUses: base.featureUses.map((u) => ({ ...u, key: expandedLimitKey(u.key, t.ids) })),
  };
  const who = (list: readonly string[]) => list.map((id) => (id === self ? actor : combatant(id)));
  const reached = [...new Set<string>([self, ...picks.targets, ...picks.picked, ...picks.allies])];
  const per = <T>(f: (s: CharacterSheet) => T): Record<string, T> => Object.fromEntries(reached.map((id) => [id, f(t.sheets.get(id)!)]));
  const dice: string[] = [];
  const context: Omit<RunContext, "useId"> = {
    actor,
    gmFear: t.gmFear,
    targets: who(picks.targets),
    picked: who(picks.picked),
    allies: who(picks.allies),
    options: picks.options,
    damageRules: t.modes,
    hopeOf: per((s) => s.hope),
    goldOf: per(handfulsOf),
    effectsOn: per((s) => s.effects.map(labelOf)),
    modsOn: per((s) => sheetModsOn(s, overlay)),
    // "equal to the number of PCs": the party, with no squares between them (a session starts off the map).
    creatures: t.ids.map((id) => ({ id, side: id === self ? ("self" as const) : ("ally" as const), pc: true })),
    rng: (sides) => {
      const n = t.rng(sides);
      dice.push(`d${sides}: ${n}`);
      return n;
    },
  };
  const { entry, use } = held;
  if (entry.kind === "card") {
    const result = run(entry.effect, { ...context, useId: use.id });
    if (!result.ok) throw new Refused(refusalWords(result));
    return { plan: result.plan, dice };
  }
  const result = runFeature(entry.effect, use.id, {
    ...context,
    sheet,
    overlay: t.overlay,
    others: others.map((id) => ({ characterId: id, sheet: t.sheets.get(id)! })),
    holdings: holdingsFor(sheet, entry.held, entry.effect.owner),
  });
  if (!result.ok) throw new Refused(refusalWords(result));
  return { plan: result.plan, delegated: { ...(result.sheet ? { sheet: result.sheet } : {}), others: result.others, rolls: result.rolls }, dice };
}

/**
 * Runs one use and puts its result on `t` (the sheets and the GM's Fear); returns the words for the log. Throws `Waits`,
 * `Refused` or the engine's error with `t` untouched.
 */
function applyUse(t: Table, self: Id<"characters">, held: HeldUse, picks: StartPicks): { words: string; writes: number; overflow: string[] } {
  const { overlay, rng } = t;
  const { plan: raw, delegated, dice } = runUse(t, self, held, picks);
  assertWritten(raw);
  const plan: RunPlan = { ...raw, actor: { ...raw.actor, featureUses: raw.actor.featureUses.map((u) => ({ ...u, key: storedLimitKey(u.key, t.ids) })) } };
  const before = t.sheets.get(self)!;
  const isPc = (id: string) => t.sheets.has(id);
  const nameOf = (id: string) => t.names.get(id) ?? "someone";
  const grants = extraMoveGrantsOf(plan);
  const gifts = giftsOf(plan, isPc);
  const said: string[] = [];
  const finish = (id: string, sheet: CharacterSheet, from: CharacterSheet): CharacterSheet => {
    let next = sheet;
    for (let i = 0; i < (grants.get(id) ?? 0); i++) next = grantExtraMove(next);
    const overflow = { excess: 0 };
    next = giveTo(next, gifts.byTarget.get(id) ?? [], overflow);
    if (overflow.excess > 0) said.push(`${nameOf(id)} can't carry ${count(overflow.excess, "handful")} of gold`);
    return withFeatureCaster(from, next, plan.cardId, self);
  };

  const next = new Map<string, CharacterSheet>();
  // The holder: as `resolveFeatureUse` writes the actor (an effect that ends when it is used again goes first).
  const again = endOnSheet(delegated?.sheet ?? before, { kind: "event", event: "usedAgain" }, { only: (e) => ownsEffect(e, plan.cardId), overlay });
  const rolled: UnshakableRoll[] = [];
  let own = actorSheetAfter(again.sheet, plan, self, held.name, { rng, out: rolled, overlay });
  if (plan.steps.some((s) => s.kind === "delegate")) own = afterUnstoppable(own);
  next.set(self, finish(self, own, before));
  said.push(...rolled.map((r) => `${nameOf(self)}: ${unshakableText(r)}`));

  for (const id of t.ids) {
    if (id === self) continue;
    const from = t.sheets.get(id)!;
    const start = delegated?.others.find((o) => o.characterId === id)?.sheet ?? from;
    // Nothing of the use reached this character.
    if (start === from && !plan.steps.some((s) => ("targetId" in s && s.targetId === id) || ("targetIds" in s && s.targetIds.includes(id)))) continue;
    let sheet = writeSheetChanges(start, plan.steps, id, plan.cardId, held.name, plan.exclusive, false, overlay);
    const c = plan.creatures.find((x) => x.id === id);
    if (c !== undefined) {
      const moved = (now: number, a: number | undefined, b: number | undefined, max: number) => Math.max(0, Math.min(max, now + (a ?? 0) - (b ?? 0)));
      sheet = {
        ...sheet,
        hp: moved(sheet.hp, c.after.hp, c.before.hp, sheet.hpMax),
        stress: moved(sheet.stress, c.after.stress, c.before.stress, sheet.stressMax),
        armorMarked: moved(sheet.armorMarked, c.after.armor, c.before.armor, Infinity),
      };
      const u = unshakePlan(start, sheet, plan, id, false, overlay, rng);
      if (u.roll) said.push(`${nameOf(id)}: ${unshakableText(u.roll)}`);
      sheet = u.sheet;
    }
    next.set(id, finish(id, sheet, from));
  }

  // Only changed sheets are kept, each checked against the sheet's own limits before anything is.
  const changed = [...next].filter(([id, sheet]) => JSON.stringify(sheet) !== JSON.stringify(t.sheets.get(id)));
  for (const [, sheet] of changed) storedSheet(sheet);

  const words = [
    ...sentence(changed.map(([id, sheet]) => ({ name: nameOf(id), words: changesOf(t.sheets.get(id)!, sheet, tokenKeyOf(held.id)) })), t.ids.length),
    ...(plan.gmFearDelta !== 0 ? [`the GM ${plan.gmFearDelta > 0 ? "gains" : "loses"} ${Math.abs(plan.gmFearDelta)} Fear`] : []),
    ...plan.steps.flatMap((s) => (s.kind === "delegate" && s.summary ? [renameIds(s.summary, t.names)] : [])),
    ...gifts.notes(nameOf),
    ...[...grants].map(([id, n]) => `${nameOf(id)}: ${n === 1 ? "an additional downtime move" : `${n} additional downtime moves`} at the next rest`),
    ...said,
    // The parts the engine leaves to the table, in the effect's own words.
    ...plan.steps.flatMap((s) => (s.kind === "prompt" && s.step?.kind !== "downtime" && !gifts.texts.has(s.text) ? [`at the table: ${s.text}`] : [])),
  ];
  for (const [id, sheet] of changed) t.sheets.set(id, sheet);
  t.gmFear += plan.gmFearDelta;
  return {
    words: `${words.length > 0 ? words.join("; ") : "nothing to change"}${dice.length > 0 ? ` (rolled ${dice.join(", ")})` : ""}`,
    writes: 1 + changed.length,
    overflow: stressOverflowNotes(plan.steps, t.modes.stressOverflow, (id) => t.names.get(id) ?? null),
  };
}

/** A failure in words: the engine's refusals as they say it, anything else (a malformed entry) in general. */
function failureWords(error: unknown): string {
  if (error instanceof Refused || error instanceof RuleError) return error.message;
  const data: unknown = error instanceof ConvexError ? error.data : undefined;
  const message = typeof data === "object" && data !== null ? (data as { message?: unknown }).message : undefined;
  return typeof message === "string" ? message : "its effect could not be run";
}

// ---------------------------------------------------------------- the session start

/**
 * Runs every active character's session-start uses on `active` (the sheets so far), in party order. Reads nothing and
 * writes nothing: the caller saves the sheets, adds `fearDelta` to the GM's Fear and logs the lines.
 *
 * A line of a character whose hand the other players may not see (`handSharedWithPlayers`, which also closes the feature
 * drawer to them) says in the shared log only that an effect ran or waits, never which.
 */
export function runSessionStartUses(input: {
  campaign: Doc<"campaigns">;
  active: readonly StartMember[];
  overlay: HomebrewOverlay;
  scope: FeatureScope;
  modes: RuleModes;
  gmFear: number;
  rng: Rng;
}): StartUsesResult {
  const { campaign, active, overlay } = input;
  const t: Table = {
    campaign,
    overlay,
    modes: input.modes,
    scope: input.scope,
    ids: active.map((m) => m.character._id),
    names: new Map(active.map((m) => [m.character._id as string, m.sheet.name])),
    sheets: new Map(active.map((m) => [m.character._id as string, m.sheet])),
    combatants: new WeakMap(),
    gmFear: input.gmFear,
    rng: input.rng,
  };
  const lines: StartLine[] = [];
  const overflowNotes: string[] = [];
  let writes = 0;
  for (const { character, sheet } of active) {
    const self = character._id;
    const hidden = !handSharedWithPlayers(campaign, character);
    const say = (full: string, short: string) => lines.push({ full, shown: hidden ? `${sheet.name}: a session-start effect ${short}` : full, hidden });
    const { uses, broken } = usesOf(sheet, campaign, overlay, false);
    for (const name of broken) say(`${sheet.name}'s ${name} did not run: its effect could not be read`, "did not run");
    for (const held of uses) {
      const title = `${sheet.name}'s ${held.name}`;
      try {
        if (writes >= MAX_START_WRITES) throw new Refused("too many effects for one session start");
        const plan = startPlan(held.use, self, t.ids.filter((id) => id !== self));
        if (!plan.ok) throw new Waits(plan.reason);
        const done = applyUse(t, self, held, plan);
        writes += done.writes;
        overflowNotes.push(...done.overflow);
        say(`${title}: ${done.words}`, "ran");
      } catch (error) {
        if (error instanceof Waits) say(`${title} waits for the player: ${WAIT_TEXT[error.reason]}`, "waits for the player");
        else say(`${title} did not run: ${failureWords(error)}`, "did not run");
      }
    }
  }
  return { sheets: active.map((m) => t.sheets.get(m.character._id)!), lines, fearDelta: t.gmFear - input.gmFear, overflowNotes };
}

/**
 * House rules' Session-start effects on Manual: one note per effect for the GM (Luckbringer's built-in Hope included),
 * with the effect's own words. Changes nothing.
 */
export function sessionStartReminders(campaign: Doc<"campaigns">, active: readonly StartMember[], overlay: HomebrewOverlay): { characterId: Id<"characters">; summary: string }[] {
  return active.flatMap(({ character, sheet }) => {
    const { uses, broken } = usesOf(sheet, campaign, overlay, true);
    return [
      ...uses.map((held) => ({ characterId: character._id, summary: `Session start, ${sheet.name}'s ${held.name}: ${held.text.replace(/\s+/g, " ").trim()}` })),
      ...broken.map((name) => ({ characterId: character._id, summary: `Session start, ${sheet.name}'s ${name}: its effect could not be read` })),
    ];
  });
}
