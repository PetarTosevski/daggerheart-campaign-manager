"use client";

import { useAction, useMutation, useQuery } from "convex/react";
import { ImagePlus } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";

import { BrandButton, brandButton } from "@/components/brand/buttons";
import { useHomebrewOverlay } from "@/components/homebrew/provider";
import { UploadNotice } from "@/components/uploads/upload-notice";
import { errorMessage } from "@/lib/convex-errors";
import { photoImportMessages, unreachableReasonOf } from "@/lib/errors/photoImport";
import { MAX_PHOTOS, type ImportDraft, type PhotoReadResult } from "@/lib/import/draft";
import { useIntent } from "@/lib/use-intent";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

import { TakePhoto } from "./camera-capture";
import { ReviewForm, type Owner } from "./review";

/** Photos are shrunk to this many pixels on the long side: plenty to read handwriting, far under the server's 3.5 MB limit. */
const MAX_SIDE = 2000;

async function shrinkToJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't resize images.");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't encode the image."))), "image/jpeg", 0.88),
  );
}

type Step = { kind: "pick" } | { kind: "reading"; note: string } | { kind: "review"; result: PhotoReadResult } | { kind: "saved"; characterId: Id<"characters">; name: string };

/** Pick up to four photos, read them with Claude, review the draft, save. */
export function ImportFlow({ campaignId, hopeAndFear, onClose }: { campaignId: Id<"campaigns">; hopeAndFear: boolean; onClose: () => void }) {
  const uploadUrl = useMutation(api.photoImport.uploadUrl);
  const claim = useMutation(api.photoImport.claim);
  const discard = useMutation(api.photoImport.discard);
  const read = useAction(api.photoImport.read);
  const create = useIntent(api.photoImport.create);
  const roster = useQuery(api.members.roster, { campaignId });
  // House rule (dcm-jh6d.72): the review checks a multiclass Spellcast pick as the server will.
  const multiclassSpellcast = useQuery(api.ruleSettings.get, { campaignId })?.modes.multiclassSpellcast ?? "book";
  // Plan homebrew HB20: the review offers the campaign's cards, weapons and armor.
  const overlay = useHomebrewOverlay();
  const input = useRef<HTMLInputElement>(null);
  /** The photos to read, chosen or taken with the camera, in order; `key` keeps a row's identity across removals. */
  const [files, setFiles] = useState<{ key: number; file: File }[]>([]);
  const nextKey = useRef(0);
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [error, setError] = useState<string | null>(null);
  /** PS2: the server kept the uploaded photos because Claude couldn't be reached; Try again reads them again. */
  const [kept, setKept] = useState(false);
  const reading = useRef(false);

  const owners: Owner[] = roster
    ? [{ userId: roster.gm.userId, name: `${roster.gm.name} (GM)` }, ...roster.players.map((p) => ({ userId: p.userId, name: p.name }))]
    : [];

  /** A new photo list. Photos the server kept for Try again no longer match it, so they are deleted. */
  function changePhotos(next: { key: number; file: File }[]) {
    if (kept) {
      setKept(false);
      void discard({ campaignId }).catch(() => undefined);
    }
    setFiles(next);
  }

  /** Chosen or captured photos join the list, up to MAX_PHOTOS (PI2: the camera's shots count like chosen photos). */
  function addPhotos(picked: File[]) {
    if (picked.length === 0) return;
    const room = MAX_PHOTOS - files.length;
    setError(picked.length > room ? `At most ${MAX_PHOTOS} photos: ${picked.length - Math.max(room, 0)} left out. Remove one to add another.` : null);
    changePhotos([...files, ...picked.slice(0, Math.max(room, 0)).map((file) => ({ key: nextKey.current++, file }))]);
  }

  /** Uploads the picked photos (unless `again`: the server still has them) and reads them. */
  async function readPhotos(again = false) {
    // One read per click (review L7): a second click before React re-renders the disabled button is ignored.
    if (reading.current) return;
    reading.current = true;
    setError(null);
    setStep({ kind: "reading", note: again ? "Trying again…" : "Preparing the photos…" });
    try {
      if (!again) {
        // Leftovers from an earlier, interrupted import would count against the four.
        await discard({ campaignId });
        setKept(false);
        for (const [i, { file }] of files.entries()) {
          setStep({ kind: "reading", note: `Uploading photo ${i + 1} of ${files.length}…` });
          const blob = await shrinkToJpeg(file);
          const url = await uploadUrl({ campaignId });
          const response = await fetch(url, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
          if (!response.ok) throw new Error("An upload failed. Try again.");
          const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
          const claimed = await claim({ campaignId, storageId });
          if (!claimed.ok) throw new Error(photoImportMessages[claimed.code]);
        }
      }
      setStep({ kind: "reading", note: "Claude is reading the sheet… this can take a minute." });
      const result = await read({ campaignId });
      setKept(false);
      setStep({ kind: "review", result });
    } catch (e) {
      // "Importer can't be reached: <reason>." comes as the error's message; the photos stay for Try again.
      const unreachable = unreachableReasonOf(e) !== null;
      setError(e instanceof Error && !("data" in e) ? e.message : errorMessage(e));
      setStep({ kind: "pick" });
      setKept(unreachable);
      if (!unreachable) await discard({ campaignId }).catch(() => undefined);
    } finally {
      reading.current = false;
    }
  }

  /** Cancel: photos the server kept for Try again are deleted now (the cleanup cron catches any that slip through). */
  function cancel() {
    if (kept) void discard({ campaignId }).catch(() => undefined);
    onClose();
  }

  async function save(draft: ImportDraft, ownerId: Id<"users">) {
    const result = await create.fire({ campaignId, draft, ownerId });
    if (result) setStep({ kind: "saved", characterId: result.characterId, name: draft.name });
  }

  if (step.kind === "saved") {
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="m-0 text-[16px]">
          {step.name} joined the party.
        </p>
        <div className="flex gap-3">
          <Link href={`/campaigns/${campaignId}/party/${step.characterId}`} className="text-brand underline">
            Open {step.name}&apos;s sheet
          </Link>
          <BrandButton variant="cancel" onClick={onClose}>
            Close
          </BrandButton>
        </div>
      </div>
    );
  }

  if (step.kind === "review") {
    return (
      <ReviewForm
        initial={step.result.draft}
        unreadable={step.result.unreadable}
        uncertain={step.result.uncertain}
        unmatched={step.result.unmatched}
        photoCards={step.result.photoCards}
        blank={step.result.blank}
        hopeAndFear={hopeAndFear}
        multiclassSpellcast={multiclassSpellcast}
        overlay={overlay}
        owners={owners}
        defaultOwner={roster?.gm.userId}
        saving={create.pending}
        error={create.error}
        onSave={(draft, ownerId) => void save(draft, ownerId)}
      />
    );
  }

  const busy = step.kind === "reading";
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-[15px] text-[#c9d2cf]">
        Take up to {MAX_PHOTOS} clear photos of a filled-in character sheet, and of its domain cards if you like. Claude reads them into a draft you check and edit before anything is saved; the photos are deleted
        right after reading.
      </p>
      {/* The native picker renders its button and "No file chosen" in one plain font, so it is hidden (still focusable,
          still labelled) behind a glass button; the choice reads on the far right. */}
      <div className="flex flex-wrap items-center gap-3">
        <label
          className={brandButton({
            variant: "neutral",
            className: cn("cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2", busy && "pointer-events-none opacity-50"),
          })}
          aria-disabled={busy || undefined}
        >
          <input
            ref={input}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            aria-label="Sheet photos"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              addPhotos(Array.from(e.target.files ?? []));
              // Choosing the same file again (after removing it) must fire again.
              e.target.value = "";
            }}
          />
          <ImagePlus aria-hidden="true" className="size-[18px]" />
          {files.length > 0 ? "Choose more photos" : "Choose photos"}
        </label>
        <TakePhoto remaining={MAX_PHOTOS - files.length} disabled={busy} onPhotos={addPhotos} />
        <span aria-live="polite" className="ml-auto text-right text-[14px] text-[#9aa5a1]">
          {files.length === 0 ? "No photos chosen" : files.length === 1 ? "1 photo chosen" : `${files.length} photos chosen`}
        </span>
      </div>
      {files.length > 0 ? (
        <ul aria-label="Photos to read" className="m-0 flex list-none flex-col gap-1 p-0 text-[14px] text-[#c9d2cf]">
          {files.map((f, i) => (
            <li key={f.key} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{f.file.name}</span>
              <BrandButton variant="danger" size="sm" disabled={busy} aria-label={`Remove photo ${i + 1}: ${f.file.name}`} onClick={() => changePhotos(files.filter((x) => x.key !== f.key))}>
                Remove
              </BrandButton>
            </li>
          ))}
        </ul>
      ) : null}
      {busy ? (
        <p role="status" className="m-0 text-[15px]">
          {step.note}
        </p>
      ) : null}
      <p role="alert" className="m-0 text-[14px] text-danger empty:hidden">
        {error}
      </p>
      <UploadNotice kind="photoImport" scope={campaignId} />
      <div className="flex gap-3">
        {kept ? (
          <BrandButton variant="confirm" size="lg" disabled={busy} onClick={() => void readPhotos(true)}>
            Try again
          </BrandButton>
        ) : (
          <BrandButton variant="confirm" size="lg" disabled={busy || files.length === 0} onClick={() => void readPhotos()}>
            Read photos
          </BrandButton>
        )}
        <BrandButton variant="cancel" size="lg" disabled={busy} onClick={cancel}>
          Cancel
        </BrandButton>
      </div>
    </div>
  );
}
