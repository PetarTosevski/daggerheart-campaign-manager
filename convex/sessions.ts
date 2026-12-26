/**
 * Starting and ending a session (D5 T5, decision 12; since D10 S3 per session on the Sessions board's live card,
 * plan `.omc/plans/d10-sessions.yaml`).
 *
 * - `start`: puts a session live (B6-B8) and runs the class hook `onSessionStart` for every active PC. With a
 *   `sessionId`, that session; without one, the newest planned session, created when there is none (B8). Pressing
 *   it for the live session does nothing (`alreadyStarted`, E1). Another live session is ended first with every end
 *   effect (B6); a played session starts again and its start effects run again (B7).
 * - `end`: ends the live session (status played, `endedAt`, its tally window added to `sessions.tally`, Q3, and the
 *   window's length to `sessions.playedMs`, Journal Q3) and, for
 *   every PC, clears session effects and ends the scene (`expire(sheet, "session")`; the campaign's live map areas
 *   with `expires` `scene` or `session` close, `endSceneAreas`, plan drawer-answers DA4), runs `onSessionEnd`, and turns Wither tokens into Fear (unless the GM keeps them: `convertWither`, house rule `witherPersists`);
 *   the tokens become GM Fear capped at 12, the rest reported as lost (CB 261; decision). Ending with nothing to
 *   change writes nothing, so a second End is a no-op; with no live session it still clears session effects (E2).
 * - Session features (plan session-features F1, U1, U6, U8): `start` then gives the party its Luckbringer Hope and rolls
 *   every Lunar Phases holder's moon die (`sessionStartFeatures`, active PCs, the campaign's FeatureScope); `end` clears
 *   Slayer Dice for a Hope each, Tide tokens and the moon die (`sessionEndFeatures`, every PC). Both run inside the
 *   same sheet change as the class hooks, so they share the PC's row in the undoable group; their notes come back in
 *   `features` and join the log stamp.
 * - Session-start effects (plan homebrew HB22): after those, `start` runs every active PC's cards, features and items with a
 *   use that triggers at the start of a session (`runSessionStartUses`), on the resulting sheets and in the same rows; a
 *   log line each. A use with something to decide waits for its player. House rules' `sessionStartEffects` on Manual runs
 *   none of them, nor the built-in Luckbringer Hope, and posts a GM note for each instead.
 * - `start` also gives every present journal a 'Session N[: title]' log page linked to the session, once per session
 *   (dcm-bxp.111, `addSessionPages` in convex/lib/notes.ts).
 * - Both stamp the session's log with the board's auto lines (B10) and, in Journey to Horizon, report the Doom Track
 *   reminder (Q6). `reminders` (Q8) stays in the results for older callers but is always empty: the four features it
 *   reminded of are automated.
 * - `current`: the started session, for every member, and whether extra characters are allowed in it.
 * - `allowExtraCharacters` (XC1, user 2026-10-18): while a session runs, the GM lifts the one-active-character rule
 *   for it (INVALID with no session). `end` switches it off; characters made active meanwhile stay active.
 * - Fear at Start (config R3, Q1 a): with the campaign's table setting `fearAtStart` "pcs", `start` sets GM Fear to the
 *   number of active PCs (not away, retired or dead: dcm-owkv, user 2026-11-04), capped at 12 (the campaign-start rule of CB p.154 at every session;
 *   "carry", the default and the book's rule, leaves Fear alone). The change is a Fear history row (action "reset")
 *   and the start's campaign row carries it as `fearDelta`, so undoing the Start restores the previous Fear; the
 *   start's log line says 'Fear reset to N'.
 * Each start and end writes one undoable `actionLog` group: a row per changed PC plus a campaign row carrying the
 * Fear. Undo restores the sheets and the Fear; the session's status and times and `sessionStartedAt` keep their
 * values (Q7, E6). `campaignState.sessionStartedAt` / `liveSessionId` are written with the session in the same
 * mutation: they stay the cached "live since" that XC1 and SS3 read.
 */
import { v, type Infer } from "convex/values";

