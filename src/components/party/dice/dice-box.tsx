"use client";

import { DiceBoundary } from "./boundary";
import { FateRoll } from "./free-roll";
import "./dice.css";

import { useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useHomebrewOverlay } from "@/components/homebrew/provider";
import { Label, Pill, SheetBox } from "@/components/party/sheet-ui";
import { BRAWLERS_STRIKE } from "@/lib/domain/class-features/classes/brawler";
import { derivedTraits } from "@/lib/domain/characters/derived";
import { withEffects } from "@/lib/domain/characters/effects";
import { rollOptions, weaponOverrides } from "@/lib/domain/class-features/hooks";
import { CLASS_FEATURES } from "@/lib/domain/class-features/index";
import type { FeatureScope, RollPrompt } from "@/lib/domain/class-features/types";
import { TYPED_MODIFIER_MAX, weaponDice } from "@/lib/domain/dice";
import { ikonisWeapon } from "@/lib/domain/dice/ikonis";
import { unconsciousBlocksActing, type UnconsciousMode } from "@/lib/domain/characters";
import type { RollRecord } from "@/lib/domain/duality";
import { holdsSlayer, holdsTide, SLAYER_STORE_PROMPT, slayerDice, tideTokens } from "@/lib/domain/session-features";
import { TRAIT_LABEL } from "@/lib/frames/extras/common";
import { consequence, earlierText, outcomeText, outcomeTone, partsText, poolLabel, signed } from "@/lib/party/roll-copy";
import { homebrewCounts } from "@/lib/domain/feature-effects/owned";
import { resolveWeapon } from "@/lib/homebrew/resolve/weapon";
import { TRAIT_IDS, type TraitId } from "@/lib/srd/types";
import { useIntent } from "@/lib/use-intent";
import { characterSheetSchema } from "@/lib/validation/characters";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { CharacterView } from "../../../../convex/characters";
import { play3d } from "./dice3d";
import { AdvantageStepper, BoardDiceToggles, CountStepper, DiceTiles } from "./parts";
import { canAnimate3d, useDiceSettings } from "./settings";
import { campaignDieMods, situationalDice } from "./situations";
import { SlayerOffer } from "./slayer";
import { playRollSound } from "./sound";
import { TagTeam } from "./tag-team";
import { FEAR_HIDDEN_LABEL, fearShown } from "@/components/combat-map/hud/fear/hidden";
import { helperCandidates } from "@/components/combat-map/hud/pick-attack/model";

type Mode = "action" | "reaction" | "damage";
type AttackWeapon = "primary" | "secondary" | "none";
/** `slayer`: how many of the roll's last dice are spent Slayer Dice (labelled "Slayer d6"). */
type Result = { id: number; entryId: Id<"actionLog">; roll: RollRecord; prompts: RollPrompt[]; label: string; fearGained?: number; slayer: number };

const SIDES = [4, 6, 8, 10, 12, 20] as const;
/** The most advantage or disadvantage dice one roll accepts (the domain's stepper limit). */
const ADVANTAGE_LIMIT = 6;
/** Rolls kept for the "Earlier" list, the newest included (the board keeps six). */
const HISTORY = 6;

const MODES = [
  ["action", "Action"],
  ["reaction", "Reaction"],
  ["damage", "Damage"],
] as const;

function toInt(raw: string): number | undefined {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : undefined;
}

/** Unavailable characters can't roll (decision 9; the server refuses too). C4 Manual: an unconscious PC still rolls. */
function isUnavailable(character: CharacterView, unconscious: UnconsciousMode | undefined): boolean {
  return character.status === "dead" || character.status === "away" || unconsciousBlocksActing(character.sheet, unconscious);
}

