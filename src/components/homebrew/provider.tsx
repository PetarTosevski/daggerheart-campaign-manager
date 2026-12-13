"use client";

// The campaign's homebrew on the client (plan homebrew HB3, architecture 5): one subscription to `homebrew.content` per
// campaign page, built into the overlay the resolver leaves (src/lib/homebrew/resolve) read. Mounted by the campaign
// shell; a reader calls `useHomebrewOverlay()` and resolves through it:
//
// ```tsx
// const overlay = useHomebrewOverlay();
// const card = resolveCard(overlay, cardId); // the campaign's version, live with every edit
// ```
//
// The provider subscribes only while the campaign holds homebrew (`campaigns.get` → `hasHomebrew`), so a campaign
// without any costs no query. It imports no SRD list (bundle: docs/performance.md). A failed read is no homebrew (the
// sheet shows the book's version) instead of an error screen: `useQueries` hands the error back instead of throwing.

import { useQueries } from "convex/react";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { buildOverlay, NO_HOMEBREW, type HomebrewOverlay } from "@/lib/homebrew/overlay";
import type { HomebrewContent } from "@/lib/homebrew/types";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

const HomebrewContext = createContext<HomebrewOverlay>(NO_HOMEBREW);

/** The campaign's homebrew overlay; NO_HOMEBREW outside a campaign, while loading, or for a campaign without any. */
export function useHomebrewOverlay(): HomebrewOverlay {
  return useContext(HomebrewContext);
}

export function HomebrewProvider({ campaignId, hasHomebrew, children }: { campaignId: Id<"campaigns">; hasHomebrew: boolean; children: ReactNode }) {
  // useQueries needs a stable request object (a new one each render resubscribes).
  const request = useMemo(() => {
    const queries: Parameters<typeof useQueries>[0] = {};
    if (hasHomebrew) queries.content = { query: api.homebrew.content, args: { campaignId } };
    return queries;
  }, [campaignId, hasHomebrew]);
  const result = useQueries(request) as { content?: HomebrewContent | Error };
  const content = result.content;
  const overlay = useMemo(() => (content === undefined || content instanceof Error ? NO_HOMEBREW : buildOverlay(content)), [content]);
  return <HomebrewContext.Provider value={overlay}>{children}</HomebrewContext.Provider>;
}
