import { v } from "convex/values";

import { validateCustom, type CustomAdversaryInput } from "../src/lib/adversaries/custom";
import { appError } from "../src/lib/errors/app-error";
import { homebrewMessages } from "../src/lib/errors/homebrew";
import { dryRun } from "../src/lib/homebrew/effect-schema/dry-run";
import { validateEffect } from "../src/lib/homebrew/effect-schema/validate";
import { homebrewKeyFor, isHomebrewId } from "../src/lib/homebrew/ids";
import { NO_HOMEBREW } from "../src/lib/homebrew/overlay";
import { resolveAdversary } from "../src/lib/homebrew/resolve/adversary";
import { HOMEBREW_LIMITS } from "../src/lib/homebrew/limits";
import { HOMEBREW_SCHEMA_VERSION } from "../src/lib/homebrew/types";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { MAX_CUSTOM, MAX_INSTANCES } from "./lib/encounters";
import { featureOn } from "./lib/features";
import { gmMutation, gmQuery, keyedGmMutation } from "./lib/functions";
import { assertEffectsRoom, assertOneLiveReplace, assertVersion, homebrewCountsOf, insertHomebrew, saveRevision } from "./lib/homebrew";
import { homebrewModeValidator } from "./lib/validators/homebrew";
import { customAdversaryFields, resistanceValidator } from "./lib/validators/encounters";

/**
 * A campaign's custom adversaries (D8 A5, open question 6: yes): "Duplicate & edit" of an SRD stat block, or a blank
 * one prefilled with the improvised statistics by tier (CB p.208). GM-only: every function is a GM wrapper, so a
 * player gets FORBIDDEN and an outsider NOT_FOUND. Encounters use them through encounters.addAdversary
 * (source `custom`), which snapshots their numbers, so an edit never moves live pips.
 *
 * Plan homebrew HB5: while the `homebrew` switch is on for the campaign's GM, a new block is a homebrew adversary (a
 * key, a mode, its effect data as JSON text checked with HB2's `validateEffect` and dry run, a version): it sits beside
 * its original (`mode: "beside"`, the default, as custom blocks always did) or replaces it in the campaign
 * (`"replace"`: the SRD slug then answers with this block wherever the campaign names it). Its attack, features and
 * effects reach a running encounter at once; the instance's numbers change on the tracker's "Update numbers"
 * (`encounterTracking.updateNumbers`; user answer Q7 a). Rows made before homebrew (no mode) behave as before, until the GM
 * turns one into a homebrew block (`makeHomebrew`, HB16).
 */

const f = customAdversaryFields;
const inputFields = {
  name: f.name,
  tier: f.tier,
  type: f.type,
  hordePerHp: f.hordePerHp,
  description: f.description,
  motives: f.motives,
  difficulty: f.difficulty,
  thresholds: f.thresholds,
  hp: f.hp,
  stress: f.stress,
  attack: f.attack,
  experiences: f.experiences,
  features: f.features,
  /** Plan homebrew HB5 (widened args): resistance and immunity; effect data as JSON text (kept on a homebrew block only). */
  resistance: f.resistance,
  effects: f.effects,
};

/** The editable fields, as the editor sends them on create. */
const customInputValidator = v.object(inputFields);

/** One edit: only the changed fields (CL3); `hordePerHp: null` clears it; features and experiences are whole lists. */
const customPatchValidator = v.object({
  name: v.optional(inputFields.name),
  tier: v.optional(inputFields.tier),
  type: v.optional(inputFields.type),
  hordePerHp: v.optional(v.union(v.number(), v.null())),
  description: v.optional(inputFields.description),
  motives: v.optional(inputFields.motives),
  difficulty: v.optional(inputFields.difficulty),
  thresholds: v.optional(inputFields.thresholds),
  hp: v.optional(inputFields.hp),
  stress: v.optional(inputFields.stress),
  attack: v.optional(inputFields.attack),
  experiences: v.optional(inputFields.experiences),
  features: v.optional(inputFields.features),
  /** Plan homebrew HB5 (widened): `null` clears. `effects` only on a homebrew block (INVALID otherwise). */
  resistance: v.optional(v.union(resistanceValidator, v.null())),
  effects: v.optional(v.union(v.string(), v.null())),
});

