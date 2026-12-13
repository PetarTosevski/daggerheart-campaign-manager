import { v } from "convex/values";

import { MAX_LEVEL } from "../src/lib/domain/characters/index";
import { aboveLevelNote, applyLevelUp, cardsAboveLevel, LevelUpRuleError, revertLevelUp } from "../src/lib/domain/level-up/index";
import { applyChosenPicks, cardsGained, chosenPicks, revertChosenPicks } from "../src/lib/domain/level-up/on-choose";
import { onChooseUse, runOnChoose } from "../src/lib/domain/feature-effects/run";
import type { HomebrewOverlay } from "../src/lib/homebrew/overlay";
import { resolveCardEffect } from "../src/lib/homebrew/resolve/card-effect";
import { cardActor } from "./lib/cardRunner";
import { rollDie } from "./lib/dice";
import { appError } from "../src/lib/errors/app-error";
import { resolveOptions } from "../src/lib/frames/options";
import type { CharacterSheet } from "../src/lib/validation/characters";
import { ADVANCEMENT_OPTIONS } from "../src/lib/validation/character-constants";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { assertCardsUnshared } from "./characters";
import { logAction } from "./lib/actionLog";
import { loadCharacter, readSheet, saveSheet } from "./lib/characterSheet";
import { clearLevelUpDrafts } from "./lib/drafts";
import { contentOf } from "./lib/homebrew";
import type { MulticlassSpellcastMode } from "../src/lib/domain/characters/spellcast";
import { campaignFearState } from "./lib/fear";
import { keyedGmMutation, keyedUserMutation, userQuery } from "./lib/functions";
import { applyRule } from "./lib/mechanics";
import { postRuleNote, ruleMode } from "./lib/ruleModes";
import { partyLevelUp as flagParty } from "./lib/partyLevelUp";
import { atLeast, type Permission } from "./lib/permissions";
import { traitIdValidator } from "./lib/validators/characters";

/**
 * Leveling up (D5 T2, CB 109-111). The GM flags the party; each owner then
 * levels up their own character one level at a time (decision 5). Undo takes
 * back only the latest level and can be repeated (decision 4); a player may
 * undo only within the session the level-up happened in, the GM any time
 * (decision 33). The GM can also set a level directly with no automation. Every call writes a public action
 * log row with `undoable: false`: level undo is its own path, and the row
 * stops `actionLog.undo` from restoring a sheet from before the level-up.
 */

const pickValidator = v.object({
  option: v.union(...ADVANCEMENT_OPTIONS.map((o) => v.literal(o))),
  tier: v.number(),
  targets: v.optional(v.array(v.string())),
});

const choiceValidator = v.object({
  picks: v.array(pickValidator),
  experienceName: v.optional(v.string()),
  cardId: v.string(),
  trade: v.optional(v.object({ out: v.string(), in: v.string() })),
  multiclass: v.optional(v.object({ classId: v.string(), domainId: v.string(), subclassId: v.string(), spellcastTrait: v.optional(traitIdValidator) })),
  /**
   * Plan lanes-2 E8.3 (dcm-31hq, dcm-40mj): the picks of a gained card's "when you choose this card" use, by card id, then
   * by its `choose` step id (Vitality, CB p.330: "permanently gain two of the following benefits").
   */
  cardChoices: v.optional(v.record(v.string(), v.record(v.string(), v.array(v.string())))),
});

const levelResult = v.object({ level: v.number() });

/** The longest the choice's free text and lists may be (validated again by the engine). */
function assertSmall(choice: { picks: unknown[]; experienceName?: string; cardChoices?: Record<string, Record<string, string[]>> }) {
  if (choice.picks.length > 2 || (choice.experienceName?.length ?? 0) > 200) throw appError("INVALID");
  const cards = Object.values(choice.cardChoices ?? {});
  if (cards.length > 4 || cards.some((steps) => Object.keys(steps).length > 4 || Object.values(steps).some((ids) => ids.length > 4 || ids.some((id) => id.length > 60)))) {
    throw appError("INVALID");
  }
}

/**
 * Plan lanes-2 E8.3 (dcm-31hq, dcm-40mj): runs each gained card's `whenYouChooseThisCard` use once and writes its
 * permanent picks (src/lib/domain/level-up/on-choose.ts): Vitality's slots and threshold bonus, and the card to the vault
 * (CB p.330). A pick the use still needs is LEVEL_UP_RULE. Cards without such a use change nothing. Plan homebrew HB6: a
 * card's effect is the campaign's version (`overlay`).
 */
