"use client";

import type { OptimisticLocalStore } from "convex/browser";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useEditor, type EditHistory } from "./editor-state";
import { draftEnded, draftEpoch } from "./history";

/**
 * The draft bar (plan map-editor ME6, on ME5's drafts): while the map has a draft, "Draft: players still see the
 * published map" with Publish and Discard. Publish copies the draft over the map players see; Discard throws it away
 * after a confirm. Both end the undo history: the draft's copies, which the history names, end with it. So does a
 * Publish or Discard in another tab (MF1): the bar watches the draft's id and ends the history when it goes.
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

  // The history names the draft's rows: when that draft ends (here or in another tab) the history ends with it, and so
  // when Generate writes a new layout into it (MF3: `generatedAt` changes, its rows are replaced). The history store is
  // outside React, so this effect synchronises it with the server's draft.
  const draftId = status === undefined ? undefined : status === null ? null : draftEpoch(status);
  const seen = useRef<{ mapId: string; draftId: string | null } | null>(null);
  useEffect(() => {
    if (draftId === undefined) return;
    const before = seen.current?.mapId === mapId ? seen.current.draftId : null;
    seen.current = { mapId, draftId };
    if (draftEnded(before, draftId)) history.reset();
  }, [draftId, mapId, history]);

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
