/**
 * Frame rest hooks (D5): each campaign frame's own rest rule, run by
 * `rests.finish` and `rests.interrupt` (convex/rests.ts) after the core moves,
 * before the sheets are saved and logged. T3b fills it: Horizon, Age of
 * Umbra, Colossus and Andaluria live next to their trackers in
 * convex/trackers/; Beast Feast and Motherboard (no tracker module of their
 * own) live here. Each checks its frame (and option) first. Book passages:
 * docs/tasks/TASK-D5-T3b.md.
 *
 * Contract:
 * - A hook may replace entries of `sheets` (the resting PCs' sheets, after the
 *   core moves and expiry); those changes are saved, logged and undone with
 *   the rest. Anything else it changes (a tracker, a countdown) keeps its own
 *   history and controls (plan note 11): rest undo does not revert it.
 * - It returns feed lines for the rest's campaign row (or none). That row is
 *   public, so GM-only tracker results (Siphoning, Lurking Darkness rolls)
 *   stay in their tracker's log.
 * - It may throw `REST_RULE` to refuse the rest (Horizon: a long rest outside
 *   a sanctuary); it runs first so nothing is written before a refusal.
 * - Rule switches (plan rule-switches RF): a hook reads its frame rule's mode
 *   with `ruleMode`; in Manual it applies nothing and posts a GM-only note
 *   with `postRuleNote` (W2 sanctuary, W5 Siphoning, W6 Lurking Darkness,
 *   W7 Lycanthropy; W4 lives in `restMovesFor`). Guide: docs/tasks/TASK-RULES-RF.md.
 * - `restMovesFor` lists a PC's frame and class downtime moves (Make a Feast,
 *   Keep Watch, halt lycanthropy, Tribute, Martial Preparation) and the core moves the frame
 *   forbids (Beast Feast); `rests.choose` checks picks against it.
 *
 * ```ts
 * const colossus: RestHook = async (ctx, { campaign, kind }) => {
 *   if (campaign.frameId !== "colossus") return [];
 *   await addSiphoning(ctx, campaign._id, kind === "long" ? 2 : 1);
 *   return ["Siphoning rises"];
 * };
 * export const REST_HOOKS: readonly RestHook[] = [colossus];
 * ```
 */
import { contentOf } from "./homebrew";
import type { Rng } from "../../src/lib/domain/class-features/types";
import { CORRUPTION_TRACK_SIZE, CORRUPTION_TRACKER_KEY, corruptionStateSchema, FEAST_MOVE, FRAME_IDS, INITIAL_CORRUPTION, LOCATE_ECHOES_MOVE, rollCorruption, rollsCorruption } from "../../src/lib/domain/rest/frame-hooks/index";
import type { RestKind } from "../../src/lib/domain/rest/index";
import { BEASTBOUND_SUBCLASS_ID } from "../../src/lib/frames/extras/common";
import { resolveOptions } from "../../src/lib/frames/options";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { ageOfUmbraRestHook } from "../trackers/ageOfUmbra";
import { andaluriaRestHook } from "../trackers/andaluria";
import { colossusRestHook } from "../trackers/colossus";
import { horizonRestHook, partyOutsideSanctuary } from "../trackers/horizon";
import { endedConditionLine, lapsedConditions } from "./cardRunner";
import { readSheet } from "./characterSheet";
import { postRuleNote, ruleMode } from "./ruleModes";
import { readTracker, TRACKER_SCHEMA_VERSION, writeTracker } from "./trackers";

export type RestHookInput = {
  campaign: Doc<"campaigns">;
  rest: Doc<"rests">;
  /** The rest's effect: an interrupted long rest runs as `short` (CB 105). */
  kind: RestKind;
  interrupted: boolean;
  actorId: Id<"users">;
  choices: readonly Doc<"restChoices">[];
  /** The resting PCs' sheets by id; a hook may replace entries. */
  sheets: Map<Id<"characters">, CharacterSheet>;
  rng: Rng;
  /**
   * The rest's actionLog group, when the caller made it before the hooks: a Manual rule note (`postRuleNote`) joins it,
   * so undoing the rest undoes the note, and may then name its character. Without it the notes are campaign-wide and
   * never undoable.
   */
  groupId?: string;
};

