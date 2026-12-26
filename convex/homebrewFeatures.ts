import { v } from "convex/values";

import { replaceableFeatures, type OwnedFeature } from "../src/lib/domain/feature-effects/owned";
import { featureHashCollision } from "../src/lib/domain/feature-effects/passives";
import { appError } from "../src/lib/errors/app-error";
import { homebrewMessages } from "../src/lib/errors/homebrew";
import { resolveOptions } from "../src/lib/frames/options";
import { dryRun } from "../src/lib/homebrew/effect-schema/dry-run";
import { validateEffect } from "../src/lib/homebrew/effect-schema/validate";
import { homebrewFeatureId, homebrewKeyFor, isBesideFeatureSource, isHomebrewId, parseHomebrewId } from "../src/lib/homebrew/ids";
import { HOMEBREW_LIMITS } from "../src/lib/homebrew/limits";
import { NO_HOMEBREW } from "../src/lib/homebrew/overlay";
import { resolveFeature } from "../src/lib/homebrew/resolve/feature";
import { HOMEBREW_SCHEMA_VERSION, type HomebrewFeatureSource } from "../src/lib/homebrew/types";
import { featureEffect } from "../src/lib/srd/feature-effects/index";
import { HOMEBREW_FEATURES_MAX, type CharacterSheet } from "../src/lib/validation/characters";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { logAction } from "./lib/actionLog";
import { partyOf, readSheet, saveSheet } from "./lib/characterSheet";
import { ownedHere } from "./lib/featureOwned";
import { featureOn } from "./lib/features";
import { gmMutation, gmQuery, keyedGmMutation } from "./lib/functions";
import { assertEffectsRoom, assertOneLiveReplace, assertVersion, contentOf, insertHomebrew, saveRevision } from "./lib/homebrew";
import { homebrewFeatureFields, homebrewModeValidator } from "./lib/validators/homebrew";

/**
 * A campaign's homebrew class, subclass, ancestry and community features (plan homebrew HB12; Q1 a). The GM and every
 * co-GM copy an SRD feature (replacing it in the campaign, or beside it) or make one from scratch, change its name,
 * text and effects, switch the mode, archive and restore it, and bring back one of the last 10 versions. GM wrappers
 * only (player FORBIDDEN, outsider NOT_FOUND); every call refuses with FEATURE_OFF while the `homebrew` switch is off for
 * the campaign's GM. Writes are keyed (create) or name the version they were based on (HOMEBREW_CHANGED) and send one
 * field (rule 12). Effects text runs HB2's `validateEffect("feature", …)` and dry run (INVALID with the path).
 *
 * - A replacing copy answers under its original's id, so every holder's sheet, drawer, limits and tokens follow it at
 *   once (the resolver; nothing on a sheet is rewritten). A Hope feature (`hope:<class>`) can only be replaced: its id
 *   has no slug for a beside id.
 * - A beside copy or a new feature (`<source>:homebrew:<key>`) is given by the GM to chosen characters (`give`, Q1 a)
 *   and taken back (`take`): each is a GM intent that saves the sheet's `homebrewFeatures` and writes one public,
 *   undoable action-log row with the sheet before, so `actionLog.undo` takes it back. It can take the place of one
 *   feature the character has (HB12b; the sheet's `homebrewReplaces`): that one is not held while the given one is, and is back after `take`.
 * - A new feature's id is refused (fresh key tried) when its `feat:<hash>` effect key would equal an SRD feature's
 *   (`featureHashCollision`, HB4).
 * - The 13 features that run on built-in code (Q4 a, src/lib/domain/class-features/built-in.ts): a copy's name, text and
 *   steps are editable. While a copy replaces the original live, steps of its own switch the built-in part off in the
 *   campaign (HB17, built-in-off.ts); setting them back to the book's, archiving or `beside` switches it on again.
 * - Upgrades live in the entry itself (`FeatureEffect.upgrades`), so a copy keeps the original's; HB2's validator refuses
 *   an upgrade whose use is gone, and the editor names it.
 */

/** The longest printed text of a homebrew feature (the SRD's longest is about 1,100 characters). */
export const FEATURE_TEXT_MAX = 4000;
/** The longest name of a homebrew feature. */
export const FEATURE_NAME_MAX = 60;