import { expire } from "../src/lib/domain/characters/expiry";
import { onSessionEnd, onSessionStart } from "../src/lib/domain/class-features/hooks";
import { sessionEndFeatures, sessionStartFeatures } from "../src/lib/domain/session-features";
import { addTally, windowTally } from "../src/lib/domain/sessions";
import { appError } from "../src/lib/errors/app-error";
import { resolveTableSettings } from "../src/lib/config/campaign-settings";
import { MAX_FEAR } from "../src/lib/domain/fear/index";
import { resolveOptions } from "../src/lib/frames/options";
import { doomReminderDue } from "../src/lib/frames/trackers/horizon";
import type { CharacterSheet } from "../src/lib/validation/characters";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { endSceneAreas } from "./combatScenes";
import { forgetSeen } from "./lib/spotlightSeen";
import { logAction, newGroupId } from "./lib/actionLog";
import { readSheet, saveSheet } from "./lib/characterSheet";
import { rollDie } from "./lib/dice";
import { featureScope } from "./lib/featureScope";
import { contentOf } from "./lib/homebrew";
import { campaignFearState, gainFear, spendFear } from "./lib/fear";
import { campaignQuery, keyedGmMutation } from "./lib/functions";
import { postRuleNote, ruleModesOf, type RuleNote } from "./lib/ruleModes";
import { addSessionPages } from "./lib/notes";
import { runSessionStartUses, sessionStartReminders, type StartLine } from "./lib/sessionStartUses";
import { insertSession, liveSession, loadSession, newestPlannedSession, tallyRows } from "./lib/sessions";
import { MAX_LOG_ENTRIES, SESSION_TEXT_MAX } from "./lib/validators/sessions";
import { recordHistory } from "./tables/history";

/** The most rows an undo group holds (`GROUP_MAX`, convex/lib/actionLog.ts): more could not be undone. */
const GROUP_ROWS = 50;
/** One party: a handful of characters (one row of the group is the campaign's). */
const PARTY_MAX = GROUP_ROWS - 1;

type Member = { character: Doc<"characters">; sheet: CharacterSheet };

/** The campaign's characters with readable sheets; a corrupt sheet is left alone. More than PARTY_MAX is INVALID, never a silent skip (review M5). */
async function party(ctx: MutationCtx, campaignId: Id<"campaigns">): Promise<Member[]> {
  const rows = await ctx.db
    .query("characters")
    .withIndex("by_campaign", (q) => q.eq("campaignId", campaignId))
    .take(PARTY_MAX + 1);
  if (rows.length > PARTY_MAX) throw appError("INVALID", `A session can update at most ${PARTY_MAX} characters; remove some from the campaign.`);
  return rows.flatMap((character) => {
    try {
      return [{ character, sheet: readSheet(character.sheet) }];
    } catch {
      return [];
    }
  });
}

const same = (a: CharacterSheet, b: CharacterSheet) => JSON.stringify(a) === JSON.stringify(b);

/** Saves each changed sheet with its row in `groupId`; returns how many changed. */
async function saveChanged(
  ctx: MutationCtx,
  { campaignId, actorId, groupId, summary }: { campaignId: Id<"campaigns">; actorId: Id<"users">; groupId: string; summary: string },
  changes: { character: Doc<"characters">; sheet: CharacterSheet; next: CharacterSheet }[],
): Promise<number> {
  let count = 0;
  for (const { character, sheet, next } of changes) {
    if (same(sheet, next)) continue;
    await saveSheet(ctx, character._id, next);
    await logAction(ctx, { campaignId, characterId: character._id, actorId, kind: "session", visibility: "public", summary: `${sheet.name}: ${summary}`, groupId, before: sheet, undoable: true });
    count += 1;
  }
  return count;
}

// ---------------------------------------------------------------- log stamps (B10) and reports (Q6, U8)

/**
 * Writes one auto line ('Session started.' / 'Session ended.' plus what the party sync did, B10) into the session's
 * log. A full log (MAX_LOG_ENTRIES) gets no stamp rather than failing the start or end; a line past the log cap is
 * shortened with an ellipsis. `event` tags the line as the start or end of a live window (Journal J0), which
 * `liveWindows` (convex/lib/sessions.ts) reads; `at` is the session's `startedAt` / `endedAt`. `more`: a line of its own
 * each, after the stamp and as far as the log has room (the session-start effects, HB22).
 */
