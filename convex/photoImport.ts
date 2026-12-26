import { ConvexError, v } from "convex/values";

import { derivedDefense } from "../src/lib/domain/characters/derived";
import { appError } from "../src/lib/errors/app-error";
import { unreachableMessage, type PhotoImportUnreachable, type UnreachableReason } from "../src/lib/errors/photoImport";
import { resolveOptions } from "../src/lib/frames/options";
import { MAX_PHOTOS, PHOTO_TYPES, type PhotoReadResult } from "../src/lib/import/draft";
import { buildOverlay, isEmptyOverlay } from "../src/lib/homebrew/overlay";
import type { HomebrewContent } from "../src/lib/homebrew/types";
import { sheetFromImport } from "../src/lib/import/sheet";
import { readResultFromReply, SHEET_READING_JSON_SCHEMA, sheetPrompt } from "../src/lib/import/sheet-photo";
import { ADVANCEMENT_OPTIONS, characterSheetSchema } from "../src/lib/validation/characters";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { logAction } from "./lib/actionLog";
import { refuseArchived } from "./lib/archived";
import { apiKey, ClaudeFailure, defaultModel, messagesCreate, SONNET } from "./lib/claude";
import { enforceClaudeDailyLimit } from "./lib/claudeDailyLimit";
import { storedSheet } from "./lib/characterSheet";
import { featureScope } from "./lib/featureScope";
import { claimFile, deleteOwnFile, isAllowedImage, isClaimed } from "./lib/files";
import { gmMutation, gmQuery, keyedGmMutation, userAction } from "./lib/functions";
import { contentOf, homebrewRowsOf } from "./lib/homebrew";
import { campaignAccess } from "./lib/permissions";
import { ruleMode } from "./lib/ruleModes";
import { goldValidator, traitIdValidator, traitsValidator } from "./lib/validators/characters";
import { homebrewArmorValidator, homebrewCardFields, homebrewWeaponValidator } from "./lib/validators/homebrew";

/**
 * Photo import (D5 T7, decisions 13 and 14). The GM uploads up to four photos
 * of a paper sheet (`uploadUrl` + `claim`, recorded as `files` kind
 * `photoImport` on the campaign), `read` sends them to the Claude Messages API
 * once and deletes them (kept only when the API can't be reached, for Try
 * again), and `create` saves the sheet the GM
 * reviewed. Hidden unless `ANTHROPIC_API_KEY` is set on the deployment; the key
 * never leaves the server and is read only in `convex/lib/claude.ts`, which
 * makes the call (`messagesCreate`, 120 s timeout). Abandoned photos expire
 * through `cleanup.ts`.
 */

/** The model used unless `ANTHROPIC_MODEL` names another (decision 14). */
export const DEFAULT_MODEL = SONNET;
/**
 * The largest photo `claim` keeps (review M4). The Messages API limits each
 * image to 5 MB of base64, which is 3.75 MB of raw bytes; 3.5 MB leaves
 * margin, and four of them keep the request well inside an action's memory.
 * The browser shrinks photos far below this.
 */
export const PHOTO_MAX_BYTES = 3.5 * 1024 * 1024;

// ---------------------------------------------------------------- validators

const ancestryValidator = v.union(
  v.object({ kind: v.literal("single"), id: v.string() }),
  v.object({ kind: v.literal("mixed"), first: v.string(), second: v.string(), name: v.string() }),
  v.object({ kind: v.literal("shapeshifter"), form: v.string(), feature: v.string() }),
);