/** How many fresh keys `freeKey` tries before refusing (a hash collision is about one in four billion). */
const KEY_TRIES = 20;

const besideSourceValidator = v.union(v.literal("class"), v.literal("subclass"), v.literal("ancestry"), v.literal("community"));

function fieldProblem(field: "name" | "text", value: string): string | null {
  const max = field === "name" ? FEATURE_NAME_MAX : FEATURE_TEXT_MAX;
  return value.trim() !== "" && value.length <= max ? null : `A feature's ${field} is 1 to ${max} characters.`;
}

function assertField(field: "name" | "text", value: string): void {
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

/** `row` without the named fields. */
function without(row: object, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));
}

/** The row's own id (`<source>:homebrew:<key>`), or null for a Hope feature (it has none). */
export function ownFeatureId(row: Pick<Doc<"homebrewFeatures">, "source" | "key">): string | null {
  return isBesideFeatureSource(row.source) ? homebrewFeatureId(row.source, row.key) : null;
}

const entryValidator = v
  .object(homebrewFeatureFields)
  .omit("campaignId")
  .extend({ _id: v.id("homebrewFeatures"), _creationTime: v.number(), featureId: v.union(v.string(), v.null()) });

/** The Homebrew page's feature list: every feature of the campaign (archived included), with its own id. */
export const list = gmQuery({
  args: {},
  returns: v.object({ enabled: v.boolean(), features: v.array(entryValidator) }),
  handler: async (ctx) => {
    if (!(await homebrewOn(ctx, ctx.campaign))) return { enabled: false, features: [] };
    const rows = await ctx.db
      .query("homebrewFeatures")
      .withIndex("by_campaign_key", (q) => q.eq("campaignId", ctx.campaign._id))
      .take(HOMEBREW_LIMITS.rowsPerTable);
    return {
      enabled: true,
      features: rows.map((row) => ({ ...(without(row, ["campaignId"]) as Omit<Doc<"homebrewFeatures">, "campaignId">), featureId: ownFeatureId(row) })),
    };
  },
});

/** The campaign's feature row, or NOT_FOUND (another campaign's row looks like a missing one). */
async function loadRow(ctx: QueryCtx & { campaign: Doc<"campaigns"> }, entryId: Id<"homebrewFeatures">): Promise<Doc<"homebrewFeatures">> {
  await requireHomebrew(ctx, ctx.campaign);
  const row = await ctx.db.get("homebrewFeatures", entryId);
  if (row === null || row.campaignId !== ctx.campaign._id) throw appError("NOT_FOUND");
  return row;
}

/** Refuses effects text that does not validate, or whose uses throw in the runner's dry run (INVALID, with the path). */
function checkEffects(text: string, schemaVersion: number): void {
  const check = validateEffect("feature", text, schemaVersion);
  if (!check.ok) {
    const issue = check.issues[0];
    throw appError("INVALID", issue ? `${issue.path === "" ? "Effect" : issue.path}: ${issue.message}` : "The effect isn't valid.");
  }
  const broken = dryRun("feature", check.value).find((u) => !u.ok && u.reason === "error");
  if (broken && !broken.ok) throw appError("INVALID", `${broken.useId}: ${broken.detail}`);
}

/** Saves the row's current version for Restore, then writes `patch` as the next version. */
async function writeNext(
  ctx: MutationCtx & { user: Doc<"users"> },
  row: Doc<"homebrewFeatures">,
  patch: Partial<Doc<"homebrewFeatures">>,
): Promise<{ version: number }> {
  const snapshot = without(row, ["_id", "_creationTime", "campaignId", "createdAt", "updatedAt"]);
  await saveRevision(ctx, { campaignId: row.campaignId, table: "homebrewFeatures", entryId: row._id, version: row.version, snapshot: JSON.stringify(snapshot), createdBy: ctx.user._id });
  const version = row.version + 1;
  await ctx.db.patch("homebrewFeatures", row._id, { ...patch, version, updatedAt: Date.now() });
  return { version };
}

/**
 * A free key for a feature of `source` named `name`: not taken in the campaign, and (for a source with its own id) whose
 * id's `feat:<hash>` is no SRD feature's (HB4's `featureHashCollision`). HOMEBREW_KEY_TAKEN when none is found.
 */
