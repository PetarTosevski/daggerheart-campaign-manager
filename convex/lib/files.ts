import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";

import { AUDIO_SNIFF_BYTES, sniffAudioType } from "../../src/lib/domain/audio/index";
import { PHOTO_TYPES } from "../../src/lib/import/photo-types";
import type { Doc, Id } from "../_generated/dataModel";
import { internalAction, internalMutation, type ActionCtx, type MutationCtx } from "../_generated/server";
import { fileKindValidator } from "../tables/files";
import { readSheet, saveSheet } from "./characterSheet";
import { saveSummary, storedEntry } from "./codex";
import { saveScalars, writableMap } from "./maps";
import { deleteBlob, deleteOwnFile, type FileKind } from "./fileClaims";
import { detachAudioFile } from "./audio";
import { ownFileUrl } from "./ownFiles";

// The upload helpers live in ./fileClaims (dcm-uh6r); callers may keep importing them from here.
export { claimFile, deleteFilesOf, deleteOwnFile, isAllowedImage, isClaimed, type FileKind } from "./fileClaims";
export { ownFileUrl };

/** How many leading bytes `sniffImageType` reads. */
export const SNIFF_BYTES = 12;

const startsWith = (head: Uint8Array, bytes: readonly number[], at = 0) => bytes.every((b, i) => head[at + i] === b);
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

/** The image type a file's first bytes (magic number) show: png, jpeg, webp or gif, else null (an SVG, HTML, text...). */
export function sniffImageType(head: Uint8Array): string | null {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(head, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(head, ascii("GIF87a")) || startsWith(head, ascii("GIF89a"))) return "image/gif";
  if (startsWith(head, ascii("RIFF")) && startsWith(head, ascii("WEBP"), 8)) return "image/webp";
  return null;
}

/** The longest prefix any upload kind's check needs: all the byte check reads of a file. */
const HEAD_BYTES = Math.max(SNIFF_BYTES, AUDIO_SNIFF_BYTES);

/** The first `HEAD_BYTES` bytes of a stream (fewer when it is shorter), read chunk by chunk; the rest is cancelled. */
async function headOf(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const head = new Uint8Array(HEAD_BYTES);
  const reader = stream.getReader();
  let length = 0;
  while (length < HEAD_BYTES) {
    const { value, done } = await reader.read();
    if (done) break;
    const part = value.subarray(0, HEAD_BYTES - length);
    head.set(part, length);
    length += part.length;
  }
  // Not awaited, and a failure does not matter: the bytes are here.
  reader.cancel().catch(() => undefined);
  return head.subarray(0, length);
}

/**
 * A stored file's first bytes, or null when the file is gone. `ctx.storage.get` gives a Blob over a stream: only its first
 * chunk is read here, but the backend sends the action the rest too. That is fine for an image (at most 8 MB).
 */
async function storedHead(ctx: ActionCtx, storageId: Id<"_storage">): Promise<Uint8Array | null> {
  const blob = await ctx.storage.get(storageId);
  return blob === null ? null : headOf(blob.stream());
}

/**
 * `storedHead` for a file that may be larger than this runtime's 64 MiB (audio, 100 MB; plan answers-0101 AL2): asks the
 * file's own URL for just those bytes. The Convex backend answers 206 with only them; an answer with the whole file is
 * cut off after its first chunk. When the URL gives no answer the file is read as an image is: nothing runs this check
 * again, so a file it gave up on would stay unchecked.
 */
async function rangedHead(ctx: ActionCtx, storageId: Id<"_storage">): Promise<Uint8Array | null> {
  const url = await ctx.storage.getUrl(storageId);
  if (url === null) return null;
  const abort = new AbortController();
  try {
    const response = await fetch(url, { headers: { Range: `bytes=0-${HEAD_BYTES - 1}` }, signal: abort.signal });
    if (response.ok && response.body !== null) return await headOf(response.body);
    console.warn(`Byte check of ${storageId}: its URL answered ${response.status}; reading it from storage.`);
  } catch (error) {
    console.warn(`Byte check of ${storageId}: its URL could not be read; reading it from storage.`, error);
  } finally {
    abort.abort(); // stops a body that is still being sent
  }
  return storedHead(ctx, storageId);
}

// Typed references by name, so this file needs no regenerated `_generated/api` (the module is `lib/files`).
const rejectRef = makeFunctionReference<"mutation", { fileId: Id<"files">; storageId: Id<"_storage">; found: string | null }, null>(
  "lib/files:rejectUpload",
);
const retypeRef = makeFunctionReference<
  "mutation",
  { fileId: Id<"files">; storageId: Id<"_storage">; contentType: string; restored?: Id<"_storage"> },
  null