/** `importDraftSchema` (src/lib/import/draft.ts); the handler checks it with zod and the rules. */
export const importDraftValidator = v.object({
  name: v.string(),
  pronouns: v.string(),
  description: v.string(),
  level: v.number(),
  classId: v.string(),
  subclassId: v.string(),
  ancestry: ancestryValidator,
  communityId: v.string(),
  traits: traitsValidator,
  evasion: v.number(),
  hpMax: v.number(),
  hp: v.number(),
  stressMax: v.number(),
  stress: v.number(),
  hope: v.number(),
  armorMarked: v.number(),
  proficiency: v.number(),
  primaryWeaponId: v.string(),
  secondaryWeaponId: v.optional(v.string()),
  armorId: v.optional(v.string()),
  gold: goldValidator,
  experiences: v.array(v.object({ name: v.string(), value: v.number() })),
  domainCards: v.array(v.string()),
  inventory: v.array(v.string()),
  /** PI1: the ticked advancement boxes (`advancementTickSchema`; optional, absent = none). */
  advancementTicks: v.optional(v.array(v.object({ tier: v.number(), option: v.union(...ADVANCEMENT_OPTIONS.map((o) => v.literal(o))), slot: v.number(), targets: v.optional(v.array(v.string())) }))),
  /** PI1: the multiclass, with a "multiclass" tick. */
  multiclass: v.optional(v.object({ classId: v.string(), domainId: v.string(), subclassId: v.string(), spellcastTrait: v.optional(traitIdValidator) })),
});

const readResultValidator = v.object({
  draft: importDraftValidator,
  unreadable: v.array(v.string()),
  uncertain: v.array(v.string()),
  unmatched: v.array(v.object({ field: v.string(), text: v.string() })),
  blank: v.boolean(),
  photos: v.array(v.object({ kind: v.union(v.literal("sheet"), v.literal("domainCard"), v.literal("other")) })),
  photoCards: v.array(v.object({ id: v.string(), uncertain: v.boolean() })),
});

const claimResultValidator = v.union(
  v.object({ ok: v.literal(true) }),
  v.object({ ok: v.literal(false), code: v.union(v.literal("PHOTO_IMPORT_FILE"), v.literal("PHOTO_IMPORT_TOO_MANY")) }),
);

// ---------------------------------------------------------------- photos

/** The campaign's photo-import files (at most `MAX_PHOTOS` are ever claimed). */
function photoRows(ctx: QueryCtx, campaignId: Id<"campaigns">) {
  return ctx.db
    .query("files")
    .withIndex("by_ref", (q) => q.eq("kind", "photoImport").eq("refId", campaignId))
    .take(MAX_PHOTOS + 1);
}

async function deletePhotoRows(ctx: MutationCtx, campaignId: Id<"campaigns">, storageIds: Id<"_storage">[]) {
  for (const storageId of storageIds) await deleteOwnFile(ctx, "photoImport", campaignId, storageId);
}

/** Whether photo import is set up here (the key is never returned). GM only. */
export const available = gmQuery({
  args: {},
  returns: v.boolean(),
  handler: async () => apiKey() !== undefined,
});

/** An upload URL for one photo. GM only, rate-limited; refused while photo import isn't set up. */
export const uploadUrl = gmMutation({
  rateLimit: "uploadUrl",
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    if (apiKey() === undefined) throw appError("PHOTO_IMPORT_UNAVAILABLE");
    return ctx.storage.generateUploadUrl();
  },
});

/**
 * Records a just-uploaded photo for the campaign's import. Only an unclaimed
 * file is accepted (NOT_FOUND otherwise). A file that isn't a JPEG, PNG or
 * WebP of at most `PHOTO_MAX_BYTES`, or a fifth photo, is deleted and the reason returned,
 * not thrown, so the delete is kept (CF16).
 */
export const claim = gmMutation({
  args: { storageId: v.id("_storage") },
  returns: claimResultValidator,
  handler: async (ctx, { storageId }) => {
    const meta = await ctx.db.system.get("_storage", storageId);
    if (meta === null || (await isClaimed(ctx, storageId))) throw appError("NOT_FOUND");
    if (!isAllowedImage(meta, PHOTO_MAX_BYTES) || !PHOTO_TYPES.includes(meta.contentType ?? "")) {
      await ctx.storage.delete(storageId);
      return { ok: false as const, code: "PHOTO_IMPORT_FILE" as const };
    }
    if ((await photoRows(ctx, ctx.campaign._id)).length >= MAX_PHOTOS) {
      await ctx.storage.delete(storageId);
      return { ok: false as const, code: "PHOTO_IMPORT_TOO_MANY" as const };
    }
    await claimFile(ctx, { storageId, campaignId: ctx.campaign._id, uploadedBy: ctx.user._id, kind: "photoImport", refId: ctx.campaign._id });
    return { ok: true as const };
  },
});