const customDocValidator = v.object({ _id: v.id("customAdversaries"), _creationTime: v.number(), ...customAdversaryFields });

/** The campaign's custom adversary, or NOT_FOUND when the id is malformed, the row is gone or it is another campaign's (CD7). */
async function loadCustom(ctx: QueryCtx, campaignId: Id<"campaigns">, customId: string): Promise<Doc<"customAdversaries">> {
  const id = ctx.db.normalizeId("customAdversaries", customId);
  const custom = id === null ? null : await ctx.db.get("customAdversaries", id);
  if (custom === null || custom.campaignId !== campaignId) throw appError("NOT_FOUND");
  return custom;
}

function inputOf(row: Doc<"customAdversaries">): CustomAdversaryInput {
  return {
    name: row.name,
    tier: row.tier,
    type: row.type,
    ...(row.hordePerHp !== undefined ? { hordePerHp: row.hordePerHp } : {}),
    description: row.description,
    motives: row.motives,
    difficulty: row.difficulty,
    thresholds: row.thresholds,
    hp: row.hp,
    stress: row.stress,
    attack: row.attack,
    experiences: row.experiences,
    features: row.features,
  };
}

/** Whether the `homebrew` switch is on for the campaign's GM (its creator), read as `contentOf` reads it. */
async function homebrewOn(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<boolean> {
  return featureOn(ctx, await ctx.db.get("users", campaign.ownerId), "homebrew");
}

/** Refuses adversary effects text that does not validate, or whose uses throw in the runner's dry run (INVALID, with the path). */
function checkEffects(text: string, schemaVersion: number): void {
  const check = validateEffect("adversary", text, schemaVersion);
  if (!check.ok) {
    const issue = check.issues[0];
    throw appError("INVALID", issue ? `${issue.path === "" ? "Effect" : issue.path}: ${issue.message}` : "The effect isn't valid.");
  }
  const broken = dryRun("adversary", check.value).find((u) => !u.ok && u.reason === "error");
  if (broken && !broken.ok) throw appError("INVALID", `${broken.useId}: ${broken.detail}`);
}

/** `row` without the named fields. */
function without(row: object, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));
}

/** Keeps a homebrew block's current version for Restore (`homebrewRevisions`); the next version number. */
async function keepRevision(ctx: MutationCtx & { user: Doc<"users"> }, row: Doc<"customAdversaries">): Promise<number> {
  const version = row.version ?? 1;
  const snapshot = without(row, ["_id", "_creationTime", "campaignId", "createdAt", "updatedAt"]);
  await saveRevision(ctx, { campaignId: row.campaignId, table: "customAdversaries", entryId: row._id, version, snapshot: JSON.stringify(snapshot), createdBy: ctx.user._id });
  return version + 1;
}

/** After a homebrew block is deleted: takes it off `campaigns.homebrewCounts` (`insertHomebrew` counted it) and deletes its versions (at most `revisionsPerEntry` are kept, `saveRevision`). */
async function forgetHomebrew(ctx: MutationCtx & { campaign: Doc<"campaigns"> }, entryId: Id<"customAdversaries">): Promise<void> {
  const counts = homebrewCountsOf(ctx.campaign);
  await ctx.db.patch("campaigns", ctx.campaign._id, { homebrewCounts: { ...counts, adversaries: Math.max(0, counts.adversaries - 1) } });
  const revisions = await ctx.db
    .query("homebrewRevisions")
    .withIndex("by_entry_version", (q) => q.eq("entryId", entryId))
    .take(HOMEBREW_LIMITS.revisionsPerEntry + 5);
  for (const r of revisions) await ctx.db.delete("homebrewRevisions", r._id);
}