async function stampLog(ctx: MutationCtx, session: Doc<"sessions">, by: Id<"users">, text: string, event: "start" | "end", at: number, more: readonly string[] = []): Promise<void> {
  const rows = await ctx.db
    .query("sessionLog")
    .withIndex("by_session_at", (q) => q.eq("sessionId", session._id))
    .take(MAX_LOG_ENTRIES);
  if (rows.length >= MAX_LOG_ENTRIES) return;
  const max = SESSION_TEXT_MAX.log;
  const cut = (line: string) => (line.length > max ? `${line.slice(0, max - 1)}…` : line);
  const row = { campaignId: session.campaignId, sessionId: session._id, at, by, auto: true };
  await ctx.db.insert("sessionLog", { ...row, text: cut(text), event });
  for (const line of more.slice(0, MAX_LOG_ENTRIES - rows.length - 1)) await ctx.db.insert("sessionLog", { ...row, text: cut(line) });
}

/** The board's log line: the stamp, then the notes joined by '; ' and closed with a full stop. */
function logLine(stamp: string, notes: string[]): string {
  return notes.length === 0 ? stamp : `${stamp} ${notes.join("; ")}.`;
}

const isSeraph = (sheet: CharacterSheet) => sheet.classId === "seraph" || sheet.multiclass?.classId === "seraph";

/** 'Ash rolled Prayer Dice: 3, 1' for each Seraph (or Seraph multiclass) after the start (K3, Spellcast trait). */
function prayerNotes(changes: { sheet: CharacterSheet; next: CharacterSheet }[]): string[] {
  return changes.flatMap(({ sheet, next }) => {
    if (!isSeraph(next)) return [];
    const values = next.heldDice.filter((d) => d.kind === "prayer").map((d) => String(d.value ?? "?"));
    return [`${sheet.name} rolled Prayer Dice: ${values.length > 0 ? values.join(", ") : "none"}`];
  });
}

/** 'Ash lost 2 unspent dice' for each PC whose held dice (Rally, Prayer) the end cleared (K3). */
function lostDiceNotes(changes: { sheet: CharacterSheet; next: CharacterSheet }[]): string[] {
  return changes.flatMap(({ sheet, next }) => {
    const lost = sheet.heldDice.filter((d) => !next.heldDice.some((n) => n.id === d.id)).length;
    return lost > 0 ? [`${sheet.name} lost ${lost} unspent ${lost === 1 ? "die" : "dice"}`] : [];
  });
}

/** The Wither conversion as the log and report say it: '3 Wither tokens → +3 Fear (1 Fear lost)'. */
function witherNote(tokens: number, gained: number, lost: number): string {
  return `${tokens} Wither token${tokens === 1 ? "" : "s"} → +${gained} Fear${lost > 0 ? ` (${lost} Fear lost)` : ""}`;
}

// ---------------------------------------------------------------- Fear at Start (config R3)

/**
 * With `fearAtStart` "pcs", sets GM Fear to min(12, `pcs`) and records a change in `history` (action "reset");
 * returns the Fear set and the signed change for the start's `fearDelta`, or null under "carry".
 */
async function fearAtStart(ctx: GmCtx, pcs: number): Promise<{ value: number; delta: number } | null> {
  if (resolveTableSettings(ctx.campaign.tableSettings).fearAtStart !== "pcs") return null;
  const campaignId = ctx.campaign._id;
  const state = await campaignFearState(ctx, campaignId);
  const value = Math.min(MAX_FEAR, pcs);
  if (value !== state.fear) {
    await ctx.db.patch("campaignState", state._id, { fear: value });
    await recordHistory(ctx, ctx.user._id, { campaignId, kind: "fear", action: "reset", before: state.fear, after: value });
  }
  return { value, delta: value - state.fear };
}

// ---------------------------------------------------------------- session-start effects (plan homebrew HB22)

/** Adds the effects' change to the GM's Fear (already within 0 to 12) to the pool and its history. */
async function applyFearDelta(ctx: GmCtx, delta: number): Promise<void> {
  if (delta > 0) await gainFear(ctx, ctx.campaign._id, delta);
  else if (delta < 0) await spendFear(ctx, ctx.campaign._id, -delta, "feature");
}

/**
 * The GM's rows about the effects: for a hand the players may not see, a GM-only row per line with the line in full (the
 * session log only says that an effect ran); then the rule notes. They join the start's undo group while it has room
 * (`rows` used so far); a note past that stands alone, so the start can still be undone.
 */