/** Prompts after a roll (Strange Patterns, Favor): each choice is a button that answers through the feature (`classFeatures.use`). */
function RollPrompts({ characterId, prompts }: { characterId: Id<"characters">; prompts: RollPrompt[] }) {
  const answer = useIntent(api.classFeatures.use);
  const [answered, setAnswered] = useState<Record<string, string>>({});
  // The Slayer choice answers through rolls.storeSlayerDie (SlayerOffer, fed by rolls.pendingChoices), not a class feature.
  return prompts.filter((p) => p.key !== SLAYER_STORE_PROMPT).map((p) => (
    <div key={p.key} className="dc-prompt sh-small" role="group" aria-label={p.text}>
      <span>{p.text}</span>
      {answered[p.key] ? (
        <span className="italic" role="status">
          {answered[p.key]}
        </span>
      ) : (
        p.choices.map((c) => (
          <Pill
            key={c.key}
            disabled={answer.pending}
            onClick={() =>
              void answer.fire({ characterId, featureKey: p.featureKey, params: { choice: c.key } }).then((out) => {
                if (out) setAnswered((a) => ({ ...a, [p.key]: out.summary }));
              })
            }
          >
            {c.label}
          </Pill>
        ))
      )}
      {answer.error ? (
        <span role="alert" className="dc-error">
          {answer.error}
        </span>
      ) : null}
    </div>
  ));
}