>("lib/files:retypeUpload");

/**
 * The byte check of every upload (CF16, bead dcm-bxp.93), scheduled by `claimFile`. Mutations cannot read a file's
 * bytes, so after the attaching mutation has checked size and recorded type, this action reads the first bytes, and only
 * those (`storedHead`, `rangedHead`):
 * - not a PNG, JPEG, WebP or GIF (an SVG or HTML body sent as image/png): `rejectUpload` takes the file off whatever it
 *   was attached to, deletes it and leaves the uploader a notice;
 * - a real image of another type than the recorded one (a PNG sent as image/jpeg, dcm-vqs0): kept; `retypeUpload`
 *   records the type the bytes show on the `files` row. A photo-import photo, whose blob type `photoImport.read` sends
 *   to the Messages API, is stored again under the right type (only its `files` row refers to it); one whose bytes are
 *   a GIF is rejected, as `photoImport.claim` refuses a GIF.
 * A file already gone is left alone. `contentType` is absent only for a server-made copy (`combatMaps.copyImage`); its
 * bytes must still be an allowed type. `kind` is the file's kind (absent in checks scheduled before dcm-vqs0).
 */
export const checkUploadBytes = internalAction({
  args: { fileId: v.id("files"), storageId: v.id("_storage"), contentType: v.optional(v.string()), kind: v.optional(fileKindValidator) },
  returns: v.null(),
  handler: async (ctx, { fileId, storageId, contentType, kind }) => {
    const head = await (kind === "audio" ? rangedHead : storedHead)(ctx, storageId);
    if (head === null) return null;
    if (kind === "audio") {
      // A track (plan audio-player AU1): its bytes must be an audio container; which one the upload said does not matter.
      if (sniffAudioType(head) === null) await ctx.runMutation(rejectRef, { fileId, storageId, found: null });
      return null;
    }
    const found = sniffImageType(head);
    if (found !== null && (contentType === undefined || found === contentType)) return null;
    const photo = kind === "photoImport";
    if (found === null || (photo && !PHOTO_TYPES.includes(found))) {
      await ctx.runMutation(rejectRef, { fileId, storageId, found });
      return null;
    }
    let restored: Id<"_storage"> | undefined;
    if (photo) {
      // The one whole read, to copy the photo: `photoImport.claim` lets at most 3.5 MB through.
      const blob = await ctx.storage.get(storageId);
      if (blob === null) return null;
      restored = await ctx.storage.store(new Blob([await blob.arrayBuffer()], { type: found }));
    }
    await ctx.runMutation(retypeRef, { fileId, storageId, contentType: found, ...(restored === undefined ? {} : { restored }) });
    return null;
  },
});

/**
 * Takes a file that failed the byte check off its owner, then deletes its record and blob. The image just disappears:
 * the campaign map goes back to none (or the frame's art), a codex image leaves its entry, the portrait goes back to
 * none, a combat map keeps its squares and tokens without an image, an uploaded sprite is removed (objects that used it
 * fall back to their Classic kind), a photo-import photo is dropped. The uploader gets a notice (`uploadNotices`,
 * dcm-vqs0) that their upload screen shows. Returns normally, so the deletes stand (CF16).
 */
export const rejectUpload = internalMutation({
  args: { fileId: v.id("files"), storageId: v.id("_storage"), found: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { fileId, storageId, found }) => {
    const file = await ctx.db.get("files", fileId);
    if (file === null || file.storageId !== storageId) return null;
    console.warn(`Upload ${storageId} (${file.kind}) failed the byte check (bytes: ${found ?? "no allowed image type"}); removed.`);
    const scope = await noticeScope(ctx, file);
    await detachFile(ctx, file);
    await deleteOwnFile(ctx, file.kind, file.refId, file.storageId);
    await addUploadNotice(ctx, { userId: file.uploadedBy, kind: file.kind, scope });
    return null;
  },
});

/**
 * Keeps a real image whose bytes are another type than the upload recorded (dcm-vqs0): records the type on its `files`
 * row and, for a photo-import photo stored again under that type (`restored`), moves the row onto the new blob and
 * deletes the old one. A file already replaced or removed is left alone (and `restored` deleted).
 */
