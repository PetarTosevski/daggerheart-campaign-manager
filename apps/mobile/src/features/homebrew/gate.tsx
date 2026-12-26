import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { createContext, useContext, type ReactNode } from "react";

import { api, type Id } from "../../convex";
import { CampaignScreen, useCampaign } from "../../shell/campaign-provider";
import { useWritesEnabled, useWritesOffReason } from "../../shell/offline";
import { Empty } from "../../ui/empty";
import { Loading } from "../../ui/loading";
import { DashboardScreen } from "../dashboard";

export type LibraryEntry = FunctionReturnType<typeof api.homebrew.library>["entries"][number];

const LibraryContext = createContext<readonly LibraryEntry[] | null>(null);

/**
 * The guard of every Homebrew route, deep links included: a player gets the dashboard and subscribes to nothing of the
 * GM's (the server refuses them too); the GM and co-GMs get the screen only while `homebrew.library` says the switch is
 * on for this campaign.
 */
export function HomebrewRoute({ children }: { children: ReactNode }) {
  return (
    <CampaignScreen>
      <GmGate>{children}</GmGate>
    </CampaignScreen>
  );
}

function GmGate({ children }: { children: ReactNode }) {
  const campaign = useCampaign();
  if (campaign.role !== "gm") return <DashboardScreen />;
  return <SwitchGate campaignId={campaign._id}>{children}</SwitchGate>;
}

function SwitchGate({ campaignId, children }: { campaignId: Id<"campaigns">; children: ReactNode }) {
  const library = useQuery(api.homebrew.library, { campaignId });
  if (library === undefined) return <Loading label="Loading homebrew" />;
  if (!library.enabled) return <Empty message="Homebrew is switched off for this campaign." title="Homebrew" />;
  return <LibraryContext.Provider value={library.entries}>{children}</LibraryContext.Provider>;
}

/** The campaign's entries, from the gate's one subscription. */
export function useLibrary(): readonly LibraryEntry[] {
  const entries = useContext(LibraryContext);
  if (entries === null) throw new Error("useLibrary must be used inside HomebrewRoute");
  return entries;
}

/**
 * What this screen may do. `readOnly`: the campaign is archived or the app owner is only looking, so nothing can be
 * typed. `writes`: false offline too; then fields stay open (typed text is kept) and only the buttons wait.
 */
export function useAccess(): { campaignId: Id<"campaigns">; readOnly: boolean; writes: boolean; reason: string | null } {
  const campaign = useCampaign();
  return {
    campaignId: campaign._id,
    readOnly: campaign.archived || campaign.ownerView,
    writes: useWritesEnabled(),
    reason: useWritesOffReason(),
  };
}