async function postGmRows(ctx: GmCtx, groupId: string, rows: number, lines: readonly StartLine[], notes: readonly Pick<RuleNote, "ruleId" | "summary" | "characterId">[]): Promise<void> {
  const actorId = ctx.user._id;
  let room = GROUP_ROWS - rows;
  const hidden = lines.filter((l) => l.hidden);
  for (const line of hidden) {
    const grouped = room > 0;
    room -= 1;
    await logAction(ctx, { campaignId: ctx.campaign._id, actorId, kind: "session", visibility: "gm", summary: `Session start: ${line.full}`, ...(grouped ? { groupId } : {}), undoable: grouped });
  }
  for (const { characterId, ...note } of notes) {
    const grouped = room > 0;
    room -= 1;
    await postRuleNote(ctx, ctx.campaign, { ...note, actorId, ...(grouped ? { groupId, ...(characterId === undefined ? {} : { characterId }) } : {}) });
  }
}

// ---------------------------------------------------------------- end (shared by `end` and `start`, B6)

const endResult = v.object({
  /** Wither tokens cleared from every PC and turned into Fear. */
  tokens: v.number(),
  /** Wither tokens left on the sheets because this End didn't convert them (house rule `witherPersists`). */
  witherKept: v.optional(v.number()),
  fearGained: v.number(),
  /** Tokens past GM Fear's cap of 12: "N Fear lost". */
  fearLost: v.number(),
  /** PCs whose last Hope slot is scarred (CB 106): the GM ends their journey. Always empty when X3 `scars` is Manual. */
  journeyEnds: v.array(v.object({ characterId: v.id("characters"), name: v.string() })),
  /** The campaign row of the group (undo it to undo the whole End), or null when nothing changed. */
  entryId: v.union(v.id("actionLog"), v.null()),
  /** The session that was live and is now played (absent when none was live). */
  sessionId: v.optional(v.id("sessions")),
  n: v.optional(v.number()),
  /** 'Ash lost 2 unspent dice' per PC (B10). */
  lostDice: v.optional(v.array(v.string())),
  /** Q8 reminders: kept for older callers, always empty (the features are automated, E2). */
  reminders: v.optional(v.array(v.string())),
  /** Session features the End did (U8): 'Bryn cleared 2 Slayer Dice: +2 Hope', 'Kai cleared 3 Tide tokens', "Mira's moon die ends". */
  features: v.optional(v.array(v.string())),
  /**
   * Journey to Horizon (Q6, HF p.177): mark a Doom Track box in this tier or below. W3 (rule switches WS): every End in
   * Book, every `doomTrackSessions`-th session in Every N sessions, never in Manual.
   */
  doomTier: v.optional(v.number()),
});
type EndResult = Infer<typeof endResult>;

type GmCtx = MutationCtx & { campaign: Doc<"campaigns">; user: Doc<"users"> };

/** The live session row (by `liveSessionId`, else the index), or null; a stale marker is ignored. */
async function currentLive(ctx: MutationCtx, campaignId: Id<"campaigns">, state: Doc<"campaignState">): Promise<Doc<"sessions"> | null> {
  if (state.liveSessionId !== undefined) {
    const row = await ctx.db.get("sessions", state.liveSessionId);
    if (row !== null && row.status === "live" && row.campaignId === campaignId) return row;
  }
  return liveSession(ctx, campaignId);
}

/**
 * Whether an End turns Wither tokens into Fear (CB p.261): yes, unless the GM asked otherwise or the campaign's house rule
 * `witherPersists` keeps them across sessions (user 2026-10-20). Outside Witherwild there are no tokens either way.
 */
function convertsWither(campaign: Doc<"campaigns">, convertWither: boolean | undefined): boolean {
  return convertWither ?? !resolveOptions(campaign.frameId, campaign.options).witherPersists;
}