/** The campaign's homebrew block based on `version`: NOT_FOUND as `loadCustom`, INVALID for a block made before homebrew, FEATURE_OFF while the switch is off. */
async function loadHomebrew(ctx: QueryCtx & { campaign: Doc<"campaigns"> }, customId: string, version: number): Promise<Doc<"customAdversaries">> {
  const row = await loadCustom(ctx, ctx.campaign._id, customId);
  if (row.mode === undefined) throw appError("INVALID", "Only a homebrew adversary has a mode, an archive and versions.");
  if (!(await homebrewOn(ctx, ctx.campaign))) throw appError("FEATURE_OFF");
  assertVersion(row, version);
  return row;
}

/** The campaign's custom adversaries by name (at most MAX_CUSTOM). */
export const list = gmQuery({
  args: {},
  returns: v.array(customDocValidator),
  handler: async (ctx) =>
    ctx.db
      .query("customAdversaries")
      .withIndex("by_campaign_name", (q) => q.eq("campaignId", ctx.campaign._id))
      .take(MAX_CUSTOM),
});

/**
 * A new custom adversary; `basedOn` names the SRD entry it was duplicated from. CUSTOM_ADVERSARY_LIMIT past MAX_CUSTOM.
 * Plan homebrew HB5: with the `homebrew` switch on it is a homebrew block (`mode`, default "beside"; its `effects`
 * checked, INVALID with the path; HOMEBREW_REPLACED when another live block replaces the same original; HOMEBREW_LIMIT
 * at the row cap). `mode` with the switch off is FEATURE_OFF; without the switch `effects` is not kept.
 */
export const create = keyedGmMutation({
  rateLimit: "homebrewEdit",
  args: { adversary: customInputValidator, basedOn: v.optional(v.string()), mode: v.optional(homebrewModeValidator) },
  returns: v.object({ customId: v.id("customAdversaries") }),
  handler: async (ctx, { adversary, basedOn, mode }) =>
    ctx.once("custom_adversary_create", { adversary, basedOn: basedOn ?? null, ...(mode !== undefined ? { mode } : {}) }, async () => {
      const campaignId = ctx.campaign._id;
      const { effects, ...input } = validateCustom(adversary);
      const original = basedOn === undefined || isHomebrewId(basedOn) ? undefined : resolveAdversary(NO_HOMEBREW, basedOn);
      if (basedOn !== undefined && original === undefined) throw appError("ADVERSARY_UNKNOWN");
      const existing = await ctx.db
        .query("customAdversaries")
        .withIndex("by_campaign_name", (q) => q.eq("campaignId", campaignId))
        .take(MAX_CUSTOM);
      if (existing.length >= MAX_CUSTOM) throw appError("CUSTOM_ADVERSARY_LIMIT");
      const homebrew = await homebrewOn(ctx, ctx.campaign);
      if (mode !== undefined && !homebrew) throw appError("FEATURE_OFF");
      const now = Date.now();
      const row = { campaignId, ...input, ...(basedOn !== undefined ? { basedOn } : {}), createdAt: now, updatedAt: now };
      if (!homebrew) return { customId: await ctx.db.insert("customAdversaries", row) };
      const rowMode = mode ?? "beside";
      if (rowMode === "replace" && basedOn === undefined) throw appError("INVALID", "A block made from scratch has no original to replace.");
      if (effects !== undefined) checkEffects(effects, HOMEBREW_SCHEMA_VERSION);
      const key = homebrewKeyFor(input.name, existing.flatMap((r) => (r.key === undefined ? [] : [r.key])));
      const customId = await insertHomebrew(ctx, campaignId, "customAdversaries", {
        ...row,
        key,
        mode: rowMode,
        schemaVersion: HOMEBREW_SCHEMA_VERSION,
        ...(effects !== undefined ? { effects } : {}),
        version: 1,
      });
      return { customId };
    }),
});