/** Deletes the campaign's uploaded photos without reading them (the GM cancelled). GM only. */
export const discard = gmMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const rows = await photoRows(ctx, ctx.campaign._id);
    await deletePhotoRows(
      ctx,
      ctx.campaign._id,
      rows.map((r) => r.storageId),
    );
    return null;
  },
});

/** What a homebrew row leaves behind on its way to the action: its campaign, times and effects (matching needs none). */
const HIDDEN = ["campaignId", "createdAt", "updatedAt", "effects"] as const;
const importHomebrewValidator = v.object({
  cards: v.array(v.object(homebrewCardFields).omit(...HIDDEN)),
  items: v.array(v.union(homebrewWeaponValidator.omit(...HIDDEN), homebrewArmorValidator.omit(...HIDDEN))),
});

const LEFT_OUT: ReadonlySet<string> = new Set(["_id", "_creationTime", ...HIDDEN]);
function rowOf<T extends object>(doc: T): T {
  return Object.fromEntries(Object.entries(doc).filter(([k]) => !LEFT_OUT.has(k))) as T;
}

/** Plan homebrew HB20: the homebrew a sheet photo can name (live domain cards, weapons and armor), without effects. */
function importHomebrew({ cards, items }: HomebrewContent) {
  return {
    cards: cards.filter((c) => c.archivedAt === undefined).map(rowOf),
    items: items.flatMap((i) => (i.kind === "loot" || i.archivedAt !== undefined ? [] : [rowOf(i)])),
  };
}

/** For `read`: the GM check, the photos and the campaign's homebrew to match names with, in one query (CF8). */
export const readContext = internalQuery({
  args: { userId: v.id("users"), campaignId: v.id("campaigns") },
  returns: v.object({ hopeAndFear: v.boolean(), storageIds: v.array(v.id("_storage")), homebrew: importHomebrewValidator }),
  handler: async (ctx, { userId, campaignId }) => {
    const user = await ctx.db.get("users", userId);
    const access = user === null ? null : await campaignAccess(ctx, user, campaignId, "owner");
    if (access === null) throw appError("NOT_FOUND");
    if (access.permission !== "owner") throw appError("FORBIDDEN");
    // Q9 a (dcm-jh6d.64): an archived campaign can't take the imported character, so `read` stops before the API call.
    refuseArchived(access.campaign);
    const rows = await photoRows(ctx, campaignId);
    return {
      hopeAndFear: resolveOptions(access.campaign.frameId, access.campaign.options).hopeAndFear,
      storageIds: rows.slice(0, MAX_PHOTOS).map((r) => r.storageId),
      homebrew: importHomebrew(await homebrewRowsOf(ctx, access.campaign)),
    };
  },
});

/** For `read`: deletes the photos it was given, in one mutation (CF8). */
export const deletePhotos = internalMutation({
  args: { campaignId: v.id("campaigns"), storageIds: v.array(v.id("_storage")) },
  returns: v.null(),
  handler: async (ctx, { campaignId, storageIds }) => {
    await deletePhotoRows(ctx, campaignId, storageIds);
    return null;
  },
});

/**
 * Base64 of the bytes, encoded a slice at a time (a multiple of 3 bytes, so the
 * pieces join without padding) instead of through one binary string of the
 * whole photo.
 */
function base64(bytes: Uint8Array): string {
  const pieces: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x6000) pieces.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000))));
  return pieces.join("");
}

type Photo = { mediaType: string; data: string };

/**
 * The request body, joined once from its pieces: the base64 data (JSON-safe as
 * is) goes in directly, never through `JSON.stringify` of an object holding
 * every photo (review M4).
 */
function requestBody(images: Photo[], hopeAndFear: boolean): string {
  const head = JSON.stringify({
    model: defaultModel(),
    max_tokens: 8000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SHEET_READING_JSON_SCHEMA } },
  });
  const pieces = [head.slice(0, -1), ',"messages":[{"role":"user","content":['];
  for (const image of images) pieces.push(`{"type":"image","source":{"type":"base64","media_type":${JSON.stringify(image.mediaType)},"data":"`, image.data, '"}},');
  pieces.push(JSON.stringify({ type: "text", text: sheetPrompt(hopeAndFear) }), "]}]}");
  return pieces.join("");
}

