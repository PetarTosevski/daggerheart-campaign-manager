"use client";

// The campaign's version of the adversaries for the GM's screens (plan homebrew HB16): the live homebrew blocks that
// replace an SRD entry, by that entry's id. The catalogue, the builder's dialog and the tracker show them in the entry's
// place, as the server does (`resolveAdversary`). GM queries only: a player's overlay never holds adversaries (plan risk
// "Leaks"). `homebrew.library` answers whether the campaign's GM has the switch on, and reads no row for a campaign
// without homebrew; the blocks themselves are read only when one replaces an original. No SRD list is imported here.

import { useQuery } from "convex/react";
import { useMemo } from "react";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";

export type CampaignBlock = Doc<"customAdversaries">;
export type CampaignVersions = ReadonlyMap<string, CampaignBlock>;

export const NO_VERSIONS: CampaignVersions = new Map();

/** Whether homebrew is on in this campaign: the switch of its GM, whoever asks (a co-GM's own does not count). */
export function useHomebrewOn(campaignId: Id<"campaigns">): boolean {
  return useQuery(api.homebrew.library, { campaignId })?.enabled === true;
}

/** The live replacing blocks by the id of the SRD entry they replace; empty while loading or with homebrew off. */
export function useCampaignVersions(campaignId: Id<"campaigns">): CampaignVersions {
  const library = useQuery(api.homebrew.library, { campaignId });
  const replaces = library?.enabled === true && library.entries.some((e) => e.type === "adversary" && e.mode === "replace" && !e.archived);
  const rows = useQuery(api.customAdversaries.list, replaces ? { campaignId } : "skip");
  return useMemo(() => {
    if (!replaces || rows === undefined) return NO_VERSIONS;
    return new Map(rows.flatMap((r) => (r.mode === "replace" && r.archivedAt === undefined && r.basedOn !== undefined ? [[r.basedOn, r] as const] : [])));
  }, [replaces, rows]);
}
