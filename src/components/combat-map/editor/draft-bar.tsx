"use client";

import type { OptimisticLocalStore } from "convex/browser";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { hudToasts, type ToastInput } from "../hud/toasts/store";
import { useEditor, type EditHistory } from "./editor-state";
import { draftEnded, draftEpoch } from "./history";

/** What the draft bar remembers of the last snapshot it saw: the draft row (null: none) and the map's `updatedAt`. */
export type DraftSnapshot = { draftRow: string | null; publishedAt: number | undefined };

/**
 * How a draft that went away ended, when it ended elsewhere (F2, dcm-5rhs.30): "published" when the published map's
 * `updatedAt` moved in the same snapshot (Publish bumps it, Discard does not), else "discarded". Null when nothing is
 * announced: no draft before, the same draft still there (Generate rewrote it), this tab ended it (`endingHere`), or
 * the map list had not loaded (it cannot tell which).
 */
export function endedElsewhere(before: DraftSnapshot, now: DraftSnapshot, endingHere: string | null): "published" | "discarded" | null {
  if (before.draftRow === null || before.draftRow === now.draftRow || before.draftRow === endingHere) return null;
  if (before.publishedAt === undefined || now.publishedAt === undefined) return null;
  return now.publishedAt !== before.publishedAt ? "published" : "discarded";
}

/** The toasts (the HUD's toast store, neutral tone: nothing went wrong). */
export const DRAFT_ENDED_TOAST: Record<"published" | "discarded", ToastInput> = {
  published: {
    title: "Draft was published elsewhere",
    message: "Another tab or co-GM published it. Undo starts over from the published map.",
    tone: "neutral",
    key: "map-draft-ended",
  },
  discarded: {
    title: "Draft was discarded elsewhere",
    message: "Another tab or co-GM threw it away. Undo starts over from the published map.",
    tone: "neutral",
    key: "map-draft-ended",
  },
};

/**
 * The draft bar (plan map-editor ME6, on ME5's drafts): while the map has a draft, "Draft: players still see the
 * published map" with Publish and Discard. Publish copies the draft over the map players see; Discard throws it away
 * after a confirm. Both end the undo history: the draft's copies, which the history names, end with it. So does a
 * Publish or Discard in another tab (MF1): the bar watches the draft's id and ends the history when it goes, and
 * (F2) says so with a toast: "Draft was published elsewhere" / "Draft was discarded elsewhere".
 */
export function DraftBar({ campaignId, mapId, history }: { campaignId: Id<"campaigns">; mapId: Id<"combatMaps">; history: EditHistory }) {
  const { select, setError } = useEditor();
  const status = useQuery(api.combatMapDraft.status, { campaignId, mapId });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  // The bar goes at once; the draft layout follows when the server answers.
  const clearStatus = (store: OptimisticLocalStore, args: { campaignId: Id<"campaigns">; mapId: string }) => {
    const key = { campaignId: args.campaignId, mapId: args.mapId };
    if (store.getQuery(api.combatMapDraft.status, key) !== undefined) store.setQuery(api.combatMapDraft.status, key, null);
  };
  const publish = useMutation(api.combatMapDraft.publish).withOptimisticUpdate(clearStatus);
  const discard = useMutation(api.combatMapDraft.discard).withOptimisticUpdate(clearStatus);

  // The published map's `updatedAt` (F2): Publish bumps it in the same transaction that deletes the draft, Discard
  // leaves it. The same subscription as the map list's (`maps/index.tsx`), so no extra query runs.
  const maps = useQuery(api.combatMaps.list, { campaignId });
  const publishedAt = maps?.find((m) => m._id === mapId)?.updatedAt;
  // The draft this tab is publishing or discarding itself (set in `finish`), so its own end is not announced.
  const endingHere = useRef<string | null>(null);

  // The history names the draft's rows: when that draft ends (here or in another tab) the history ends with it, and so
  // when Generate writes a new layout into it (MF3: `generatedAt` changes, its rows are replaced). The history store is
  // outside React, so this effect synchronises it with the server's draft. F2: a draft another tab or co-GM published
  // or discarded is also announced with a toast; the toast store is outside React too, and the notice fires once, on
  // the transition this effect already sees (no state is copied: `seen` is a ref, like before).
  const draftId = status === undefined ? undefined : status === null ? null : draftEpoch(status);
  const draftRow = status == null ? null : status.draftId;
  const seen = useRef<{ mapId: string; draftId: string | null; snapshot: DraftSnapshot } | null>(null);
  useEffect(() => {
    if (draftId === undefined) return;
    const prev = seen.current?.mapId === mapId ? seen.current : null;
    const snapshot: DraftSnapshot = { draftRow, publishedAt };
    seen.current = { mapId, draftId, snapshot };
    if (!draftEnded(prev?.draftId ?? null, draftId)) return;
    history.reset();
    const ended = prev === null ? null : endedElsewhere(prev.snapshot, snapshot, endingHere.current);
    if (ended !== null) hudToasts.push(DRAFT_ENDED_TOAST[ended]);
  }, [draftId, draftRow, publishedAt, mapId, history]);

  if (status === undefined) return null;
  if (status === null) {
    return (
      <p className="cm-muted cm-ed-draft-none" data-testid="combat-draft-none">
        Players see this map as it is. Your first edit starts a draft.
      </p>
    );
  }

  async function finish(action: "publish" | "discard") {
    setBusy(true);
    setError(null);
    setConfirming(false);
    try {
      // This tab ends the draft: its end is not announced as "elsewhere" (F2).
      endingHere.current = status?.draftId ?? null;
      // Edits still on their way land in the draft first, so Publish takes them along (and Discard throws them away).
      await history.settled();
      history.reset();
      select([]);
      if (action === "publish") await publish({ campaignId, mapId });
      else await discard({ campaignId, mapId });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cm-ed-draft" role="group" aria-label="Draft" data-testid="combat-draft-bar">
      <span className="cm-ed-draft-text">
        <strong>Draft:</strong> players still see the published map.
      </span>
      {confirming ? (
        <div className="cm-ed-row" role="group" aria-label="Discard the draft?">
          <span className="cm-muted cm-ed-note">Throw away every change since the draft began?</span>
          <BrandButton type="button" variant="danger" size="sm" disabled={busy} onClick={() => void finish("discard")}>
            Discard changes
          </BrandButton>
          <BrandButton type="button" variant="cancel" size="sm" onClick={() => setConfirming(false)}>
            Keep editing
          </BrandButton>
        </div>
      ) : (
        <div className="cm-ed-row">
          <BrandButton type="button" variant="confirm" size="sm" disabled={busy} onClick={() => void finish("publish")}>
            Publish
          </BrandButton>
          <BrandButton type="button" variant="neutral" size="sm" disabled={busy} onClick={() => setConfirming(true)}>
            Discard
          </BrandButton>
        </div>
      )}
    </div>
  );
}
