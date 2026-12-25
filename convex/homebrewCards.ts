import { v } from "convex/values";

import { appError } from "../src/lib/errors/app-error";
import { homebrewMessages } from "../src/lib/errors/homebrew";
import { dryRun } from "../src/lib/homebrew/effect-schema/dry-run";
import { validateEffect } from "../src/lib/homebrew/effect-schema/validate";
import { homebrewId, homebrewKeyFor, isHomebrewId } from "../src/lib/homebrew/ids";
import { HOMEBREW_LIMITS } from "../src/lib/homebrew/limits";
import { NO_HOMEBREW } from "../src/lib/homebrew/overlay";
import { resolveCard } from "../src/lib/homebrew/resolve/card";
import { HOMEBREW_SCHEMA_VERSION } from "../src/lib/homebrew/types";
import { cardEffect } from "../src/lib/srd/card-effects/index";
import type { DomainCardType, DomainId } from "../src/lib/srd/types";
import type { CharacterSheet } from "../src/lib/validation/characters";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { partyOf, readSheet } from "./lib/characterSheet";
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
 *
 * HB6 completes the cards: `update` takes every printed field (name, domain, level, type, Recall Cost, text) besides
 * the effects; `createNew` makes a card from scratch (beside, no effects); `revisions` / `restoreVersion` bring back
 * one of the last 10 versions as a new version; `holders` names the characters who hold the card.
 */

/** The longest printed text of a homebrew card (the SRD's longest is about 900 characters). */
export const CARD_TEXT_MAX = 4000;
/** The longest name of a homebrew card (the SRD's longest is 22 characters). */
export const CARD_NAME_MAX = 60;
/** A card's level: 1 to 10, as the SRD's (CB p.90). */
export const CARD_LEVEL_MAX = 10;
/** The highest Recall Cost a homebrew card may have (the SRD's highest is 4). */
export const CARD_RECALL_MAX = 10;

const cardDomainValidator = homebrewCardFields.domain;
const cardTypeValidator = homebrewCardFields.type;

/** Why a printed field's value is refused (INVALID), or null (plan homebrew HB6). */
function fieldProblem(field: "name" | "text" | "level" | "recallCost", value: string | number): string | null {
  switch (field) {
    case "name":
      return typeof value === "string" && value.trim() !== "" && value.length <= CARD_NAME_MAX ? null : `A card's name is 1 to ${CARD_NAME_MAX} characters.`;
    case "text":
      return typeof value === "string" && value.trim() !== "" && value.length <= CARD_TEXT_MAX ? null : `A card's text is 1 to ${CARD_TEXT_MAX} characters.`;
    case "level":
      return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= CARD_LEVEL_MAX ? null : `A card's level is a whole number from 1 to ${CARD_LEVEL_MAX}.`;
    case "recallCost":
      return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= CARD_RECALL_MAX ? null : `A Recall Cost is a whole number from 0 to ${CARD_RECALL_MAX}.`;
  }
}

function assertField(field: "name" | "text" | "level" | "recallCost", value: string | number): void {
  const problem = fieldProblem(field, value);
  if (problem !== null) throw appError("INVALID", problem);
}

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
  rateLimit: "homebrewEdit",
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

/** One field of one card (rule 12): a printed field, or its effects as JSON text (plan homebrew HB3, HB6). */
const changeValidator = v.union(
  v.object({ field: v.literal("name"), value: v.string() }),
  v.object({ field: v.literal("domain"), value: cardDomainValidator }),
  v.object({ field: v.literal("level"), value: v.number() }),
  v.object({ field: v.literal("type"), value: cardTypeValidator }),
  v.object({ field: v.literal("recallCost"), value: v.number() }),
  v.object({ field: v.literal("text"), value: v.string() }),
  v.object({ field: v.literal("effects"), value: v.string() }),
);

/**
 * Changes one field of a card, based on `version` (HOMEBREW_CHANGED when it moved). A card a character holds stays held
 * whatever its new level or domain (the sheet keeps the id; plan homebrew HB6).
 */
export const update = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewCards"), version: v.number(), change: changeValidator },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version, change }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    switch (change.field) {
      case "name":
        assertField("name", change.value);
        return writeNext(ctx, row, { name: change.value.trim() });
      case "text":
        assertField("text", change.value);
        return writeNext(ctx, row, { text: change.value });
      case "level":
      case "recallCost":
        assertField(change.field, change.value);
        return writeNext(ctx, row, { [change.field]: change.value });
      case "domain":
        return writeNext(ctx, row, { domain: change.value });
      case "type":
        return writeNext(ctx, row, { type: change.value });
      case "effects":
        checkEffects(change.value, row.schemaVersion);
        await assertEffectsRoom(ctx, "homebrewCards", ctx.campaign._id, change.value, row._id);
        return writeNext(ctx, row, { effects: change.value });
    }
  },
});