export type RestHook = (ctx: MutationCtx, input: RestHookInput) => Promise<string[]>;

/**
 * Beast Feast (CB 278, "Making a Feast!"): the PCs who choose Make a Feast
 * cook together. Which ingredients go in, the discards and how each PC splits
 * the Meal Rating among Hit Points, Stress and Hope are the players' choices,
 * so the hook names the cooks and leaves the meal to the cookbook and the
 * sheets (T3b questions). An interrupted long rest drops the move (CB 105).
 */
const beastFeastRestHook: RestHook = async (_ctx, { campaign, interrupted, choices, sheets }) => {
  if (campaign.frameId !== FRAME_IDS.beastFeast || interrupted) return [];
  const cooks = choices.filter((c) => sheets.has(c.characterId) && c.moves.some((m) => m.move === FEAST_MOVE)).map((c) => sheets.get(c.characterId)!.name);
  if (cooks.length === 0) return [];
  return [`Make a Feast: ${cooks.join(", ")} cook; record the dish and split its Meal Rating among HP, Stress and Hope`];
};

/**
 * Motherboard, optional Corruption Track (CB 295): "At the beginning of
 * downtime, the ranger rolls their Fear Die. If it lands on a 1, they must
 * mark a Corruption". With `remnantCorruption` on, the Fear Die is rolled
 * for every resting Beastbound ranger whose companion is marked a remnant
 * ("If a Beastbound ranger has a remnant companion…") and not yet lost; the
 * six-box track, remnant marks and rolls are kept in the
 * `motherboard.corruption` tracker (own history, not undone with the rest).
 */
const motherboardRestHook: RestHook = async (ctx, { campaign, sheets, rng }) => {
  if (campaign.frameId !== FRAME_IDS.motherboard || !resolveOptions(campaign.frameId, campaign.options).remnantCorruption) return [];
  let state = (await readTracker(ctx, campaign._id, CORRUPTION_TRACKER_KEY, corruptionStateSchema)) ?? INITIAL_CORRUPTION;
  const rangers = [...sheets].filter(([id, sheet]) => sheet.subclassId === BEASTBOUND_SUBCLASS_ID && rollsCorruption(state, id));
  if (rangers.length === 0) return [];
  const lines: string[] = [];
  for (const [id, sheet] of rangers) {
    const rolled = rollCorruption(state, id, rng(12), Date.now());
    state = rolled.state;
    if (rolled.lost) lines.push(`${sheet.name}'s remnant companion marks its last Corruption and turns violent: take a new companion`);
    else if (rolled.marked) lines.push(`${sheet.name}'s remnant companion glitches: Corruption ${rolled.total} of ${CORRUPTION_TRACK_SIZE}`);
  }
  await writeTracker(ctx, campaign._id, CORRUPTION_TRACKER_KEY, state, TRACKER_SCHEMA_VERSION);
  return lines;
};

/**
 * Journey to Horizon, Locate Soul Echoes (HF 176: "The PC learns the direction (north, south, east, west, or a
 * combination) of the nearest sanctuary with a Soul Echo at its shrine. At the GM's discretion, using this downtime move
 * alerts nearby Seekers-in-Shadow of the Vessel's general direction as well."). Plan lanes-2 E8.3 (dcm-dvia; user answer
 * 2026-10-30: a downtime move and the GM button): each resting PC who chose it gets a line asking the GM for the bearing.
 * The bearing (party hex and Echo map are GM-only), a tie between sanctuaries (the GM picks) and the Seekers alert stay
 * the GM button's (convex/trackers/horizon.ts). An interrupted rest drops frame moves (CB 105).
 */
export const locateSoulEchoesRestHook: RestHook = async (_ctx, { campaign, interrupted, choices, sheets }) => {
  if (campaign.frameId !== FRAME_IDS.horizon || interrupted) return [];
  return choices
    .filter((c) => sheets.has(c.characterId) && c.moves.some((m) => m.move === LOCATE_ECHOES_MOVE))
    .map((c) => `${sheets.get(c.characterId)!.name} uses Locate Soul Echoes: the GM gives the bearing of the nearest sanctuary with a Soul Echo (Locate Soul Echoes on the world map)`);
};

/** W2 Manual: the GM's note. */
export const SANCTUARY_NOTE = "Long rest outside a sanctuary";