async function freeKey(ctx: QueryCtx & { campaign: Doc<"campaigns"> }, source: HomebrewFeatureSource, name: string): Promise<string> {
  const rows = await ctx.db
    .query("homebrewFeatures")
    .withIndex("by_campaign_key", (q) => q.eq("campaignId", ctx.campaign._id))
    .take(HOMEBREW_LIMITS.rowsPerTable);
  const taken = rows.map((r) => r.key);
  for (let i = 0; i < KEY_TRIES; i++) {
    const key = homebrewKeyFor(name, taken);
    if (!isBesideFeatureSource(source) || featureHashCollision(homebrewFeatureId(source, key)) === null) return key;
    taken.push(key);
  }
  throw appError("HOMEBREW_KEY_TAKEN", homebrewMessages.HOMEBREW_KEY_TAKEN);
}

/**
 * Copies an SRD class (Hope included), subclass, ancestry or community feature into the campaign (its name, text and
 * effect entry), replacing the original there or beside it. HOMEBREW_UNKNOWN for an id that is not such a feature;
 * INVALID for a Hope feature beside (it has no id of its own); HOMEBREW_REPLACED when a live copy already replaces it;
 * HOMEBREW_LIMIT at the row cap.
 */
export const create = keyedGmMutation({
  rateLimit: "homebrewEdit",
  args: { basedOn: v.string(), mode: homebrewModeValidator },
  returns: v.object({ entryId: v.id("homebrewFeatures"), key: v.string() }),
  handler: async (ctx, args) =>
    ctx.once("homebrew_feature_create", args, async () => {
      await requireHomebrew(ctx, ctx.campaign);
      const feature = isHomebrewId(args.basedOn) ? undefined : resolveFeature(NO_HOMEBREW, args.basedOn);
      if (feature === undefined) throw appError("HOMEBREW_UNKNOWN", homebrewMessages.HOMEBREW_UNKNOWN);
      if (args.mode === "beside" && !isBesideFeatureSource(feature.source)) throw appError("INVALID", "A Hope feature can only be replaced.");
      const effect = featureEffect(feature.featureId);
      const effects = effect === undefined ? undefined : JSON.stringify(effect);
      if (effects !== undefined) checkEffects(effects, HOMEBREW_SCHEMA_VERSION);
      const key = await freeKey(ctx, feature.source, feature.name);
      const now = Date.now();
      const entryId = await insertHomebrew(ctx, ctx.campaign._id, "homebrewFeatures", {
        campaignId: ctx.campaign._id,
        key,
        mode: args.mode,
        basedOn: feature.featureId,
        schemaVersion: HOMEBREW_SCHEMA_VERSION,
        ...(effects !== undefined ? { effects } : {}),
        version: 1,
        source: feature.source,
        name: feature.name,
        text: feature.text,
        createdAt: now,
        updatedAt: now,
      });
      return { entryId, key };
    }),
});

/**
 * A feature made from scratch: a class, subclass, ancestry or community feature with a name and text, beside the book
 * (no original), without effect data (it shows its text and counts as out of combat until the GM gives it effects).
 * The GM gives it to characters with `give`.
 */
export const createNew = keyedGmMutation({
  rateLimit: "homebrewEdit",
  args: { source: besideSourceValidator, name: v.string(), text: v.string() },
  returns: v.object({ entryId: v.id("homebrewFeatures"), key: v.string() }),
  handler: async (ctx, args) =>
    ctx.once("homebrew_feature_create_new", args, async () => {
      await requireHomebrew(ctx, ctx.campaign);
      assertField("name", args.name);
      assertField("text", args.text);
      const name = args.name.trim();
      const key = await freeKey(ctx, args.source, name);
      const now = Date.now();
      const entryId = await insertHomebrew(ctx, ctx.campaign._id, "homebrewFeatures", {
        campaignId: ctx.campaign._id,
        key,
        mode: "beside",
        schemaVersion: HOMEBREW_SCHEMA_VERSION,
        version: 1,
        source: args.source,
        name,
        text: args.text,
        createdAt: now,
        updatedAt: now,
      });
      return { entryId, key };
    }),
});