/** A board chip around a real checkbox (Experiences, features, attack). */
function Chip({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  return (
    <label className="dc-chip">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

/**
 * The dice box on the sheet, in the board's dice toolbar format: action, reaction and damage rolls, server-rolled
 * server-rolled, with Experiences, features, help dice and Tag Team under "Roll options".
 */
export function DiceBox({ campaignId, character, hopeAndFear }: { campaignId: Id<"campaigns">; character: CharacterView; hopeAndFear: boolean }) {
  const view = character.sheet;
  const sheet = useMemo(() => {
    const parsed = characterSheetSchema.safeParse(view);
    return parsed.success ? parsed.data : null;
  }, [view]);
  // One subscription with the ruleModes read below (Convex dedupes the same query and args).
  const unconsciousMode = useQuery(api.ruleSettings.get, { campaignId })?.modes.unconscious;
  const unavailable = isUnavailable(character, unconsciousMode);
  const overlay = useHomebrewOverlay();
  // dcm-hnbk: the traits with effects and passive bonuses (Beastform, CB p.30/32), as the Attack bar and the server's roll
  // read them: in the campaign's version while it has homebrew (HB21).
  const traits = useMemo(
    () => (sheet ? derivedTraits(withEffects(sheet), homebrewCounts(sheet, overlay) ? { hopeAndFear, ikonis: false, overlay } : undefined) : view.traits),
    [sheet, overlay, hopeAndFear, view.traits],
  );

  const [mode, setMode] = useState<Mode>("action");
  const [trait, setTrait] = useState<TraitId>("agility");
  const [modifier, setModifier] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [experienceIds, setExperienceIds] = useState<string[]>([]);
  // Net advantage: + advantage dice, − disadvantage dice.
  const [edge, setEdge] = useState(0);
  const [help, setHelp] = useState(0);
  // Rule switches WR, R7 Book (CB p.90): the PCs ticked as helping (each spends 1 Hope on the server).
  const [helpers, setHelpers] = useState<Id<"characters">[]>([]);
  // dcm-vx5n: the enemies this action roll is made at (optional).
  const [targetIds, setTargetIds] = useState<Id<"combatTokens">[]>([]);
  // Whether Roll options was opened once: the target list is read from then on, so a pick stays when they fold.
  const [optionsSeen, setOptionsSeen] = useState(false);
  const [attack, setAttack] = useState(false);
  const [attackWeaponPick, setAttackWeapon] = useState<AttackWeapon>("primary");
  const [ikonisAttack, setIkonisAttack] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [source, setSource] = useState("primary");
  const [customCount, setCustomCount] = useState("1");
  const [customSides, setCustomSides] = useState<number>(6);
  const [critical, setCritical] = useState(false);
  // Session features (U3, U5): local form state until the roll, reset after it.
  const [slayerSpend, setSlayerSpend] = useState(0);
  const [tideSpend, setTideSpend] = useState(0);
  // E1.4b (dcm-hqk1): the situations ticked for this roll ("In conversation", Reliable Backup, CB p.43).
  const [situations, setSituations] = useState<string[]>([]);
  // Journal JF2 (dcm-z9rz.28): 'Social roll' marks this roll social (a Social scene does it on the server anyway).
  const [social, setSocial] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [history, setHistory] = useState<Result[]>([]);
  const [rolling, setRolling] = useState(false);
  const seq = useRef(0);
  const stage = useRef<HTMLDivElement>(null);
  const [settings] = useDiceSettings();
  const advantage = Math.max(0, edge);
  const disadvantage = Math.max(0, -edge);

  const actionRoll = useIntent(api.rolls.actionRoll);
  const damageRoll = useIntent(api.rolls.damageRoll);
  const pending = actionRoll.pending || damageRoll.pending;
  const error = actionRoll.error ?? damageRoll.error;

  // GM Fear at the right of the toolbar, as on the board (players see it on the dashboard too).
  const fear = useQuery(api.campaigns.fear, { campaignId });
  // The Motherboard module (null in other frames): the Ikonis replaces weapons there (CB 301).
  const extras = useQuery(api.characterExtras.get, { characterId: character._id });
  // The open Slayer choice and a Tag Team Roll waiting for its pick, whoever rolled (U2, U9).
  const choices = useQuery(api.rolls.pendingChoices, { characterId: character._id });
  // Roll options start closed (dcm-bxp.40); a Tag Team Roll waiting for its pick opens them, so the pick is in view.
  const opts = useRef<HTMLDetailsElement>(null);
  const tagTeamEntry = choices?.tagTeam?.entryId;
  useEffect(() => {
    if (tagTeamEntry && opts.current) opts.current.open = true;
  }, [tagTeamEntry]);
  // Rule switches WR: R2 / R6 / R7 change what the box offers (Book until loaded).
  const ruleModes = useQuery(api.ruleSettings.get, { campaignId })?.modes;
  const helpBook = (ruleModes?.helpAnAlly ?? "book") === "book";
  const experienceFree = ruleModes?.experienceCost === "manual";
  const party = useQuery(api.charactersReads.listByCampaign, helpBook && mode === "action" ? { campaignId } : "skip");
  const helperChoices = helperCandidates(party ?? [], character._id);
  const pickedHelpers = helpers.filter((id) => helperChoices.some((h) => h.characterId === id));
  const targetChoices = useQuery(api.combatActionsReads.forRoll, optionsSeen && mode === "action" && !unavailable ? { campaignId, characterId: character._id } : "skip") ?? [];
  const pickedTargets = targetIds.filter((id) => targetChoices.some((t) => t.tokenId === id));
  const motherboard = extras?.motherboard ?? null;
  // Plan homebrew HB18: the campaign's weapons, features and effects (its version in the book's place).
  const scope: FeatureScope = { hopeAndFear, ikonis: motherboard !== null, overlay };
  const ikonis = motherboard && sheet ? ikonisWeapon(motherboard.ikonis, motherboard.installed, sheet.level, sheet.proficiency) : null;
  const overrides = sheet ? weaponOverrides(sheet, CLASS_FEATURES, scope) : [];
  const allOptions = sheet ? rollOptions(sheet, mode, CLASS_FEATURES, scope) : [];
  // Brawler's Strike as a primary weapon is listed once, as the I Am the Weapon override, when that applies (HF 10).
  const strikeOverride = overrides.some((o) => o.key === "brawlersStrike");
  const weaponIn = (id: string | undefined) => (id ? resolveWeapon(overlay, id) : undefined);
  const weapons = [
    { key: "primary", id: view.primaryWeaponId },
    { key: "secondary", id: view.secondaryWeaponId },
  ].flatMap(({ key, id }) => {
    const w = weaponIn(id);
    if (!w || (w.id === BRAWLERS_STRIKE && strikeOverride)) return [];
    try {
      const { dice, flat } = weaponDice(w.damage, view.proficiency, w.id === BRAWLERS_STRIKE);
      return [{ key, label: `${key === "primary" ? "Primary" : "Secondary"}: ${w.name}${w.homebrew ? " · Homebrew" : ""} (${poolLabel(dice, flat)})`, dice }];
    } catch {
      return [];
    }
  });
  const ikonisLabel = ikonis ? `Ikonis: ${ikonis.label} (${poolLabel(ikonis.dice, ikonis.flat)})` : "";
  const sources = [...weapons.map((w) => w.key), ...(ikonis ? ["ikonis"] : []), ...overrides.map((o) => o.key), "custom"];
  const damageSourceKey = sources.includes(source) ? source : sources[0]!;
  // Physical-only options (Combat Training, CB 48) are left out for a magic damage source, as the server does.
  const magicSource =
    mode === "damage" &&
    ((damageSourceKey === "primary" || damageSourceKey === "secondary"
      ? weaponIn(damageSourceKey === "primary" ? view.primaryWeaponId : view.secondaryWeaponId)?.damageType
      : overrides.find((o) => o.key === damageSourceKey)?.damageType) === "magic");
  const options = allOptions.filter((o) => !(o.physicalOnly && magicSource));
  const useIkonis = mode === "action" && ikonisAttack && ikonis !== null;
  // dcm-6qrn: the picked weapon falls back to "none" when that slot is empty (derived, never copied into state).
  const attackWeapon: AttackWeapon = attackWeaponPick === "primary" && !view.primaryWeaponId ? (view.secondaryWeaponId ? "secondary" : "none") : attackWeaponPick === "secondary" && !view.secondaryWeaponId ? "none" : attackWeaponPick;
  const weaponSlot = attackWeapon === "none" ? null : attackWeapon;
  const rollTrait = useIkonis && ikonis.trait ? ikonis.trait : trait;
  // '+ Slayer Dice' on attack and damage rolls while the pool holds dice (K2); '+ Tide tokens' on action rolls, only
  // for a Know the Tide holder, never shown (not even disabled) to anyone else (U5).
  const slayerPool = sheet ? slayerDice(sheet) : 0;
  const showSlayer = sheet !== null && holdsSlayer(sheet) && slayerPool > 0 && (mode === "damage" || (mode === "action" && (attack || useIkonis)));
  const slayerCount = showSlayer ? Math.min(slayerSpend, slayerPool) : 0;
  const tideHeld = sheet ? tideTokens(sheet) : 0;
  const showTide = sheet !== null && holdsTide(sheet) && mode === "action";
  const tideCount = showTide ? Math.min(tideSpend, tideHeld) : 0;
  // E1.4b (dcm-hqk1): a held situational Hope Die (Reliable Backup's d20) is offered on a Presence Roll only.
  const situational = mode !== "damage" && rollTrait === "presence" ? situationalDice(view.effects, campaignDieMods(overlay)) : [];
  const ticked = situations.filter((x) => situational.some((o) => o.situation === x));

  /** What the result row says the roll was: "Presence +2 action roll vs 12", "Primary: Rapier (1d8) · Waxing Moon +2 · critical". */
  function rollLabel(): string {
    if (mode === "damage") {
      const name =
        weapons.find((w) => w.key === damageSourceKey)?.label ??
        (damageSourceKey === "ikonis" ? ikonisLabel : (overrides.find((o) => o.key === damageSourceKey)?.label ?? `${toInt(customCount) ?? 0}d${customSides}`));
      // Automatic options (Waxing Moon +2, dcm-bxp.66) are added by the server without a pick: the label names them.
      const auto = options.filter((o) => o.auto).map((o) => ` · ${o.label}`).join("");
      return `${name}${auto}${critical ? " · critical" : ""}`;
    }
    const diff = toInt(difficulty);
    const tide = tideCount > 0 ? ` · Know the Tide +${tideCount}` : "";
    return `${TRAIT_LABEL[rollTrait]} ${signed(traits[rollTrait])} ${mode} roll${diff !== undefined ? ` vs ${diff}` : ""}${tide}`;
  }

  /** " · Slayer d6 ×2 (4, 6)": the spent Slayer Dice, the roll's last dice. */
  function slayerText(roll: RollRecord, n: number): string {
    if (n === 0) return "";
    const values = roll.dice.slice(-n).map((d) => d.value);
    return ` · Slayer d6${n > 1 ? ` ×${n}` : ""} (${values.join(", ")})`;
  }

  async function show(entryId: Id<"actionLog">, roll: RollRecord, prompts: RollPrompt[], label: string, slayer: number, fearGained?: number) {
    const animate = canAnimate3d(settings) && stage.current !== null;
    if (animate) setRolling(true);
    const shown = animate && (await play3d(stage.current!, { dice: roll.dice, sound: settings.sound }));
    setRolling(false);
    if (!shown && settings.sound) playRollSound();
    seq.current += 1;
    const entry: Result = { id: seq.current, entryId, roll, prompts, label: label + slayerText(roll, slayer), slayer, ...(fearGained !== undefined ? { fearGained } : {}) };
    setResult(entry);
    setHistory((h) => [entry, ...h].slice(0, HISTORY));
  }

  async function roll() {
    setResult(null);
    const label = rollLabel();
    const mod = toInt(modifier) ?? 0;
    const picked = chosen.filter((k) => options.some((o) => o.key === k));
    if (mode === "damage") {
      const damageSource =
        damageSourceKey === "primary" || damageSourceKey === "secondary"
          ? { kind: "weapon" as const, slot: damageSourceKey === "primary" ? ("primary" as const) : ("secondary" as const) }
          : damageSourceKey === "custom"
            ? { kind: "dice" as const, dice: [{ count: toInt(customCount) ?? 0, sides: customSides }] }
            : damageSourceKey === "ikonis"
              ? { kind: "ikonis" as const }
              : { kind: "override" as const, key: damageSourceKey };
      const args = { source: damageSource, critical, modifier: mod, options: picked, ...(slayerCount > 0 ? { slayerDice: slayerCount } : {}) };
      const out = await damageRoll.fire({ characterId: character._id, ...args });
      if (out) {
        setSlayerSpend(0);
        await show(out.entryId, out.roll, [], label, slayerCount);
      }
      return;
    }
    const diff = toInt(difficulty);
    const args = {
      kind: mode,
      trait,
      modifier: mod,
      ...(diff !== undefined ? { difficulty: diff } : {}),
      experienceIds,
      advantage,
      disadvantage,
      // WR (R7): Book names the helpers (intents only), Manual sends the counter.
      help: mode === "reaction" || helpBook ? 0 : help,
      ...(mode === "action" && helpBook && pickedHelpers.length > 0 ? { helpers: pickedHelpers } : {}),
      ...(mode === "action" && pickedTargets.length > 0 ? { targetTokenIds: pickedTargets } : {}),
      attack: mode === "action" && (attack || useIkonis),
      // dcm-6qrn (user answer 2026-10-31): an attack roll names its weapon, or none (a non-weapon attack).
      ...(mode === "action" && attack && !useIkonis && weaponSlot !== null ? { weapon: weaponSlot } : {}),
      options: picked,
      ...(useIkonis ? { ikonis: true } : {}),
      ...(slayerCount > 0 ? { slayerDice: slayerCount } : {}),
      ...(tideCount > 0 ? { tideTokens: tideCount } : {}),
      ...(ticked.length > 0 ? { situations: ticked } : {}),
      ...(social ? { social: true } : {}),
    };
    const out = await actionRoll.fire({ characterId: character._id, ...args });
    if (out) {
      setSlayerSpend(0);
      setTideSpend(0);
      setSituations([]);
      setSocial(false);
      setHelpers([]);
      setTargetIds([]);
      await show(out.entryId, out.roll, out.prompts, label, slayerCount, out.fearGained);
    }
  }

  // WR (R6 Manual): Experiences cost no Hope, so they never block the roll.
  const hopeCost = experienceFree ? 0 : experienceIds.length;
  const notEnoughHope = mode !== "damage" && hopeCost > view.hope;
  const modifierTooBig = Math.abs(toInt(modifier) ?? 0) > TYPED_MODIFIER_MAX;
  const canRoll = !(unavailable || pending || notEnoughHope || modifierTooBig);
  const earlier = history.slice(1);
  // R2 / R3 Manual (dcm-bxp.134.6): the line says what the server applied, not the Book's gains.
  const consequenceLine = result ? consequence(result.roll, result.fearGained, fear === null, ruleModes?.criticalSuccess === "manual", ruleModes?.hopeFearFromRolls === "manual") : "";

  const modField = (
    <label className="dc-field dc-narrow">
      <Label>Mod</Label>
      <input className="dc-in" inputMode="numeric" placeholder="+0" value={modifier} onChange={(e) => setModifier(e.target.value.replace(/[^0-9+-]/g, "").slice(0, 3))} />
    </label>
  );

  return (
    <SheetBox label="Dice" className="dc-box">
      {unavailable ? (
        <p className="sh-small m-0 italic" role="status">
          {view.name} can’t roll right now (dead, away or unconscious).
        </p>
      ) : null}
      <div className="dc-bar">
        <h3 className="sh-h dc-h">
          <span aria-hidden="true">🎲 </span>Dice
        </h3>
        <div className="dc-seg" role="radiogroup" aria-label="Roll type">
          {MODES.map(([key, label]) => (
            <label key={key} className="dc-seg-opt">
              <input type="radio" name={`mode-${character._id}`} className="sr-only" checked={mode === key} onChange={() => setMode(key)} />
              {label}
            </label>
          ))}
        </div>

        {mode === "damage" ? (
          <>
            <label className="dc-field dc-source">
              <Label>Damage source</Label>
              <select className="dc-in" value={damageSourceKey} onChange={(e) => setSource(e.target.value)}>
                {weapons.map((w) => (
                  <option key={w.key} value={w.key}>
                    {w.label}
                  </option>
                ))}
                {ikonis ? <option value="ikonis">{ikonisLabel}</option> : null}
                {overrides.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
                <option value="custom">Other dice (spell, feature)</option>
              </select>
            </label>
            {damageSourceKey === "custom" ? (
              <>
                <label className="dc-field dc-narrow">
                  <Label>Dice count</Label>
                  <input className="dc-in" inputMode="numeric" value={customCount} onChange={(e) => setCustomCount(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))} />
                </label>
                <label className="dc-field dc-narrow">
                  <Label>Die</Label>
                  <select className="dc-in" value={customSides} onChange={(e) => setCustomSides(Number(e.target.value))}>
                    {SIDES.map((s) => (
                      <option key={s} value={s}>
                        d{s}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : null}
            {modField}
            <label className="dc-toggle dc-crit" title="Critical hit: adds the dice’s maximum">
              <input type="checkbox" checked={critical} onChange={(e) => setCritical(e.target.checked)} />
              <span aria-hidden="true">{critical ? "✓ " : ""}</span>
              Critical hit<span aria-hidden="true">{critical ? " (+max dice)" : "?"}</span>
            </label>
            <Pill variant="solid" className="dc-go" disabled={!canRoll} onClick={() => void roll()}>
              {pending ? (
                "Rolling…"
              ) : (
                <>
                  <span aria-hidden="true">⚔ </span>Roll damage
                </>
              )}
            </Pill>
          </>
        ) : (
          <>
            <label className="dc-field dc-trait">
              <Label>Trait</Label>
              <select className="dc-in" value={rollTrait} disabled={useIkonis && ikonis.trait !== null} onChange={(e) => setTrait(e.target.value as TraitId)}>
                {TRAIT_IDS.map((t) => (
                  <option key={t} value={t}>
                    {TRAIT_LABEL[t]} {signed(traits[t])}
                  </option>
                ))}
              </select>
            </label>
            {modField}
            <label className="dc-field dc-narrow dc-diff">
              <Label>Difficulty</Label>
              <input className="dc-in" inputMode="numeric" placeholder="—" title="The GM’s call" value={difficulty} onChange={(e) => setDifficulty(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))} />
            </label>
            <AdvantageStepper value={edge} limit={ADVANTAGE_LIMIT} onChange={setEdge} />
            <Pill variant="roll" className="dc-go" disabled={!canRoll} onClick={() => void roll()}>
              {pending ? "Rolling…" : "Roll Hope & Fear"}
            </Pill>
          </>
        )}

        <div className="dc-end">
          <BoardDiceToggles />
          {fear !== undefined ? (
            <span className="sh-small dc-fear" {...(fear === null ? { "aria-label": `GM Fear: ${FEAR_HIDDEN_LABEL}` } : {})}>
              GM Fear <strong data-testid="dice-fear-value">{fearShown(fear)}</strong>
            </span>
          ) : null}
        </div>
      </div>

      {notEnoughHope || modifierTooBig ? (
        <p className="sh-small dc-note m-0">
          {notEnoughHope ? "Not enough Hope for those Experiences. " : ""}
          {modifierTooBig ? `The modifier goes from −${TYPED_MODIFIER_MAX} to +${TYPED_MODIFIER_MAX}.` : ""}
        </p>
      ) : null}
      <p aria-live="polite" className="dc-error m-0 empty:hidden">
        {error}
      </p>

      <details ref={opts} className="dc-opts" onToggle={(e) => (e.currentTarget.open ? setOptionsSeen(true) : undefined)}>
        <summary className="sh-lbl">Roll options</summary>
        <div className="dc-opts-row">
          {mode !== "damage" && view.experiences.length > 0 ? (
            <fieldset className="dc-group">
              <legend className="sh-lbl">{experienceFree ? "Experiences" : "Experiences (1 Hope each)"}</legend>
              {view.experiences.map((e) => (
                <Chip key={e.id} checked={experienceIds.includes(e.id)} onChange={(on) => setExperienceIds((ids) => (on ? [...ids, e.id] : ids.filter((id) => id !== e.id)))}>
                  {e.name} (+{e.value})
                </Chip>
              ))}
            </fieldset>
          ) : null}
          {mode === "action" ? (
            <div className="dc-group">
              <Chip checked={attack} onChange={setAttack}>
                Attack roll
              </Chip>
              {attack && !useIkonis ? (
                <label className="dc-field">
                  <Label>Weapon</Label>
                  <select className="dc-in" value={attackWeapon} onChange={(e) => setAttackWeapon(e.target.value as AttackWeapon)}>
                    {view.primaryWeaponId ? <option value="primary">Primary weapon</option> : null}
                    {view.secondaryWeaponId ? <option value="secondary">Secondary weapon</option> : null}
                    <option value="none">No weapon</option>
                  </select>
                </label>
              ) : null}
              {ikonis ? (
                <Chip checked={ikonisAttack} onChange={setIkonisAttack}>
                  Ikonis attack ({ikonis.label}
                  {ikonis.attack ? `, +${ikonis.attack}` : ""}
                  {ikonis.advantage ? ", advantage" : ""})
                </Chip>
              ) : null}
              {helpBook ? null : <CountStepper label="Help dice" value={help} max={ADVANTAGE_LIMIT} onChange={setHelp} />}
            </div>
          ) : null}
          {mode === "action" && helpBook && helperChoices.length > 0 ? (
            <fieldset className="dc-group" data-testid="dice-helpers">
              <legend className="sh-lbl">Helped by (1 Hope each, +d6)</legend>
              {helperChoices.map((h) => (
                <Chip key={h.characterId} checked={pickedHelpers.includes(h.characterId)} onChange={(on) => setHelpers((ids) => (on ? [...ids, h.characterId] : ids.filter((id) => id !== h.characterId)))}>
                  {h.name} ({h.hope} Hope)
                </Chip>
              ))}
            </fieldset>
          ) : null}
          {mode === "action" && targetChoices.length > 0 ? (
            <fieldset className="dc-group" data-testid="dice-targets">
              <legend className="sh-lbl">Rolling at (optional)</legend>
              {targetChoices.map((t) => (
                <Chip key={t.tokenId} checked={pickedTargets.includes(t.tokenId)} onChange={(on) => setTargetIds((ids) => (on ? [...ids, t.tokenId] : ids.filter((id) => id !== t.tokenId)))}>
                  {t.name}
                </Chip>
              ))}
            </fieldset>
          ) : null}
          {mode !== "damage" ? (
            <div className="dc-group">
              <Chip checked={social} onChange={setSocial}>
                Social roll
              </Chip>
            </div>
          ) : null}
          {situational.length > 0 ? (
            <div className="dc-group" data-testid="dice-situations">
              {situational.map((o) => (
                <Chip key={o.situation} checked={ticked.includes(o.situation)} onChange={(on) => setSituations((xs) => (on ? [...xs, o.situation] : xs.filter((x) => x !== o.situation)))}>
                  In conversation: use {o.label} (d{o.sides} Hope Die)
                </Chip>
              ))}
            </div>
          ) : null}
          {showSlayer || showTide ? (
            <div className="dc-group dc-session">
              {showSlayer ? (
                <span className="dc-session-item">
                  <CountStepper label="Slayer Dice to spend" value={slayerCount} max={slayerPool} onChange={setSlayerSpend} />
                  <span className="sh-small dc-held">{slayerPool} held</span>
                </span>
              ) : null}
              {showTide ? (
                <span className="dc-session-item">
                  <CountStepper label="Tide tokens to spend" value={tideCount} max={tideHeld} onChange={setTideSpend} />
                  <span className="sh-small dc-held">{tideHeld} held (+1 each)</span>
                </span>
              ) : null}
            </div>
          ) : null}
          {options.length > 0 ? (
            <fieldset className="dc-group">
              <legend className="sh-lbl">Features</legend>
              {options.map((o) =>
                o.auto ? (
                  <span key={o.key} className="dc-chip on static">
                    {o.label} (always)
                  </span>
                ) : (
                  <Chip key={o.key} checked={chosen.includes(o.key)} onChange={(on) => setChosen((ks) => (on ? [...ks, o.key] : ks.filter((k) => k !== o.key)))}>
                    {o.label}
                    {o.cost?.hope ? ` (${o.cost.hope} Hope)` : ""}
                  </Chip>
                ),
              )}
            </fieldset>
          ) : null}
          <div className="dc-group">
            <TagTeam campaignId={campaignId} character={character} disabled={unavailable} pending={choices?.tagTeam ?? null} />
          </div>
          {/* Rule switches OFT: Fate rolls (CB p.168, optional) live in every player's dice box. */}
          <div className="dc-group">
            <DiceBoundary label="Fate roll">
              <FateRoll campaignId={campaignId} />
            </DiceBoundary>
          </div>
        </div>
      </details>

      <div ref={stage} className="empty:hidden" />
      <div className="dc-results empty:hidden">
        {pending || rolling ? (
          <p role="status" className="sh-small dc-rolling m-0">
            The dice are rolling…
          </p>
        ) : null}
        {result ? (
          <section aria-label="Last roll" className="dc-last">
            <div className="dc-last-row">
              <DiceTiles roll={result.roll} slayer={result.slayer} />
              <div className="dc-last-main" data-testid="last-roll">
                <span className="dc-total">{result.roll.total}</span>
                <span className="dc-last-text">
                  <span className={`dc-outcome ${outcomeTone(result.roll)}`}>
                    {outcomeText(result.roll)}
                    {result.roll.manual ? <span className="dc-manual">manual</span> : null}
                  </span>
                  <span className="sh-small">
                    {result.label}
                    {partsText(result.roll) ? ` (${partsText(result.roll)})` : ""}
                  </span>
                  {consequenceLine ? <span className="sh-small italic">{consequenceLine}</span> : null}
                </span>
              </div>
            </div>
            <RollPrompts characterId={character._id} prompts={result.prompts} />
          </section>
        ) : null}
        {choices?.slayer && !pending && !rolling ? (
          <SlayerOffer key={choices.slayer.entryId} characterId={character._id} entryId={choices.slayer.entryId} prompt={choices.slayer.prompt} />
        ) : null}
        {earlier.length > 0 ? (
          <div className="dc-earlier sh-small">
            <span className="sh-lbl" id={`earlier-${character._id}`}>
              Earlier
            </span>
            <ul aria-labelledby={`earlier-${character._id}`}>
              {earlier.map((r) => (
                <li key={r.id}>{earlierText(r.roll)}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </SheetBox>
  );
}
