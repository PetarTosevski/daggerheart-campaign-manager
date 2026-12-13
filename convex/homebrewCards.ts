import { v } from "convex/values";

import { appError } from "../src/lib/errors/app-error";
import { homebrewMessages } from "../src/lib/errors/homebrew";
import { dryRun } from "../src/lib/homebrew/effect-schema/dry-run";
import { validateEffect } from "../src/lib/homebrew/effect-schema/validate";
import { homebrewKeyFor, isHomebrewId } from "../src/lib/homebrew/ids";
import { HOMEBREW_LIMITS } from "../src/lib/homebrew/limits";
import { NO_HOMEBREW } from "../src/lib/homebrew/overlay";
import { resolveCard } from "../src/lib/homebrew/resolve/card";
import { HOMEBREW_SCHEMA_VERSION } from "../src/lib/homebrew/types";
import { cardEffect } from "../src/lib/srd/card-effects/index";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { featureOn } from "./lib/features";
import { gmMutation, gmQuery, keyedGmMutation } from "./lib/functions";
import { assertEffectsRoom, assertOneLiveReplace, assertVersion, insertHomebrew, saveRevision } from "./lib/homebrew";
import { homebrewCardFields, homebrewModeValidator } from "./lib/validators/homebrew";

/**
 * A campaign's homebrew domain cards (plan homebrew HB3): the GM and every co-GM copy an SRD card (replacing it in the
 * campaign or beside it), change its text or its effects, switch the mode, archive and restore it. GM wrappers only
 * (player FORBIDDEN, outsider NOT_FOUND); every write refuses with FEATURE_OFF while the `homebrew` switch is off for
 * the campaign's GM (the switch is read for the GM, as `contentOf` does). Writes are keyed (create) or name the version
 * they were based on (HOMEBREW_CHANGED when it moved) and send one field (rule 12). Effects text is checked with HB2's
 * `validateEffect` and dry-run (INVALID with the path); the previous version goes to `homebrewRevisions`.
 *
 * Sheets read the campaign's version at once: the resolver (src/lib/homebrew/resolve) answers the original's id with a
 * live replacing row, so nothing on a sheet is rewritten.
 */

/** The longest printed text of a homebrew card (the SRD's longest is about 900 characters). */
export const CARD_TEXT_MAX = 4000;

/** Whether the `homebrew` switch is on for the campaign's GM (its creator). */
async function homebrewOn(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<boolean> {
  return featureOn(ctx, await ctx.db.get("users", campaign.ownerId), "homebrew");
}

async function requireHomebrew(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<void> {
  if (!(await homebrewOn(ctx, campaign))) throw appError("FEATURE_OFF");
}

const entryValidator = v.object(homebrewCardFields).omit("campaignId").extend({ _id: v.id("homebrewCards"), _creationTime: v.number() });

/** The Homebrew page's card list: every card of the campaign (archived included), with whether the switch is on. */
export const list = gmQuery({
  args: {},
  returns: v.object({ enabled: v.boolean(), cards: v.array(entryValidator) }),
  handler: async (ctx) => {
    if (!(await homebrewOn(ctx, ctx.campaign))) return { enabled: false, cards: [] };
    const rows = await ctx.db
      .query("homebrewCards")
      .withIndex("by_campaign_key", (q) => q.eq("campaignId", ctx.campaign._id))
      .take(HOMEBREW_LIMITS.rowsPerTable);
    return { enabled: true, cards: rows.map((row) => without(row, ["campaignId"]) as Omit<Doc<"homebrewCards">, "campaignId">) };
  },
});

/** `row` without the named fields. */
function without(row: object, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));
}

/** The campaign's card row, or NOT_FOUND (another campaign's row looks like a missing one). */
async function loadRow(ctx: QueryCtx & { campaign: Doc<"campaigns"> }, entryId: Id<"homebrewCards">): Promise<Doc<"homebrewCards">> {
  await requireHomebrew(ctx, ctx.campaign);
  const row = await ctx.db.get("homebrewCards", entryId);
  if (row === null || row.campaignId !== ctx.campaign._id) throw appError("NOT_FOUND");
  return row;
}

/** Refuses effects text that does not validate, or whose uses throw in the runner's dry run (INVALID, with the path). */
function checkEffects(text: string, schemaVersion: number): void {
  const check = validateEffect("card", text, schemaVersion);
  if (!check.ok) {
    const issue = check.issues[0];
    throw appError("INVALID", issue ? `${issue.path === "" ? "Effect" : issue.path}: ${issue.message}` : "The effect isn't valid.");
  }
  const broken = dryRun("card", check.value).find((u) => !u.ok && u.reason === "error");
  if (broken && !broken.ok) throw appError("INVALID", `${broken.useId}: ${broken.detail}`);
}