/**
 * Journey to Horizon, W2 Manual (house rule; HF 176: "The PCs can gain the benefits of a long rest only in a
 * sanctuary"): `assertSanctuaryLongRest` lets a long rest outside a sanctuary through, so this hook warns in the rest's
 * feed row and posts the GM a note. Book: the refusal stands and this hook finds nothing to say. An interrupted long
 * rest runs as `short` and needs no sanctuary.
 */
export const horizonSanctuaryRestHook: RestHook = async (ctx, { campaign, kind, actorId, groupId }) => {
  if (campaign.frameId !== FRAME_IDS.horizon || kind !== "long" || ruleMode(campaign, "horizonSanctuaryRest") !== "manual") return [];
  if (!(await partyOutsideSanctuary(ctx, campaign))) return [];
  await postRuleNote(ctx, campaign, { ruleId: "horizonSanctuaryRest", summary: SANCTUARY_NOTE, actorId, ...(groupId !== undefined ? { groupId } : {}) });
  return [`Warning: ${SANCTUARY_NOTE} (HF 176: long rests only in a sanctuary; house rule Manual)`];
};

/** Areas a rest looks at (a campaign draws few at a time; ended ones are swept by the cron). */
const AREAS_MAX = 200;

/**
 * Live map areas end with their caster's rest (sheet-drawer SD8, `combatAreas.expires`): `rest` on any rest, `longRest`
 * on a long one (an interrupted long rest runs as `short`, CB 105). Frame-independent; areas keep their own history, so
 * the rest's undo does not bring one back (contract above). No feed line: the map shows the area gone.
 */
const endAreasRestHook: RestHook = async (ctx, { campaign, kind, sheets }) => {
  const rows = await ctx.db
    .query("combatAreas")
    .withIndex("by_campaign", (q) => q.eq("campaignId", campaign._id))
    .take(AREAS_MAX);
  const now = Date.now();
  for (const area of rows) {
    const ends = area.expires === "rest" || (area.expires === "longRest" && kind === "long");
    // dcm-9z28: a GM-owned area has no caster whose rest ends it.
    if (area.status === "active" && ends && area.characterId !== undefined && sheets.has(area.characterId)) await ctx.db.patch("combatAreas", area._id, { status: "ended", endedAt: now });
  }
  return [];
};

/**
 * Sourced conditions end with their marker (plan lanes C2, dcm-bxp.99.19.52; convex/lib/cardRunner.ts `lapsedConditions`):
 * the rest's expiry took a condition's source marker (Vanishing Act, CB p.42: "You remain Cloaked in this way until you
 * roll with Fear or until your next rest"), so the condition goes too. Frame-independent. The stored sheet (one `get` per
 * resting PC; not yet saved by the rest) holds the markers the expiry took; the rested sheet loses the condition, so the
 * rest's own save, log and undo carry it. One feed line per ended condition.
 */
const sourcedConditionsRestHook: RestHook = async (ctx, { campaign, sheets }) => {
  const lines: string[] = [];
  const overlay = await contentOf(ctx, campaign);
  for (const [id, rested] of sheets) {
    const character = await ctx.db.get("characters", id);
    if (character === null || character.campaignId !== campaign._id) continue;
    const out = lapsedConditions(readSheet(character.sheet), rested, overlay);
    if (out.ended.length === 0) continue;
    sheets.set(id, out.sheet);
    lines.push(...out.ended.map((e) => endedConditionLine(rested.name, e)));
  }
  return lines;
};

/** Every frame's rest hook, in order; Horizon first, since it may refuse the rest. */
export const REST_HOOKS: readonly RestHook[] = [
  horizonRestHook,
  horizonSanctuaryRestHook,
  locateSoulEchoesRestHook,
  ageOfUmbraRestHook,
  colossusRestHook,
  beastFeastRestHook,
  andaluriaRestHook,
  motherboardRestHook,
  endAreasRestHook,
  sourcedConditionsRestHook,
];

/** Runs every hook; returns their feed lines. */
export async function runRestHooks(ctx: MutationCtx, input: RestHookInput): Promise<string[]> {
  const lines: string[] = [];
  for (const hook of REST_HOOKS) lines.push(...(await hook(ctx, input)));
  return lines;
}

export { restMovesFor } from "./restMoves";