/** One field of one feature (rule 12): its name, its text, or its effects as JSON text. */
const changeValidator = v.union(
  v.object({ field: v.literal("name"), value: v.string() }),
  v.object({ field: v.literal("text"), value: v.string() }),
  v.object({ field: v.literal("effects"), value: v.string() }),
);

/**
 * Changes one field of a feature, based on `version` (HOMEBREW_CHANGED when it moved). Holders see it at once, in a live
 * session too (Q3 a); a queued prompt that names a use the edit removed refuses with HOMEBREW_CHANGED (HB9).
 */
export const update = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewFeatures"), version: v.number(), change: changeValidator },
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
      case "effects":
        checkEffects(change.value, row.schemaVersion);
        await assertEffectsRoom(ctx, "homebrewFeatures", ctx.campaign._id, change.value, row._id);
        return writeNext(ctx, row, { effects: change.value });
    }
  },
});

/**
 * Replaces the original in the campaign, or sits beside it. A switch to `replace` refuses HOMEBREW_REPLACED while
 * another live copy replaces it; INVALID for a feature from scratch (no original) and for a Hope feature to `beside`.
 */
export const setMode = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewFeatures"), version: v.number(), mode: homebrewModeValidator },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version, mode }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (mode === "replace") {
      if (row.basedOn === undefined) throw appError("INVALID", "A feature made from scratch has no original to replace.");
      if (row.archivedAt === undefined) await assertOneLiveReplace(ctx, "homebrewFeatures", ctx.campaign._id, row.basedOn, row._id);
    } else if (!isBesideFeatureSource(row.source)) {
      throw appError("INVALID", "A Hope feature can only be replaced.");
    }
    return writeNext(ctx, row, { mode });
  },
});

/** Archives a feature ("delete"): characters it was given keep it; an archived replacing copy gives the original back. */
export const archive = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewFeatures"), version: v.number() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (row.archivedAt !== undefined) return { version: row.version };
    return writeNext(ctx, row, { archivedAt: Date.now() });
  },
});

/** Brings an archived feature back. A replacing copy refuses HOMEBREW_REPLACED while another live copy replaces its original. */
export const restore = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewFeatures"), version: v.number() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { entryId, version }) => {
    const row = await loadRow(ctx, entryId);
    assertVersion(row, version);
    if (row.archivedAt === undefined) return { version: row.version };
    if (row.mode === "replace" && row.basedOn !== undefined) await assertOneLiveReplace(ctx, "homebrewFeatures", ctx.campaign._id, row.basedOn, row._id);
    return writeNext(ctx, row, { archivedAt: undefined });
  },
});

/** The name, text and effects a revision snapshot holds (the row as `writeNext` saved it). */
type FeatureSnapshot = { name: string; text: string; effects?: string; schemaVersion?: number };

/** A revision's snapshot, or null when it does not read as a feature. */
function readSnapshot(text: string): FeatureSnapshot | null {
  try {
    const raw = JSON.parse(text) as Partial<FeatureSnapshot>;
    if (typeof raw.name !== "string" || typeof raw.text !== "string") return null;
    if (raw.effects !== undefined && typeof raw.effects !== "string") return null;
    return raw as FeatureSnapshot;
  } catch {
    return null;
  }
}

const revisionValidator = v.object({ version: v.number(), createdAt: v.number(), name: v.string(), text: v.string(), hasEffects: v.boolean() });

/** The feature's older versions kept for Restore (at most the last 10), newest first; one that does not read is left out. */
export const revisions = gmQuery({
  args: { entryId: v.id("homebrewFeatures") },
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
      return snap === null ? [] : [{ version: r.version, createdAt: r.createdAt, name: snap.name, text: snap.text, hasEffects: snap.effects !== undefined }];
    });
  },
});

/**
 * Brings back an older version's name, text and effects as the feature's next version (the current one goes to the
 * revisions too). The mode and the archive state stay. HOMEBREW_CHANGED when `version` moved; HOMEBREW_UNKNOWN when the
 * revision is not kept.
 */