async function runEnd(ctx: GmCtx, convertWither?: boolean): Promise<EndResult> {
  const campaignId = ctx.campaign._id;
  const state = await campaignFearState(ctx, campaignId);
  const live = await currentLive(ctx, campaignId, state);
  const members = await party(ctx, campaignId);
  const onSheets = members.reduce((sum, { sheet }) => sum + sheet.wither, 0);
  const convert = convertsWither(ctx.campaign, convertWither);
  const tokens = convert ? onSheets : 0;
  const kept = convert ? 0 : onSheets;
  const features: string[] = [];
  const changes = members.map((c) => {
    const ended = sessionEndFeatures(onSessionEnd(expire(c.sheet, "session")));
    features.push(...ended.notes);
    return { ...c, next: convert ? { ...ended.sheet, wither: 0 } : ended.sheet };
  });
  const modes = ruleModesOf(ctx.campaign);
  // X3 Manual (rule switches WS, CB p.106): the GM tracks scars by hand, so the End lists no journeys to end.
  const journeyEnds =
    modes.scars === "manual"
      ? []
      : members
          .filter(({ character, sheet }) => sheet.journeyEnds && character.status !== "dead" && character.status !== "retired")
          .map(({ character, sheet }) => ({ characterId: character._id, name: sheet.name }));
  const doomTier =
    ctx.campaign.frameId === "journey-to-horizon" && doomReminderDue(modes.doomTrack, modes.doomTrackSessions, live?.n) ? ctx.campaign.tier : undefined;

  // The session end ends the scene too (Q7, CB p.107): the scene's and the session's live map areas close. Areas keep
  // their own history (convex/combatScenes.ts), so this is outside the undo group and a second End closes nothing.
  await endSceneAreas(ctx, campaignId, Date.now(), ["scene", "session"]);
  // …and forgets which adversaries the party saw (the spotlight's "which adversary", user 2026-11-03).
  await forgetSeen(ctx, campaignId);

  const started = state.sessionStartedAt !== undefined || live !== null;
  if (!started && changes.every(({ sheet, next }) => same(sheet, next))) {
    return { tokens: 0, fearGained: 0, fearLost: 0, journeyEnds, entryId: null };
  }
  if (started) await ctx.db.patch("campaignState", state._id, { sessionStartedAt: undefined, extraCharactersSession: undefined, liveSessionId: undefined });

  const groupId = newGroupId();
  await saveChanged(ctx, { campaignId, actorId: ctx.user._id, groupId, summary: "session end" }, changes);
  const { gained, lost } = tokens > 0 ? await gainFear(ctx, campaignId, tokens) : { gained: 0, lost: 0 };
  const fearText =
    tokens > 0 ? `; ${tokens} Wither → +${gained} Fear${lost > 0 ? ` (${lost} Fear lost)` : ""}` : kept > 0 ? `; ${kept} Wither kept` : "";
  const entryId = await logAction(ctx, {
    campaignId,
    actorId: ctx.user._id,
    kind: "session",
    visibility: "public",
    summary: `Session ended${fearText}`,
    groupId,
    ...(gained > 0 ? { fearDelta: gained } : {}),
    undoable: true,
  });

  const lostDice = lostDiceNotes(changes);
  const report: EndResult = {
    tokens,
    fearGained: gained,
    fearLost: lost,
    journeyEnds,
    entryId,
    ...(kept > 0 ? { witherKept: kept } : {}),
    lostDice,
    reminders: [],
    features,
    ...(doomTier === undefined ? {} : { doomTier }),
  };
  if (live === null) return report;

  // The session goes Played; its window's tally (Fear history and finished rests, Q3) adds to the stored one (B7).
  const endedAt = Date.now();
  const from = live.startedAt ?? endedAt;
  const rows = await tallyRows(ctx, campaignId, from, endedAt);
  const tally = addTally(live.tally, windowTally(rows.fear, rows.rests, { from, to: endedAt }));
  // Journal Q3: the window's length adds to the session's time at the table.
  const playedMs = (live.playedMs ?? 0) + Math.max(0, endedAt - from);
  await ctx.db.patch("sessions", live._id, { status: "played", endedAt, tally, playedMs, updatedAt: endedAt });
  await stampLog(
    ctx,
    live,
    ctx.user._id,
    logLine("Session ended.", [
      ...lostDice,
      ...features,
      ...(tokens > 0 ? [witherNote(tokens, gained, lost)] : []),
      ...(kept > 0 ? [`${kept} Wither token${kept === 1 ? "" : "s"} kept on the sheets`] : []),
    ]),
    "end",
    endedAt,
  );
  return { ...report, sessionId: live._id, n: live.n };
}

// ---------------------------------------------------------------- functions