function withChosenCards(
  sheet: CharacterSheet,
  characterId: string,
  cardIds: readonly string[],
  cardChoices: Record<string, Record<string, string[]>>,
  spellcastMode: MulticlassSpellcastMode,
  overlay: HomebrewOverlay,
): { sheet: CharacterSheet; lines: string[] } {
  let next = sheet;
  const lines: string[] = [];
  for (const cardId of cardIds) {
    const entry = resolveCardEffect(overlay, cardId);
    if (entry === undefined || onChooseUse(entry) === undefined) continue;
    const actor = cardActor(characterId, next, cardId, undefined, spellcastMode, overlay);
    const out = runOnChoose(entry, { actor, gmFear: 0, rng: rollDie, targets: [], options: cardChoices[cardId] ?? {} });
    if (out === null) continue;
    if (!out.ok) throw appError("LEVEL_UP_RULE", out.detail);
    const picks = chosenPicks(out.plan, actor.id);
    if (picks.missing.length > 0) throw appError("LEVEL_UP_RULE", `Choose for ${onChooseUse(entry)?.name ?? cardId}: ${picks.missing.join("; ")}.`);
    next = applyChosenPicks(next, cardId, picks);
    lines.push(...picks.manual);
  }
  return { sheet: next, lines };
}

/**
 * Whether a session started or ended after `at` (dcm-bxp.48). A session running now that started at or before
 * `at` has run throughout (an end clears `sessionStartedAt`, a new start stamps a later time). With none running,
 * the `sessions` table answers: a session whose latest start is after `at` (index `by_campaign_started`) or whose
 * latest end is at or after it (`by_campaign_ended`; an end in the same millisecond counts). A restarted session
 * (B7) carries its latest start, so it counts too. Sessions played before D10 exist as rows once
 * `migrations/sessions:backfillSessions` has run (Q11), so the old log-summary scan is gone (narrowed by S9).
 */
async function sessionBoundaryAfter(ctx: QueryCtx, campaignId: Id<"campaigns">, at: number): Promise<boolean> {
  const { sessionStartedAt } = await campaignFearState(ctx, campaignId);
  if (sessionStartedAt !== undefined) return sessionStartedAt > at;
  const startedAfter = await ctx.db
    .query("sessions")
    .withIndex("by_campaign_started", (q) => q.eq("campaignId", campaignId).gt("startedAt", at))
    .first();
  if (startedAfter !== null) return true;
  const endedAfter = await ctx.db
    .query("sessions")
    .withIndex("by_campaign_ended", (q) => q.eq("campaignId", campaignId).gte("endedAt", at))
    .first();
  return endedAfter !== null;
}

const EARLIER_SESSION = "Only the GM can undo a level-up from an earlier session.";

/**
 * Why `permission` may not undo the sheet's latest level-up (decision 33), or null. The GM ("owner")
 * always may; a player only while no session boundary passed since the entry's `at`. An entry without
 * `at` (taken before SS3) is GM only. No entry: null (revertLevelUp refuses it).
 */
async function undoRefusal(ctx: QueryCtx, campaignId: Id<"campaigns">, sheet: CharacterSheet, permission: Permission): Promise<string | null> {
  if (permission === "owner") return null;
  const latest = sheet.advancements.at(-1);
  if (latest === undefined) return null;
  if (latest.at === undefined || (await sessionBoundaryAfter(ctx, campaignId, latest.at))) return EARLIER_SESSION;
  return null;
}

/**
 * Levels a character up by one with the player's choice. Owner or GM; the
 * owner only while the GM's "Party levels up" flag is set (CB 109), the GM
 * always. Clears the flag. LEVEL_UP_RULE for a choice the rules don't allow.
 */
export const apply = keyedUserMutation({
  args: { characterId: v.id("characters"), choice: choiceValidator },
  returns: levelResult,
  handler: async (ctx, { characterId, choice }) =>
    ctx.once("level_up_apply", { characterId, choice }, async () => {
      assertSmall(choice);
      const { campaign, character, permission } = await loadCharacter(ctx, ctx.user, characterId, "edit", "owner");
      const sheet = readSheet(character.sheet);
      if (!sheet.levelUpPending && permission !== "owner") throw appError("LEVEL_UP_RULE", "Wait for the GM to call for a level-up.");
      const allowExpansion = resolveOptions(campaign.frameId, campaign.options).hopeAndFear;
      // L3 (rule switches WS, CB p.111): Manual lets the level take a card above its reach; the GM gets a note per card.
      const domainCardLevels = ruleMode(campaign, "domainCardLevels");
      // House rule (dcm-jh6d.72): without an original Spellcast trait, the multiclass may pick any trait.
      const multiclassSpellcast = ruleMode(campaign, "multiclassSpellcast");
      const { cardChoices, ...levelChoice } = choice;
      // Plan homebrew HB6: the campaign's beside and new cards can be chosen; a replacing card is its version.
      const overlay = await contentOf(ctx, campaign);
      const leveled = applyRule("LEVEL_UP_RULE", LevelUpRuleError, () =>
        applyLevelUp(sheet, levelChoice, { allowExpansion, domainCardLevels, multiclassSpellcast, overlay, newId: () => crypto.randomUUID(), at: Date.now() }),
      );
      // dcm-31hq: a gained card's "when you choose this card" picks (Vitality) are written with the level.
      const gained = cardsGained({ cardId: levelChoice.cardId, picks: levelChoice.picks, ...(levelChoice.trade ? { tradeIn: levelChoice.trade.in } : {}) });
      // Shared domain cards (CB p.21, plan rule-switches OSC): under Refuse, a card another character holds can't be taken.
      await assertCardsUnshared(ctx, campaign, gained, "LEVEL_UP_RULE", character._id, overlay);
      const { sheet: next, lines } = withChosenCards(leveled, character._id, gained, cardChoices ?? {}, multiclassSpellcast, overlay);
      await saveSheet(ctx, character._id, next);
      // dcm-gv3k: every user's level-up draft for this character is spent, not only the applier's.
      await clearLevelUpDrafts(ctx, character._id);
      await logAction(ctx, {
        campaignId: campaign._id,
        characterId,
        actorId: ctx.user._id,
        kind: "levelUp",
        visibility: "public",
        summary: `${sheet.name} reached level ${next.level}.${lines.length > 0 ? ` ${lines.join(" ")}` : ""}`.slice(0, 1000),
        undoable: false,
      });
      // The level-up row is not undoable (its own undo path), so the notes carry no group and no character.
      if (domainCardLevels === "manual") {
        for (const card of cardsAboveLevel(sheet, levelChoice, overlay)) {
          await postRuleNote(ctx, campaign, { ruleId: "domainCardLevels", summary: aboveLevelNote(sheet.name, card, next.level), actorId: ctx.user._id });
        }
      }
      return { level: next.level };
    }),
});

