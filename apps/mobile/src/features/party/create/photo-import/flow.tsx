import { useAction, useMutation, useQuery } from "convex/react";
import * as ImagePicker from "expo-image-picker";
import { useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";

import { errorMessage } from "../../../../../../../src/lib/convex-errors";
import { photoImportMessages, unreachableReasonOf } from "../../../../../../../src/lib/errors/photoImport";
import { MAX_PHOTOS, type ImportDraft, type PhotoReadResult } from "../../../../../../../src/lib/import/draft";
import { buildOverlay, NO_HOMEBREW } from "../../../../../../../src/lib/homebrew/overlay";
import { api } from "../../../../convex";
import type { Id } from "../../../../convex";
import { Button } from "../../../../ui/button";
import { useIntent } from "../../../trackers/intent";
import { wizardStyles as s } from "../styles";
import { ReviewForm, type Owner } from "./review";

type Step =
  | { kind: "pick" }
  | { kind: "reading"; note: string }
  | { kind: "review"; result: PhotoReadResult }
  | { kind: "saved"; characterId: Id<"characters">; name: string };

/** Pick photos, upload, read with Claude, review, then save through `photoImport.create`. */
export function PhotoImportFlow({
  campaignId,
  hopeAndFear,
  onClose,
}: {
  campaignId: Id<"campaigns">;
  hopeAndFear: boolean;
  onClose: () => void;
}) {
  const uploadUrl = useMutation(api.photoImport.uploadUrl);
  const claim = useMutation(api.photoImport.claim);
  const discard = useMutation(api.photoImport.discard);
  const read = useAction(api.photoImport.read);
  const create = useIntent(api.photoImport.create);
  const roster = useQuery(api.members.roster, { campaignId });
  // House rule (dcm-jh6d.72): the review checks a multiclass Spellcast pick as the server will.
  const multiclassSpellcast = useQuery(api.ruleSettings.get, { campaignId })?.modes.multiclassSpellcast ?? "book";
  // Plan homebrew HB20: the review offers the campaign's cards, weapons and armor; asked for only when there are any.
  const hasHomebrew = useQuery(api.campaigns.get, { campaignId })?.hasHomebrew === true;
  const homebrew = useQuery(api.homebrew.content, hasHomebrew ? { campaignId } : "skip");
  const overlay = useMemo(() => (homebrew === undefined ? NO_HOMEBREW : buildOverlay(homebrew)), [homebrew]);
  const [uris, setUris] = useState<string[]>([]);
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [error, setError] = useState<string | null>(null);
  /** PS2: the server kept the uploaded photos because Claude couldn't be reached; Try again reads them again. */
  const [kept, setKept] = useState(false);
  const reading = useRef(false);

  const owners: Owner[] = roster
    ? [{ userId: roster.gm.userId, name: `${roster.gm.name} (GM)` }, ...roster.players.map((p) => ({ userId: p.userId, name: p.name }))]
    : [];

  /** Chosen and taken photos join one list, up to MAX_PHOTOS (PI2); extras are left out with a message. */
  function addPhotos(picked: string[]) {
    if (picked.length === 0) return;
    const room = MAX_PHOTOS - uris.length;
    setError(picked.length > room ? `At most ${MAX_PHOTOS} photos: ${picked.length - Math.max(room, 0)} left out. Remove one to add another.` : null);
    changePhotos((list) => [...list, ...picked].slice(0, MAX_PHOTOS));
  }

  /** A new photo list. Photos the server kept for Try again no longer match it, so they are deleted (as the website). */
  function changePhotos(next: (list: string[]) => string[]) {
    if (kept) {
      setKept(false);
      void discard({ campaignId }).catch(() => undefined);
    }
    setUris(next);
  }

  async function pickPhotos() {
    setError(null);
    const result = await ImagePicker.launchImageLibraryAsync({
      allowsMultipleSelection: true,
      mediaTypes: ["images"],
      quality: 0.88,
      selectionLimit: Math.max(1, MAX_PHOTOS - uris.length),
    });
    if (result.canceled) return;
    addPhotos(result.assets.map((a) => a.uri));
  }

  /** Take photo (PI2 on the phone): the device camera through expo-image-picker; each shot joins the list. */
  async function takePhoto() {
    setError(null);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setError("The app isn't allowed to use the camera. Allow it in the phone's settings, or use Choose photos.");
        return;
      }
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.88 });
      if (result.canceled) return;
      addPhotos(result.assets.map((a) => a.uri));
    } catch {
      setError("The camera couldn't be opened. Use Choose photos instead.");
    }
  }

  /** Uploads the photos (unless `again`: the server kept them when the importer couldn't be reached) and reads them. */
  async function readPhotos(again = false) {
    if (reading.current || (!again && uris.length === 0)) return;
    reading.current = true;
    setError(null);
    setStep({ kind: "reading", note: again ? "Trying again…" : "Preparing the photos…" });
    try {
      if (!again) {
        await discard({ campaignId });
        setKept(false);
        for (const [i, uri] of uris.entries()) {
          setStep({ kind: "reading", note: `Uploading photo ${i + 1} of ${uris.length}…` });
          const blob = await (await fetch(uri)).blob();
          const url = await uploadUrl({ campaignId });
          const response = await fetch(url, { method: "POST", headers: { "Content-Type": blob.type || "image/jpeg" }, body: blob });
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
      // PS2: "Importer can't be reached: <reason>." comes as the error's message; the photos stay for Try again.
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
      <View style={{ gap: 12 }}>
        <Text style={s.lead}>{step.name} joined the party.</Text>
        <Button onPress={onClose} variant="primary">
          Close
        </Button>
      </View>
    );
  }

  if (step.kind === "review") {
    // The draft may hold homebrew ids, which the review can only show once their entries are here.
    if (hasHomebrew && homebrew === undefined) {
      return (
        <Text accessibilityRole="progressbar" style={s.hint}>
          Loading the campaign’s homebrew…
        </Text>
      );
    }
    return (
      <ReviewForm
        defaultOwner={roster?.gm.userId}
        error={create.error}
        hopeAndFear={hopeAndFear}
        blank={step.result.blank}
        initial={step.result.draft}
        multiclassSpellcast={multiclassSpellcast}
        overlay={overlay}
        onSave={(draft, ownerId) => void save(draft, ownerId)}
        owners={owners}
        photoCards={step.result.photoCards}
        saving={create.pending}
        uncertain={step.result.uncertain}
        unmatched={step.result.unmatched}
        unreadable={step.result.unreadable}
      />
    );
  }

  const busy = step.kind === "reading";
  return (
    <View style={{ gap: 12 }}>
      <Text style={s.lead}>
        Take up to {MAX_PHOTOS} clear photos of a filled-in character sheet, and of its domain cards if you like. Claude reads them into a draft you
        check before anything is saved.
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <Button disabled={busy || uris.length >= MAX_PHOTOS} onPress={() => void takePhoto()} variant="outline">
          Take photo
        </Button>
        <Button disabled={busy || uris.length >= MAX_PHOTOS} onPress={() => void pickPhotos()} variant="outline">
          Choose photos
        </Button>
      </View>
      {uris.length > 0 ? (
        <View style={{ gap: 6 }}>
          <Text style={s.hint}>
            {uris.length} of {MAX_PHOTOS} photos
          </Text>
          {uris.map((uri, i) => (
            <View key={`${i}:${uri}`} style={{ alignItems: "center", flexDirection: "row", gap: 8 }}>
              <Text style={[s.hint, { flex: 1 }]}>Photo {i + 1}</Text>
              <Button
                accessibilityLabel={`Remove photo ${i + 1}`}
                disabled={busy}
                onPress={() => changePhotos((list) => list.filter((_, j) => j !== i))}
                variant="danger"
              >
                Remove
              </Button>
            </View>
          ))}
        </View>
      ) : null}
      {busy ? (
        <Text accessibilityRole="progressbar" style={s.hint}>
          {step.note}
        </Text>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", gap: 12 }}>
        {kept ? (
          <Button disabled={busy} onPress={() => void readPhotos(true)} variant="primary">
            Try again
          </Button>
        ) : (
          <Button disabled={busy || uris.length === 0} onPress={() => void readPhotos()} variant="primary">
            Read photos
          </Button>
        )}
        <Button disabled={busy} onPress={cancel} variant="outline">
          Cancel
        </Button>
      </View>
    </View>
  );
}