export const current = campaignQuery({
  need: "view",
  args: {},
  returns: v.object({
    startedAt: v.union(v.number(), v.null()),
    extraCharacters: v.boolean(),
    /** The live session's id and number (D10; absent when no session row is live). */
    sessionId: v.optional(v.id("sessions")),
    n: v.optional(v.number()),
  }),
  handler: async (ctx) => {
    const state = await campaignFearState(ctx, ctx.campaign._id);
    const startedAt = state.sessionStartedAt ?? null;
    const live = startedAt === null || state.liveSessionId === undefined ? null : await ctx.db.get("sessions", state.liveSessionId);
    return {
      startedAt,
      extraCharacters: state.sessionStartedAt !== undefined && state.extraCharactersSession === state.sessionStartedAt,
      ...(live !== null && live.status === "live" ? { sessionId: live._id, n: live.n } : {}),
    };
  },
});

export const allowExtraCharacters = keyedGmMutation({
  args: { allow: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { allow }) =>
    ctx.once("session_extra_characters", { allow }, async () => {
      const state = await campaignFearState(ctx, ctx.campaign._id);
      if (state.sessionStartedAt === undefined) throw appError("INVALID", "Start a session first.");
      const on = state.extraCharactersSession === state.sessionStartedAt;
      if (on === allow) return null;
      await ctx.db.patch("campaignState", state._id, { extraCharactersSession: allow ? state.sessionStartedAt : undefined });
      await logAction(ctx, {
        campaignId: ctx.campaign._id,
        actorId: ctx.user._id,
        kind: "session",
        visibility: "public",
        summary: allow ? "Extra characters allowed this session" : "Extra characters no longer allowed",
        undoable: false,
      });
      return null;
    }),
});

const startResult = v.object({
  startedAt: v.number(),
  alreadyStarted: v.boolean(),
  sessionId: v.optional(v.id("sessions")),
  n: v.optional(v.number()),
  /** 'Ash rolled Prayer Dice: 3, 1' per Seraph (B10). */
  notes: v.optional(v.array(v.string())),
  /** Q8 reminders: kept for older callers, always empty (the features are automated, E2). */
  reminders: v.optional(v.array(v.string())),
  /**
   * Session features the Start did (U1, U6): 'Luckbringer (Pip, Rosa): everyone gains 2 Hope', "Mira's moon die: 4 (Full: +3
   * to damage thresholds)"; then a line per session-start effect (HB22): "Ash's Unleash Chaos: Ash has 2 tokens on it".
   */
  features: v.optional(v.array(v.string())),
  /** The session that was live and was ended first (B6), with its End report. */
  ended: v.optional(endResult),
  /** Config R3: the GM Fear the Start set under `fearAtStart` "pcs" (absent under "carry"). */
  fearReset: v.optional(v.number()),
});
type StartResult = Infer<typeof startResult>;

