"use client";

import { useMutation, useQuery } from "convex/react";
import { useId, useState } from "react";

import type { FurnishScope } from "@/lib/combat-map/furnish";
import { useAiOn } from "@/lib/campaign-ai";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** The scope after ticking (`on`) or unticking a box: "Floor" adds a floor, "Whole room" adds walls and doors too. */
export function scopeAfter(box: "floor" | "room", on: boolean): FurnishScope {
  if (box === "room") return on ? "room" : "floor";
  return on ? "floor" : "objects";
}

/**
 * The GM's Combat Map setting "AI furnishing" (plan map-editor ME11; user decision 2026-11-13): Furnish always places
 * objects; "Floor" lets it paint the room's floor and "Whole room" also inner walls and doors (it includes the floor,
 * so Floor stays ticked while it is). Gone while the campaign keeps AI off. Campaign-wide, stored on the campaign (`combatMapFurnish.setScope`).
 */
export function FurnishSetting({ campaignId }: { campaignId: Id<"campaigns"> }) {
  return useAiOn() ? <Scope campaignId={campaignId} /> : null;
}

function Scope({ campaignId }: { campaignId: Id<"campaigns"> }) {
  const current = useQuery(api.combatMapFurnish.settings, { campaignId });
  const set = useMutation(api.combatMapFurnish.setScope).withOptimisticUpdate((store, { scope }) => {
    if (store.getQuery(api.combatMapFurnish.settings, { campaignId }) !== undefined) store.setQuery(api.combatMapFurnish.settings, { campaignId }, { scope });
  });
  const [error, setError] = useState<string | null>(null);
  const floorId = useId();
  const roomId = useId();
  if (current === undefined) return null;
  const { scope } = current;

  async function pick(next: FurnishScope) {
    setError(null);
    try {
      await set({ campaignId, scope: next });
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <fieldset className="cm-card cma-card" data-testid="combat-furnish-setting">
      <legend className="cm-lbl">AI furnishing adds</legend>
      <p className="cm-muted cma-small cma-note">Objects, always.</p>
      <label className="cmh-switch" htmlFor={floorId}>
        <input id={floorId} type="checkbox" checked={scope !== "objects"} disabled={scope === "room"} onChange={(e) => void pick(scopeAfter("floor", e.target.checked))} />
        <span>Floor</span>
      </label>
      <label className="cmh-switch" htmlFor={roomId}>
        <input id={roomId} type="checkbox" checked={scope === "room"} onChange={(e) => void pick(scopeAfter("room", e.target.checked))} />
        <span>Whole room (inner walls, doors and floor)</span>
      </label>
      <p aria-live="polite" className="cma-error">
        {error}
      </p>
    </fieldset>
  );
}