/** Replaces the original in the campaign, or sits beside it. A live switch to `replace` refuses HOMEBREW_REPLACED when another copy replaces it. */
export const setMode = gmMutation({
  rateLimit: "homebrewEdit",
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
  rateLimit: "homebrewEdit",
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
  rateLimit: "homebrewEdit",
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

/**
 * A card made from scratch (plan homebrew HB6): its printed fields, beside the book (no original), with no effect data
 * (it shows its text and counts as out of combat until the GM gives it effects). HOMEBREW_LIMIT at the row cap.
 */
export const createNew = keyedGmMutation({
  rateLimit: "homebrewEdit",
  args: { name: v.string(), domain: cardDomainValidator, level: v.number(), type: cardTypeValidator, recallCost: v.number(), text: v.string() },
  returns: v.object({ entryId: v.id("homebrewCards"), key: v.string() }),
  handler: async (ctx, args) =>
    ctx.once("homebrew_card_create_new", args, async () => {
      await requireHomebrew(ctx, ctx.campaign);
      assertField("name", args.name);
      assertField("level", args.level);
      assertField("recallCost", args.recallCost);
      assertField("text", args.text);
      const name = args.name.trim();
      const taken = await ctx.db
        .query("homebrewCards")
        .withIndex("by_campaign_key", (q) => q.eq("campaignId", ctx.campaign._id))
        .take(HOMEBREW_LIMITS.rowsPerTable);
      const key = homebrewKeyFor(name, taken.map((r) => r.key));
      const now = Date.now();
      const entryId = await insertHomebrew(ctx, ctx.campaign._id, "homebrewCards", {
        campaignId: ctx.campaign._id,
        key,
        mode: "beside",
        schemaVersion: HOMEBREW_SCHEMA_VERSION,
        version: 1,
        name,
        domain: args.domain,
        level: args.level,
        type: args.type,
        recallCost: args.recallCost,
        text: args.text,
        createdAt: now,
        updatedAt: now,
      });
      return { entryId, key };
    }),
});

/** The printed fields and effects a revision snapshot holds (the row as `writeNext` saved it). */
type CardSnapshot = { name: string; domain: DomainId; level: number; type: DomainCardType; recallCost: number; text: string; effects?: string; schemaVersion?: number };

/** A revision's snapshot, or null when it does not read as a card. */
function readSnapshot(text: string): CardSnapshot | null {
  try {
    const raw = JSON.parse(text) as Partial<CardSnapshot>;
    if (typeof raw.name !== "string" || typeof raw.text !== "string" || typeof raw.level !== "number" || typeof raw.recallCost !== "number") return null;
    if (typeof raw.domain !== "string" || typeof raw.type !== "string") return null;
    if (raw.effects !== undefined && typeof raw.effects !== "string") return null;
    return raw as CardSnapshot;
  } catch {
    return null;
  }
}

const revisionValidator = v.object({
  version: v.number(),
  createdAt: v.number(),
  name: v.string(),
  level: v.number(),
  recallCost: v.number(),
  text: v.string(),
  hasEffects: v.boolean(),
});

/** The card's older versions kept for Restore (at most the last 10), newest first; one that does not read is left out. */
export const revisions = gmQuery({
  args: { entryId: v.id("homebrewCards") },
  returns: v.array(revisionValidator),
  handler: async (ctx, { entryId }) => {
    const row = await loadRow(ctx, entryId);
    const rows = await ctx.db
      .query("homebrewRevisions")
      .withIndex("by_entry_version", (q) => q.eq("entryId", row._id))
      .order("desc")
      .take(HOMEBREW_LIMITS.revisionsPerEntry);
    return rows.flatMap((r) => {
      const snap = readSnapshot(r.snapshot);
      if (snap === null) return [];
      return [{ version: r.version, createdAt: r.createdAt, name: snap.name, level: snap.level, recallCost: snap.recallCost, text: snap.text, hasEffects: snap.effects !== undefined }];
    });
  },
});

/**
 * Brings back an older version's printed fields and effects as the card's next version (the current one goes to the
 * revisions, so it can be brought back too). The mode and the archive state stay as they are. `version` is the card's
 * current version (HOMEBREW_CHANGED when it moved); `revision` names the older version (HOMEBREW_UNKNOWN when it is not kept).
 */
export const restoreVersion = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewCards"), version: v.number(), revision: v.number() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version, revision }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    const saved = await ctx.db
      .query("homebrewRevisions")
      .withIndex("by_entry_version", (q) => q.eq("entryId", row._id).eq("version", revision))
      .first();
    const snap = saved === null ? null : readSnapshot(saved.snapshot);
    if (snap === null) throw appError("HOMEBREW_UNKNOWN", homebrewMessages.HOMEBREW_UNKNOWN);
    assertField("name", snap.name);
    assertField("level", snap.level);
    assertField("recallCost", snap.recallCost);
    assertField("text", snap.text);
    const schemaVersion = snap.schemaVersion ?? row.schemaVersion;
    if (snap.effects !== undefined) {
      checkEffects(snap.effects, schemaVersion);
      await assertEffectsRoom(ctx, "homebrewCards", ctx.campaign._id, snap.effects, row._id);
    }
    return writeNext(ctx, row, {
      name: snap.name,
      domain: snap.domain,
      level: snap.level,
      type: snap.type,
      recallCost: snap.recallCost,
      text: snap.text,
      effects: snap.effects,
      schemaVersion,
    });
  },
});

/**
 * The characters of the campaign who hold the card (in their loadout or vault): under its own id (`hb-<key>`), and
 * under its original's id while it replaces it live. Read from the party's sheets (bounded); a sheet that does not read
 * is skipped.
 */
export const holders = gmQuery({
  args: { entryId: v.id("homebrewCards") },
  returns: v.array(v.object({ characterId: v.id("characters"), name: v.string() })),
  handler: async (ctx, { entryId }) => {
    const row = await loadRow(ctx, entryId);
    const ids = new Set([homebrewId(row.key)]);
    if (row.mode === "replace" && row.archivedAt === undefined && row.basedOn !== undefined) ids.add(row.basedOn);
    const out: { characterId: Id<"characters">; name: string }[] = [];
    for (const c of await partyOf(ctx, ctx.campaign._id)) {
      let sheet: CharacterSheet;
      try {
        sheet = readSheet(c.sheet);
      } catch {
        continue;
      }
      if (sheet.domainCards.owned.some((id) => ids.has(id))) out.push({ characterId: c._id, name: sheet.name });
    }
    return out;
  },
});
