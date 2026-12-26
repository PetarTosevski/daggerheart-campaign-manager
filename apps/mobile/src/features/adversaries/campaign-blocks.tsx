import { useQuery } from "convex/react";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { buildOverlay, NO_HOMEBREW, type HomebrewOverlay } from "../../../../../src/lib/homebrew/overlay";
import type { HomebrewAdversaryRow } from "../../../../../src/lib/homebrew/types";
import { api, type Id } from "../../convex";

import type { CustomAdversary } from "./types";

/**
 * The campaign's own stat blocks on the GM's Adversaries screen (plan homebrew HB19): one `customAdversaries.list` for
 * the catalogue, the custom list, the environments and the builder's picker, and one `homebrew.library` for whether
 * homebrew is on. `homebrew.content` never holds adversaries (they are the GM's), so the overlay their stat blocks
 * resolve through is built from this GM-only list.
 */
type CampaignBlocks = {
  customs: readonly CustomAdversary[] | undefined;
  overlay: HomebrewOverlay;
  /** The campaign's homebrew switch; undefined while it loads. */
  homebrewOn: boolean | undefined;
};

const NO_BLOCKS: CampaignBlocks = { customs: undefined, overlay: NO_HOMEBREW, homebrewOn: undefined };

/** null outside the Adversaries screen (the encounter route shows a tracker alone). */
const CampaignBlocksContext = createContext<CampaignBlocks | null>(null);

/** The overlay of the homebrew blocks among `customs`; a block made before homebrew (no mode) is not one. */
export function adversaryOverlay(customs: readonly CustomAdversary[] | undefined): HomebrewOverlay {
  const adversaries = (customs ?? []).flatMap((row): HomebrewAdversaryRow[] =>
    row.key === undefined || row.mode === undefined
      ? []
      : [{ ...row, key: row.key, mode: row.mode, schemaVersion: row.schemaVersion ?? 1, version: row.version ?? 1 }],
  );
  return adversaries.length === 0 ? NO_HOMEBREW : buildOverlay({ cards: [], features: [], items: [], adversaries });
}

export function CampaignBlocksProvider({ campaignId, children }: { campaignId: Id<"campaigns">; children: ReactNode }) {
  const customs = useQuery(api.customAdversaries.list, { campaignId });
  const homebrewOn = useQuery(api.homebrew.library, { campaignId })?.enabled;
  // Switched off, the server runs the book's blocks again, so the page shows those.
  const value = useMemo(() => ({ customs, homebrewOn, overlay: homebrewOn === false ? NO_HOMEBREW : adversaryOverlay(customs) }), [customs, homebrewOn]);
  return <CampaignBlocksContext.Provider value={value}>{children}</CampaignBlocksContext.Provider>;
}

export function useCampaignBlocks(): CampaignBlocks {
  return useContext(CampaignBlocksContext) ?? NO_BLOCKS;
}

/**
 * The overlay for a tracker with the book entries `bookIds`: the screen's when it holds one. Alone, it asks
 * `homebrew.library` whether the campaign replaces one of them, and reads the blocks only then: a replacing copy keeps the
 * book's id, so the instance itself does not say so.
 */
export function useAdversaryOverlay(campaignId: Id<"campaigns">, bookIds: readonly string[]): HomebrewOverlay {
  const shared = useContext(CampaignBlocksContext);
  const library = useQuery(api.homebrew.library, shared === null && bookIds.length > 0 ? { campaignId } : "skip");
  const replaced =
    library?.enabled === true &&
    library.entries.some((e) => e.type === "adversary" && e.mode === "replace" && !e.archived && e.basedOn !== undefined && bookIds.includes(e.basedOn));
  const rows = useQuery(api.customAdversaries.list, shared === null && replaced ? { campaignId } : "skip");
  const own = useMemo(() => adversaryOverlay(replaced ? rows : undefined), [replaced, rows]);
  return shared?.overlay ?? own;
}

/** What a campaign's block is called beside its name (docs/glossary.md, "Homebrew"). */
export function customLabel(custom: Pick<CustomAdversary, "mode" | "archivedAt">): string {
  return `${custom.mode === undefined ? "Custom" : "Homebrew"}${custom.archivedAt === undefined ? "" : " · Archived"}`;
}