/**
 * Why the API couldn't be reached, from a failed call (PS2), or null when a reply did arrive but holds nothing usable
 * (a refusal, a reply cut off at max_tokens, an incomplete or unparseable reply), which opens the blank review form.
 * HTTP 529 / 503 overloaded, 429 rate limited, 401 / 403 key refused, 402 or a 400 about the credit balance or billing
 * credits used up, any other HTTP status (a 400 from our own request included) "other".
 */
export function unreachableReason(failure: ClaudeFailure): UnreachableReason | null {
  const { reason } = failure;
  if (reason === "refusal" || reason === "too long" || reason === "no answer") return null;
  if (reason === "timeout") return "timeout";
  if (reason === "network") return "network";
  const status = /^HTTP (\d+)$/.exec(reason)?.[1];
  switch (status) {
    case "529":
    case "503":
      return "overloaded";
    case "429":
      return "rateLimited";
    case "401":
    case "403":
      return "key";
    case "402":
      return "credits";
    case "400":
      return failure.detail?.billing ? "credits" : "other";
    default:
      return "other";
  }
}

/** PHOTO_IMPORT_UNREACHABLE with its reason and the full "Importer can't be reached: <reason>." text. */
function unreachableError(reason: UnreachableReason): ConvexError<PhotoImportUnreachable> {
  return new ConvexError<PhotoImportUnreachable>({ code: "PHOTO_IMPORT_UNREACHABLE", message: unreachableMessage(reason), reason });
}

/**
 * One Messages API call with the photos; no retry (decision 14). Returns the reply's text, or null for a reply with
 * nothing usable in it. Throws PHOTO_IMPORT_UNAVAILABLE without a key and PHOTO_IMPORT_UNREACHABLE when the API
 * can't be reached.
 */
async function askClaude(body: string): Promise<string | null> {
  try {
    return (await messagesCreate(body, { label: "Photo import" })).text;
  } catch (error) {
    if (!(error instanceof ClaudeFailure)) throw error;
    if (error.reason === "unavailable") throw appError("PHOTO_IMPORT_UNAVAILABLE");
    const reason = unreachableReason(error);
    if (reason !== null) throw unreachableError(reason);
    console.error(`Photo import: no usable reply (${error.reason}); opening the blank form.`);
    return null;
  }
}

/**
 * Reads the uploaded photos into a draft for the GM to review: one Messages
 * API call per click, no automatic retry, names fuzzy-matched to SRD ids
 * and the campaign's homebrew (classes limited by the campaign's Hope & Fear switch). A reply is never
 * rejected (PS2): an off-schema one is salvaged field by field, an empty,
 * refused or cut-off one gives the blank form (`readResultFromReply`). The
 * photos and their `files` rows are deleted in every outcome but one: when the
 * API can't be reached (PHOTO_IMPORT_UNREACHABLE with a `reason`) they are kept,
 * so Try again calls `read` again on them; `discard` or the cleanup cron removes
 * them otherwise. GM only (FORBIDDEN for players); PHOTO_IMPORT_UNAVAILABLE
 * without `ANTHROPIC_API_KEY`; CLAUDE_DAILY_LIMIT past the app's shared daily cap (`lib/claudeDailyLimit.ts`).
 */