export const start = keyedGmMutation({
  /** The session to start (D10); without it, the newest planned one, created when there is none (B8). */
  args: { sessionId: v.optional(v.string()) },
  returns: startResult,
  handler: async (ctx, { sessionId }) =>
    ctx.once("session_start", sessionId === undefined ? {} : { sessionId }, async (): Promise<StartResult> => {
      const campaignId = ctx.campaign._id;
      const state = await campaignFearState(ctx, campaignId);
      let target: Doc<"sessions">;
      if (sessionId === undefined) {
        if (state.sessionStartedAt !== undefined) return { startedAt: state.sessionStartedAt, alreadyStarted: true };
        const planned = await newestPlannedSession(ctx, campaignId);
        target = planned ?? (await ctx.db.get("sessions", (await insertSession(ctx, campaignId)).sessionId))!;
      } else {
        target = await loadSession(ctx, campaignId, sessionId);
        if (target.status === "live") return { startedAt: state.sessionStartedAt ?? target.startedAt ?? target.updatedAt, alreadyStarted: true };
      }

      // B6: one live session per campaign; the running one ends first, with every end effect.
      const ended = state.sessionStartedAt !== undefined || (await liveSession(ctx, campaignId)) !== null ? await runEnd(ctx) : undefined;

      const startedAt = Date.now();
      const fresh = await campaignFearState(ctx, campaignId);
      await ctx.db.patch("campaignState", fresh._id, { sessionStartedAt: startedAt, extraCharactersSession: undefined, liveSessionId: target._id });
      await ctx.db.patch("sessions", target._id, { status: "live", startedAt, updatedAt: startedAt });
      // dcm-bxp.111: every present journal gets this session's 'Session N' page (once per session).
      await addSessionPages(ctx, ctx.campaign, target);
      const groupId = newGroupId();
      const members = await party(ctx, campaignId);
      const active = members.filter(({ character }) => character.status === "active");
      // Class hooks first (Prayer Dice, Rally), then the session features on the result (F0: a changed sheet is a new reference).
      // House rule (dcm-jh6d.72): Prayer Dice count the effective (maybe halved) Spellcast value.
      const modes = ruleModesOf(ctx.campaign);
      const hooked = active.map((c) => onSessionStart(c.sheet, rollDie, modes.multiclassSpellcast));
      // Plan homebrew HB17 (Q4 a): with the overlay, a Luckbringer or Lunar Phases the campaign gave its own steps runs no built-in part here.
      const overlay = await contentOf(ctx, ctx.campaign);
      const scope = featureScope(ctx.campaign, overlay);
      const byHand = modes.sessionStartEffects === "manual";
      const { sheets: built, notes: features } = sessionStartFeatures(hooked, rollDie, scope, { luckbringer: !byHand });
      const ready = active.map((c, i) => ({ character: c.character, sheet: built[i] }));
      // R3 counts only active, present PCs: away, retired and dead ones do not (dcm-owkv, user 2026-11-04). Before the
      // session-start effects, so Fear one of them gives is not reset with the pool.
      const reset = await fearAtStart(ctx, active.length);
      const gmFear = reset?.value ?? (await campaignFearState(ctx, campaignId)).fear;
      // Plan homebrew HB22: the effects that trigger at the start of a session, on those sheets; on Manual a GM note each.
      const ran = byHand ? null : runSessionStartUses({ campaign: ctx.campaign, active: ready, overlay, scope, modes, gmFear, rng: rollDie });
      const lines = ran?.lines ?? [];
      const changes = active.map((c, i) => ({ ...c, next: ran?.sheets[i] ?? built[i] }));
      const saved = await saveChanged(ctx, { campaignId, actorId: ctx.user._id, groupId, summary: "session start" }, changes);
      if (ran !== null) await applyFearDelta(ctx, ran.fearDelta);
      const fearDelta = (reset?.delta ?? 0) + (ran?.fearDelta ?? 0);
      const reminders = ran === null ? sessionStartReminders(ctx.campaign, ready, overlay).map((r) => ({ ...r, ruleId: "sessionStartEffects" as const })) : [];
      await postGmRows(ctx, groupId, saved + 1, lines, [...reminders, ...(ran?.overflowNotes ?? []).map((summary) => ({ ruleId: "stressOverflow" as const, summary }))]);
      await logAction(ctx, {
        campaignId,
        actorId: ctx.user._id,
        kind: "session",
        visibility: "public",
        summary: reset === null ? "Session started" : `Session started; Fear reset to ${reset.value}`,
        groupId,
        ...(fearDelta !== 0 ? { fearDelta } : {}),
        undoable: true,
      });

      const notes = prayerNotes(changes);
      const resetNote = reset === null ? [] : [`Fear reset to ${reset.value}`];
      await stampLog(ctx, target, ctx.user._id, logLine("Session started.", [...notes, ...features, ...resetNote]), "start", startedAt, lines.map((l) => `${l.shown}.`));
      return {
        startedAt,
        alreadyStarted: false,
        sessionId: target._id,
        n: target.n,
        notes,
        reminders: [],
        features: [...features, ...lines.map((l) => l.full)],
        ...(ended === undefined ? {} : { ended }),
        ...(reset === null ? {} : { fearReset: reset.value }),
      };
    }),
});

export const end = keyedGmMutation({
  /** `convertWither`: turn Wither tokens into Fear (CB p.261); unset = the campaign's rule (on unless `witherPersists`). */
  args: { convertWither: v.optional(v.boolean()) },
  returns: endResult,
  handler: async (ctx, { convertWither }) =>
    ctx.once("session_end", convertWither === undefined ? {} : { convertWither }, () => runEnd(ctx, convertWither)),
});