/**
 * Undoes the character's latest level (repeatable). Owner or GM. Sets the level-up flag again.
 * LEVEL_UP_RULE for a player once a session started or ended after it (decision 33).
 */
export const undoLast = keyedUserMutation({
  args: { characterId: v.id("characters") },
  returns: levelResult,
  handler: async (ctx, { characterId }) =>
    ctx.once("level_up_undo", { characterId }, async () => {
      const { campaign, character, permission } = await loadCharacter(ctx, ctx.user, characterId, "edit");
      const sheet = readSheet(character.sheet);
      const refusal = await undoRefusal(ctx, campaign._id, sheet, permission);
      if (refusal !== null) throw appError("LEVEL_UP_RULE", refusal);
      // dcm-31hq: the latest level's chosen-card picks (Vitality's slots and bonus) go back with it.
      const latest = sheet.advancements.at(-1);
      const unpicked = latest && latest.level === sheet.level ? revertChosenPicks(sheet, cardsGained(latest)) : sheet;
      const next = applyRule("LEVEL_UP_RULE", LevelUpRuleError, () => revertLevelUp(unpicked));
      await saveSheet(ctx, character._id, next);
      await logAction(ctx, {
        campaignId: campaign._id,
        characterId,
        actorId: ctx.user._id,
        kind: "levelUp",
        visibility: "public",
        summary: `${sheet.name} went back to level ${next.level}.`,
        undoable: false,
      });
      return { level: next.level };
    }),
});

/**
 * Whether the viewer may undo the character's latest level-up now (the header's − button): false
 * without one, without edit access, or when undoLast would refuse it for a session boundary.
 */
export const canUndo = userQuery({
  args: { characterId: v.id("characters") },
  returns: v.boolean(),
  handler: async (ctx, { characterId }) => {
    const { campaign, character, permission } = await loadCharacter(ctx, ctx.user, characterId, "view");
    if (!atLeast(permission, "edit")) return false;
    let sheet: CharacterSheet;
    try {
      sheet = readSheet(character.sheet);
    } catch {
      return false;
    }
    const latest = sheet.advancements.at(-1);
    if (latest === undefined || latest.level !== sheet.level) return false;
    return (await undoRefusal(ctx, campaign._id, sheet, permission)) === null;
  },
});

/** GM only: sets the level directly, with no achievements, picks or cards (a correction). */
export const correctLevel = keyedUserMutation({
  args: { characterId: v.id("characters"), level: v.number() },
  returns: levelResult,
  handler: async (ctx, { characterId, level }) =>
    ctx.once("level_up_correct", { characterId, level }, async () => {
      if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) throw appError("LEVEL_UP_RULE", `Choose a level from 1 to ${MAX_LEVEL}.`);
      const { campaign, character } = await loadCharacter(ctx, ctx.user, characterId, "owner");
      const sheet = readSheet(character.sheet);
      await saveSheet(ctx, character._id, { ...sheet, level });
      await logAction(ctx, {
        campaignId: campaign._id,
        characterId,
        actorId: ctx.user._id,
        kind: "levelUp",
        visibility: "public",
        summary: `The GM set ${sheet.name} to level ${level}.`,
        undoable: false,
      });
      return { level };
    }),
});

/**
 * GM only: "Party levels up" (CB 109, decision 5). Flags every active
 * character below level 10; dead, retired and away ones are left out.
 * The body lives in convex/lib/partyLevelUp.ts (shared with D10's milestone, Q5).
 */
export const partyLevelUp = keyedGmMutation({
  args: {},
  returns: v.object({ flagged: v.number() }),
  handler: async (ctx) => ctx.once("level_up_party", {}, () => flagParty(ctx, ctx.campaign._id, ctx.user._id)),
});