export const retypeUpload = internalMutation({
  args: { fileId: v.id("files"), storageId: v.id("_storage"), contentType: v.string(), restored: v.optional(v.id("_storage")) },
  returns: v.null(),
  handler: async (ctx, { fileId, storageId, contentType, restored }) => {
    const file = await ctx.db.get("files", fileId);
    if (file === null || file.storageId !== storageId) {
      if (restored !== undefined) await deleteBlob(ctx, restored);
      return null;
    }
    await ctx.db.patch("files", fileId, { contentType, ...(restored === undefined ? {} : { storageId: restored }) });
    if (restored !== undefined) await deleteBlob(ctx, storageId);
    return null;
  },
});

/** At most this many upload notices per user; the oldest goes when another is written. */
export const MAX_UPLOAD_NOTICES = 10;

/** The id the upload screen knows (`uploadNotices.scope`). Read before the file is detached: a rejected sprite's row goes. */
async function noticeScope(ctx: MutationCtx, file: Doc<"files">): Promise<string> {
  switch (file.kind) {
    case "portrait":
    case "codexImage":
    case "combatMap":
      return file.refId;
    case "sprite": {
      const id = ctx.db.normalizeId("spritePackSprites", file.refId);
      const sprite = id === null ? null : await ctx.db.get("spritePackSprites", id);
      return sprite?.packId ?? file.campaignId;
    }
    case "map":
    case "photoImport":
    case "audio":
      return file.campaignId;
  }
}

/** Writes an upload notice and drops the user's oldest beyond `MAX_UPLOAD_NOTICES`. */
async function addUploadNotice(ctx: MutationCtx, notice: { userId: Id<"users">; kind: FileKind; scope: string }): Promise<void> {
  await ctx.db.insert("uploadNotices", { ...notice, createdAt: Date.now() });
  const newest = await ctx.db
    .query("uploadNotices")
    .withIndex("by_user", (q) => q.eq("userId", notice.userId))
    .order("desc")
    .take(MAX_UPLOAD_NOTICES + 1);
  for (const row of newest.slice(MAX_UPLOAD_NOTICES)) await ctx.db.delete("uploadNotices", row._id);
}

/** Removes a file's reference from the record it was attached to (the caller deletes the `files` row and blob). */
async function detachFile(ctx: MutationCtx, file: Doc<"files">): Promise<void> {
  switch (file.kind) {
    case "map": {
      const campaign = await ctx.db.get("campaigns", file.campaignId);
      if (campaign === null) return;
      const map = await writableMap(ctx, campaign);
      if (map.scalars.customMap?.storageId !== file.storageId) return;
      const next = { ...map.scalars };
      delete next.customMap;
      await saveScalars(ctx, campaign._id, map, next);
      return;
    }
    case "codexImage": {
      const id = ctx.db.normalizeId("codexEntries", file.refId);
      const entry = id === null ? null : await ctx.db.get("codexEntries", id);
      if (entry === null) return;
      const { summary } = storedEntry(entry.data);
      if (!summary.images.some((g) => g.storageId === file.storageId)) return;
      // As `codex.removeImage`.
      await saveSummary(ctx, entry, {
        ...summary,
        images: summary.images.filter((g) => g.storageId !== file.storageId),
        cover: summary.cover === file.storageId ? null : summary.cover,
      });
      return;
    }
    case "portrait": {
      const id = ctx.db.normalizeId("characters", file.refId);
      const character = id === null ? null : await ctx.db.get("characters", id);
      if (character === null) return;
      const sheet = readSheet(character.sheet);
      if (sheet.portrait?.kind !== "upload" || sheet.portrait.storageId !== file.storageId) return;
      const next = { ...sheet };
      delete next.portrait;
      await saveSheet(ctx, character._id, next);
      return;
    }
    case "combatMap": {
      const id = ctx.db.normalizeId("combatMaps", file.refId);
      const map = id === null ? null : await ctx.db.get("combatMaps", id);
      // As a duplicate whose image copy failed: the map keeps its size and tokens and shows no image.
      if (map?.image?.fileId === file._id) await ctx.db.patch("combatMaps", map._id, { image: undefined, updatedAt: Date.now() });
      return;
    }
    case "audio":
      await detachAudioFile(ctx, file);
      return;
    case "sprite": {
      const id = ctx.db.normalizeId("spritePackSprites", file.refId);
      const sprite = id === null ? null : await ctx.db.get("spritePackSprites", id);
      if (sprite === null || sprite.fileId !== file._id) return;
      // As `spritePacks.removeSprite`.
      await ctx.db.delete("spritePackSprites", sprite._id);
      await ctx.db.patch("spritePacks", sprite.packId, { updatedAt: Date.now() });
      return;
    }
    case "photoImport":
      return; // only its `files` row refers to a photo
  }
}

/** Deletes a file whose record is already gone. A failure is logged, not thrown: the blob is then unreferenced. */