/** Saves the row's current version for Restore, then writes `patch` as the next version. */
async function writeNext(ctx: MutationCtx & { user: Doc<"users"> }, row: Doc<"homebrewCards">, patch: Partial<Doc<"homebrewCards">>): Promise<{ version: number }> {
  const snapshot = without(row, ["_id", "_creationTime", "campaignId", "createdAt", "updatedAt"]);
  await saveRevision(ctx, { campaignId: row.campaignId, table: "homebrewCards", entryId: row._id, version: row.version, snapshot: JSON.stringify(snapshot), createdBy: ctx.user._id });
  const version = row.version + 1;
  await ctx.db.patch("homebrewCards", row._id, { ...patch, version, updatedAt: Date.now() });
  return { version };
}

/**
 * Copies an SRD domain card into the campaign (its printed fields and its effects), replacing the original there or
 * beside it. HOMEBREW_UNKNOWN for an id that is not an SRD card; HOMEBREW_REPLACED when a live copy already replaces it;
 * HOMEBREW_LIMIT at the row cap.
 */
export const create = keyedGmMutation({
  args: { basedOn: v.string(), mode: homebrewModeValidator },
  returns: v.object({ entryId: v.id("homebrewCards"), key: v.string() }),
  handler: async (ctx, args) =>
    ctx.once("homebrew_card_create", args, async () => {
      await requireHomebrew(ctx, ctx.campaign);
      const card = isHomebrewId(args.basedOn) ? undefined : resolveCard(NO_HOMEBREW, args.basedOn);
      if (card === undefined) throw appError("HOMEBREW_UNKNOWN", homebrewMessages.HOMEBREW_UNKNOWN);
      const effect = cardEffect(card.id);
      const effects = effect === undefined ? undefined : JSON.stringify(effect);
      if (effects !== undefined) checkEffects(effects, HOMEBREW_SCHEMA_VERSION);
      const taken = await ctx.db
        .query("homebrewCards")
        .withIndex("by_campaign_key", (q) => q.eq("campaignId", ctx.campaign._id))
        .take(HOMEBREW_LIMITS.rowsPerTable);
      const key = homebrewKeyFor(card.name, taken.map((r) => r.key));
      const now = Date.now();
      const entryId = await insertHomebrew(ctx, ctx.campaign._id, "homebrewCards", {
        campaignId: ctx.campaign._id,
        key,
        mode: args.mode,
        basedOn: card.id,
        schemaVersion: HOMEBREW_SCHEMA_VERSION,
        ...(effects !== undefined ? { effects } : {}),
        version: 1,
        name: card.name,
        domain: card.domain,
        level: card.level,
        type: card.type,
        recallCost: card.recallCost,
        text: card.text,
        createdAt: now,
        updatedAt: now,
      });
      return { entryId, key };
    }),
});

/** One field of one card (rule 12): its printed text, or its effects as JSON text. */
const changeValidator = v.union(v.object({ field: v.literal("text"), value: v.string() }), v.object({ field: v.literal("effects"), value: v.string() }));

/** Changes one field of a card, based on `version` (HOMEBREW_CHANGED when it moved). */
export const update = gmMutation({
  args: { entryId: v.id("homebrewCards"), version: v.number(), change: changeValidator },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version, change }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (change.field === "text") {
      if (change.value.trim() === "" || change.value.length > CARD_TEXT_MAX) throw appError("INVALID", `A card's text is 1 to ${CARD_TEXT_MAX} characters.`);
      return writeNext(ctx, row, { text: change.value });
    }
    checkEffects(change.value, row.schemaVersion);
    await assertEffectsRoom(ctx, "homebrewCards", ctx.campaign._id, change.value, row._id);
    return writeNext(ctx, row, { effects: change.value });
  },
});

/** Replaces the original in the campaign, or sits beside it. A live switch to `replace` refuses HOMEBREW_REPLACED when another copy replaces it. */
export const setMode = gmMutation({
  args: { entryId: v.id("homebrewCards"), version: v.number(), mode: homebrewModeValidator },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version, mode }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (mode === "replace") {
      if (row.basedOn === undefined) throw appError("INVALID", "A card made from scratch has no original to replace.");
      if (row.archivedAt === undefined) await assertOneLiveReplace(ctx, "homebrewCards", ctx.campaign._id, row.basedOn, row._id);
    }
    return writeNext(ctx, row, { mode });
  },
});

/** Archives a card ("delete"): holders keep it; an archived replacing copy gives the original back. */
export const archive = gmMutation({
  args: { entryId: v.id("homebrewCards"), version: v.number() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (row.archivedAt !== undefined) return { version: row.version };
    return writeNext(ctx, row, { archivedAt: Date.now() });
  },
});

/** Brings an archived card back. A replacing copy refuses HOMEBREW_REPLACED while another live copy replaces its original. */
export const restore = gmMutation({
  args: { entryId: v.id("homebrewCards"), version: v.number() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (row.archivedAt === undefined) return { version: row.version };
    if (row.mode === "replace" && row.basedOn !== undefined) await assertOneLiveReplace(ctx, "homebrewCards", ctx.campaign._id, row.basedOn, row._id);
    return writeNext(ctx, row, { archivedAt: undefined });
  },
});