export const restoreVersion = gmMutation({
  rateLimit: "homebrewEdit",
  args: { entryId: v.id("homebrewFeatures"), version: v.number(), revision: v.number() },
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
    assertField("text", snap.text);
    const schemaVersion = snap.schemaVersion ?? row.schemaVersion;
    if (snap.effects !== undefined) {
      checkEffects(snap.effects, schemaVersion);
      await assertEffectsRoom(ctx, "homebrewFeatures", ctx.campaign._id, snap.effects, row._id);
    }
    return writeNext(ctx, row, { name: snap.name, text: snap.text, effects: snap.effects, schemaVersion });
  },
});

/** A sheet that reads, or null (a corrupt sheet is skipped by the party reads). */
function sheetOrNull(raw: Doc<"characters">["sheet"]): CharacterSheet | null {
  try {
    return readSheet(raw);
  } catch {
    return null;
  }
}

/**
 * The characters of the campaign who hold the feature: the ones it was given (under its own id), and while it replaces
 * live every character whose sheet holds the original (`owned`, with the campaign's options). `given` marks the first.
 */
export const holders = gmQuery({
  args: { entryId: v.id("homebrewFeatures") },
  returns: v.array(v.object({ characterId: v.id("characters"), name: v.string(), given: v.boolean() })),
  handler: async (ctx, { entryId }) => {
    const row = await loadRow(ctx, entryId);
    const own = ownFeatureId(row);
    const original = row.mode === "replace" && row.archivedAt === undefined ? row.basedOn : undefined;
    const overlay = original === undefined ? NO_HOMEBREW : await contentOf(ctx, ctx.campaign);
    const out: { characterId: Id<"characters">; name: string; given: boolean }[] = [];
    for (const c of await partyOf(ctx, ctx.campaign._id)) {
      const sheet = sheetOrNull(c.sheet);
      if (sheet === null) continue;
      const given = own !== null && (sheet.homebrewFeatures ?? []).includes(own);
      const holdsOriginal = original !== undefined && ownedHere(sheet, ctx.campaign, overlay).some((f) => f.featureId === original);
      if (given || holdsOriginal) out.push({ characterId: c._id, name: sheet.name, given });
    }
    return out;
  },
});

/** The campaign's character, or NOT_FOUND. */
async function campaignCharacter(ctx: QueryCtx & { campaign: Doc<"campaigns"> }, characterId: Id<"characters">): Promise<Doc<"characters">> {
  const character = await ctx.db.get("characters", characterId);
  if (character === null || character.campaignId !== ctx.campaign._id) throw appError("NOT_FOUND");
  return character;
}

/** The feature `id` of the sheet a given one can take the place of (`replaceableFeatures`, the campaign's version), or INVALID. */
async function replaceable(ctx: QueryCtx & { campaign: Doc<"campaigns"> }, sheet: CharacterSheet, id: string): Promise<OwnedFeature> {
  const overlay = await contentOf(ctx, ctx.campaign);
  const { hopeAndFear } = resolveOptions(ctx.campaign.frameId, ctx.campaign.options);
  const found = replaceableFeatures(sheet, { hopeAndFear, overlay }).find((f) => f.featureId === id);
  if (found !== undefined) return found;
  const held = ownedHere(sheet, ctx.campaign, overlay).find((f) => f.featureId === id);
  throw appError("INVALID", held === undefined ? `${sheet.name} does not have that feature.` : `${held.name} can't be replaced on one character. Give the new feature beside it.`);
}

/**
 * Gives a beside or new feature, named by its own id (`<source>:homebrew:<key>`), to one character (Q1 a): it joins the sheet's `homebrewFeatures`, so the sheet
 * and the drawer hold it (HB4's `owned`). A GM intent with one public, undoable action-log row (the sheet before).
 * HOMEBREW_UNKNOWN for an id that is no feature of the campaign; INVALID for a replacing copy (it reaches the original's
 * holders on its own), an archived one, or a sheet already at HOMEBREW_FEATURES_MAX; giving one already given is a no-op.
 *
 * `replaces` (HB12b, Q1 a): the id of a feature the character has, whose place the given one takes while it is held.
 * INVALID for one they do not hold (or that another given feature replaced), a Hope, transformation, Beastform or given
 * feature, or one that also runs outside `owned()` (`replaceableFeatures`); INVALID too when the character already has
 * the given feature without that pair (take it back first).
 */