/**
 * An edit of one custom adversary: the changed fields only, checked together with the rest of the block. Patched, so a
 * homebrew block keeps its key, mode and effects (plan homebrew HB5); on a homebrew block the previous version goes to
 * `homebrewRevisions` and `version` (when sent) must be the current one (HOMEBREW_CHANGED). `effects` (JSON text, or
 * null to clear) only on a homebrew block, with the switch on.
 */
export const update = gmMutation({
  rateLimit: "homebrewEdit",
  args: { customId: v.string(), patch: customPatchValidator, version: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { customId, patch, version }) => {
    const custom = await loadCustom(ctx, ctx.campaign._id, customId);
    const homebrew = custom.mode !== undefined;
    if (homebrew && version !== undefined) assertVersion(custom, version);
    const { hordePerHp, resistance, effects, ...rest } = patch;
    if (effects !== undefined) {
      if (!homebrew) throw appError("INVALID", "Only a homebrew adversary keeps effect data.");
      if (!(await homebrewOn(ctx, ctx.campaign))) throw appError("FEATURE_OFF");
    }
    const merged: CustomAdversaryInput = { ...inputOf(custom), ...rest };
    if (hordePerHp === null) delete merged.hordePerHp;
    else if (hordePerHp !== undefined) merged.hordePerHp = hordePerHp;
    const input = validateCustom(merged);
    // A patch: `hordePerHp: undefined` removes it from a block that is no longer a Horde; every other field is kept.
    const next: Partial<Doc<"customAdversaries">> = { ...input, hordePerHp: input.hordePerHp, updatedAt: Date.now() };
    if (resistance !== undefined) next.resistance = resistance ?? undefined;
    if (effects !== undefined) {
      if (effects !== null) {
        checkEffects(effects, custom.schemaVersion ?? HOMEBREW_SCHEMA_VERSION);
        await assertEffectsRoom(ctx, "customAdversaries", ctx.campaign._id, effects, custom._id);
      }
      next.effects = effects ?? undefined;
    }
    if (homebrew) next.version = await keepRevision(ctx, custom);
    await ctx.db.patch("customAdversaries", custom._id, next);
    return null;
  },
});

/**
 * Plan homebrew HB16: turns a block made before homebrew into a homebrew one beside its original: it gets a key, version 1
 * and a place in the row cap (HOMEBREW_LIMIT), and can then hold effects, replace its original and be archived. Its
 * printed fields do not change. A block that is one already comes back as it is; FEATURE_OFF with the switch off.
 */
export const makeHomebrew = gmMutation({
  rateLimit: "homebrewEdit",
  args: { customId: v.string() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { customId }) => {
    const row = await loadCustom(ctx, ctx.campaign._id, customId);
    if (!(await homebrewOn(ctx, ctx.campaign))) throw appError("FEATURE_OFF");
    if (row.mode !== undefined) return { version: row.version ?? 1 };
    const counts = homebrewCountsOf(ctx.campaign);
    if (counts.adversaries >= HOMEBREW_LIMITS.rowsPerTable) throw appError("HOMEBREW_LIMIT", homebrewMessages.HOMEBREW_LIMIT);
    const rows = await ctx.db
      .query("customAdversaries")
      .withIndex("by_campaign_name", (q) => q.eq("campaignId", ctx.campaign._id))
      .take(MAX_CUSTOM);
    const key = homebrewKeyFor(row.name, rows.flatMap((r) => (r.key === undefined ? [] : [r.key])));
    await ctx.db.patch("customAdversaries", row._id, { key, mode: "beside", schemaVersion: HOMEBREW_SCHEMA_VERSION, version: 1, updatedAt: Date.now() });
    await ctx.db.patch("campaigns", ctx.campaign._id, { homebrewCounts: { ...counts, adversaries: counts.adversaries + 1 } });
    return { version: 1 };
  },
});