export const read = userAction({
  rateLimit: "photoImport",
  args: { campaignId: v.id("campaigns") },
  returns: readResultValidator,
  handler: async (ctx, { campaignId }): Promise<PhotoReadResult> => {
    const { hopeAndFear, storageIds, homebrew } = await ctx.runQuery(internal.photoImport.readContext, { userId: ctx.user._id, campaignId });
    let keepPhotos = false;
    try {
      if (apiKey() === undefined) throw appError("PHOTO_IMPORT_UNAVAILABLE");
      const images: Photo[] = [];
      for (const id of storageIds) {
        const blob = await ctx.storage.get(id);
        // `claim` refuses larger files; a blob over the cap is skipped, never sent.
        if (blob !== null && blob.size <= PHOTO_MAX_BYTES) images.push({ mediaType: blob.type || "image/jpeg", data: base64(new Uint8Array(await blob.arrayBuffer())) });
      }
      if (images.length === 0) throw appError("PHOTO_IMPORT_RULE", "Upload at least one photo first.");
      // The app's daily cap on Claude calls, shared with map generation (SW7).
      await enforceClaudeDailyLimit(ctx);
      const body = requestBody(images, hopeAndFear);
      images.length = 0; // drop the per-photo strings before the request is in flight
      const result = readResultFromReply(await askClaude(body), hopeAndFear, buildOverlay({ ...homebrew, features: [] }));
      if (result.blank) console.error("Photo import: nothing usable in the reply; opening the blank form.");
      return result;
    } catch (error) {
      keepPhotos = error instanceof ConvexError && (error.data as { code?: unknown } | null)?.code === "PHOTO_IMPORT_UNREACHABLE";
      throw error;
    } finally {
      if (!keepPhotos) await ctx.runMutation(internal.photoImport.deletePhotos, { campaignId, storageIds });
    }
  },
});

// ---------------------------------------------------------------- saving

/** The owner of an imported character: the GM, or a player in the campaign. */
async function ownerFor(ctx: QueryCtx, campaign: Doc<"campaigns">, gm: Id<"users">, ownerId?: Id<"users">): Promise<Id<"users">> {
  // Identity: the caller (the GM or a co-GM) or the creator, who has no member row; anyone else must be a member.
  if (!ownerId || ownerId === gm || ownerId === campaign.ownerId) return ownerId ?? gm;
  const member = await ctx.db
    .query("campaignMembers")
    .withIndex("by_campaign_user", (q) => q.eq("campaignId", campaign._id).eq("userId", ownerId))
    .unique();
  if (!member) throw appError("INVALID", "That player isn't in this campaign.");
  return ownerId;
}

/**
 * Saves the reviewed draft as a character at any level, with the sheet and
 * equipment checks of `sheetFromImport` (INVALID for a malformed draft,
 * PHOTO_IMPORT_RULE for a rules problem), owned by the GM or the chosen
 * player, and logs an `import` row. GM only, retry-safe.
 */
export const create = keyedGmMutation({
  args: { draft: importDraftValidator, ownerId: v.optional(v.id("users")) },
  returns: v.object({ characterId: v.id("characters") }),
  handler: async (ctx, { draft, ownerId }) => {
    const hopeAndFear = resolveOptions(ctx.campaign.frameId, ctx.campaign.options).hopeAndFear;
    // House rule (dcm-jh6d.72): off Book, a multiclass without an original Spellcast trait may have picked any trait.
    // Plan homebrew HB20: the campaign's cards, weapons and armor.
    const overlay = await contentOf(ctx, ctx.campaign);
    const sheet = characterSheetSchema.parse(sheetFromImport(draft, hopeAndFear, () => crypto.randomUUID(), ruleMode(ctx.campaign, "multiclassSpellcast"), overlay));
    const scope = isEmptyOverlay(overlay) ? undefined : featureScope(ctx.campaign, overlay);
    sheet.armorMarked = Math.min(sheet.armorMarked, derivedDefense(sheet, [], scope).armorScore);
    const owner = await ownerFor(ctx, ctx.campaign, ctx.user._id, ownerId);
    return ctx.once("photo_import_create", { draft, owner }, async () => {
      const now = Date.now();
      const characterId = await ctx.db.insert("characters", {
        campaignId: ctx.campaign._id,
        ownerId: owner,
        createdBy: ctx.user._id,
        status: "active",
        sheet: storedSheet(sheet),
        createdAt: now,
        updatedAt: now,
      });
      await logAction(ctx, {
        campaignId: ctx.campaign._id,
        characterId,
        actorId: ctx.user._id,
        kind: "import",
        visibility: "public",
        summary: `Imported ${sheet.name} (level ${sheet.level}) from photos`,
        undoable: false,
      });
      return { characterId };
    });
  },
});