export const give = keyedGmMutation({
  rateLimit: "homebrewEdit",
  args: { characterId: v.id("characters"), featureId: v.string(), replaces: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) =>
    ctx.once("homebrew_feature_give", args, async () => {
      await requireHomebrew(ctx, ctx.campaign);
      const parts = parseHomebrewId(args.featureId);
      const row =
        parts?.kind === "feature"
          ? await ctx.db
              .query("homebrewFeatures")
              .withIndex("by_campaign_key", (q) => q.eq("campaignId", ctx.campaign._id).eq("key", parts.key))
              .first()
          : null;
      if (row === null || parts?.kind !== "feature" || row.source !== parts.source) throw appError("HOMEBREW_UNKNOWN", homebrewMessages.HOMEBREW_UNKNOWN);
      const featureId = args.featureId;
      if (row.mode !== "beside") throw appError("INVALID", "A replacing feature reaches the original's holders on its own.");
      if (row.archivedAt !== undefined) throw appError("INVALID", "Restore this feature before giving it.");
      const character = await campaignCharacter(ctx, args.characterId);
      const sheet = readSheet(character.sheet);
      const held = sheet.homebrewFeatures ?? [];
      const { replaces } = args;
      const pairs = sheet.homebrewReplaces ?? [];
      if (held.includes(featureId)) {
        if (replaces === undefined || pairs.some((p) => p.given === featureId && p.replaced === replaces)) return null;
        throw appError("INVALID", `${sheet.name} already has this feature. Take it back, then give it in the other one's place.`);
      }
      if (held.length >= HOMEBREW_FEATURES_MAX) throw appError("INVALID", `A character can be given at most ${HOMEBREW_FEATURES_MAX} homebrew features.`);
      const replaced = replaces === undefined ? undefined : await replaceable(ctx, sheet, replaces);
      const next: CharacterSheet = { ...sheet, homebrewFeatures: [...held, featureId] };
      if (replaced !== undefined) next.homebrewReplaces = [...pairs.filter((p) => p.given !== featureId), { given: featureId, replaced: replaced.featureId }];
      await saveSheet(ctx, character._id, next, character);
      await logAction(ctx, {
        campaignId: ctx.campaign._id,
        characterId: character._id,
        actorId: ctx.user._id,
        kind: "feature",
        visibility: "public",
        summary: `${sheet.name} is given the homebrew feature ${row.name}${replaced === undefined ? "" : ` in place of ${replaced.name}`}`,
        before: sheet,
        undoable: true,
      });
      return null;
    }),
});

/**
 * Takes a given feature back from one character (by its feature id, so an archived or since-deleted row can be taken
 * back too); a feature it took the place of is held again. A GM intent with one public, undoable action-log row; taking back one the sheet does not hold is a no-op.
 */
export const take = keyedGmMutation({
  rateLimit: "homebrewEdit",
  args: { characterId: v.id("characters"), featureId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) =>
    ctx.once("homebrew_feature_take", args, async () => {
      await requireHomebrew(ctx, ctx.campaign);
      const character = await campaignCharacter(ctx, args.characterId);
      const sheet = readSheet(character.sheet);
      const held = sheet.homebrewFeatures ?? [];
      if (!held.includes(args.featureId)) return null;
      const overlay = await contentOf(ctx, ctx.campaign);
      const name = resolveFeature(overlay, args.featureId)?.name ?? "a homebrew feature";
      const rest = held.filter((id) => id !== args.featureId);
      const next: CharacterSheet = { ...sheet, homebrewFeatures: rest };
      if (rest.length === 0) delete next.homebrewFeatures;
      const pairs = (sheet.homebrewReplaces ?? []).filter((p) => p.given !== args.featureId);
      if (pairs.length > 0) next.homebrewReplaces = pairs;
      else delete next.homebrewReplaces;
      await saveSheet(ctx, character._id, next, character);
      await logAction(ctx, {
        campaignId: ctx.campaign._id,
        characterId: character._id,
        actorId: ctx.user._id,
        kind: "feature",
        visibility: "public",
        summary: `${sheet.name} no longer has the homebrew feature ${name}`,
        before: sheet,
        undoable: true,
      });
      return null;
    }),
});