/**
 * Plan homebrew HB5: a homebrew block replaces its original in the campaign, or sits beside it. A live switch to
 * `replace` refuses HOMEBREW_REPLACED when another block replaces it; INVALID for a block made from scratch.
 */
export const setMode = gmMutation({
  rateLimit: "homebrewEdit",
  args: { customId: v.string(), version: v.number(), mode: homebrewModeValidator },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { customId, version, mode }) => {
    const row = await loadHomebrew(ctx, customId, version);
    if (mode === "replace") {
      if (row.basedOn === undefined) throw appError("INVALID", "A block made from scratch has no original to replace.");
      if (row.archivedAt === undefined) await assertOneLiveReplace(ctx, "customAdversaries", ctx.campaign._id, row.basedOn, row._id);
    }
    const next = await keepRevision(ctx, row);
    await ctx.db.patch("customAdversaries", row._id, { mode, version: next, updatedAt: Date.now() });
    return { version: next };
  },
});

/** Plan homebrew HB5: archives a homebrew block ("delete"): out of the pickers, encounters keep it; an archived replacing block gives the original back. */
export const archive = gmMutation({
  rateLimit: "homebrewEdit",
  args: { customId: v.string(), version: v.number() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { customId, version }) => {
    const row = await loadHomebrew(ctx, customId, version);
    if (row.archivedAt !== undefined) return { version };
    const next = await keepRevision(ctx, row);
    await ctx.db.patch("customAdversaries", row._id, { archivedAt: Date.now(), version: next, updatedAt: Date.now() });
    return { version: next };
  },
});

/** Plan homebrew HB5: brings an archived homebrew block back; a replacing one refuses HOMEBREW_REPLACED while another live block replaces its original. */
export const restore = gmMutation({
  rateLimit: "homebrewEdit",
  args: { customId: v.string(), version: v.number() },
  returns: v.object({ version: v.number() }),
  handler: async (ctx, { customId, version }) => {
    const row = await loadHomebrew(ctx, customId, version);
    if (row.archivedAt === undefined) return { version };
    if (row.mode === "replace" && row.basedOn !== undefined) await assertOneLiveReplace(ctx, "customAdversaries", ctx.campaign._id, row.basedOn, row._id);
    const next = await keepRevision(ctx, row);
    await ctx.db.patch("customAdversaries", row._id, { archivedAt: undefined, version: next, updatedAt: Date.now() });
    return { version: next };
  },
});

/**
 * Deletes a custom adversary. Refused (ENCOUNTER_RULE) while the running encounter uses it; draft and ended encounters
 * keep their instances' snapshots, which then show as a deleted custom adversary. A homebrew block's place in the row cap
 * and its older versions go with it.
 */
export const remove = gmMutation({
  rateLimit: "homebrewEdit",
  args: { customId: v.string() },
  returns: v.null(),
  handler: async (ctx, { customId }) => {
    const custom = await loadCustom(ctx, ctx.campaign._id, customId);
    const running = await ctx.db
      .query("encounters")
      .withIndex("by_campaign_status_updated", (q) => q.eq("campaignId", ctx.campaign._id).eq("status", "running"))
      .first();
    if (running !== null) {
      const instances = await ctx.db
        .query("encounterAdversaries")
        .withIndex("by_encounter_order", (q) => q.eq("encounterId", running._id))
        .take(MAX_INSTANCES + 1);
      if (instances.some((i) => i.source.kind === "custom" && i.source.customId === custom._id)) {
        throw appError("ENCOUNTER_RULE", `${custom.name} is in the running encounter. End it or remove the adversary from it first.`);
      }
    }
    await ctx.db.delete("customAdversaries", custom._id);
    if (custom.mode !== undefined) await forgetHomebrew(ctx, custom._id);
    return null;
  },
});

