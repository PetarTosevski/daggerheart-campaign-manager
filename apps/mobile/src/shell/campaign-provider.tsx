import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { buildOverlay, NO_HOMEBREW, type HomebrewOverlay } from "../../../../src/lib/homebrew/overlay";
import { api } from "../convex";
import { colors } from "../theme/colors";
import { space } from "../theme/spacing";
import { Empty } from "../ui/empty";
import { Loading } from "../ui/loading";
import { QueryBoundary } from "../ui/query-boundary";

export type LoadedCampaign = NonNullable<FunctionReturnType<typeof api.campaigns.get>>;

type CampaignState =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "ready"; campaign: LoadedCampaign };

const CampaignContext = createContext<CampaignState | null>(null);

type HomebrewState = {
  /** The campaign's cards, features and items (never adversaries: `homebrew.content` does not send them). */
  overlay: HomebrewOverlay;
  /** The campaign has homebrew that has not arrived yet (the overlay is empty until it does). */
  loading: boolean;
};

const NONE: HomebrewState = { overlay: NO_HOMEBREW, loading: false };
const LOADING: HomebrewState = { overlay: NO_HOMEBREW, loading: true };

const HomebrewContext = createContext<HomebrewState>(NONE);

export function firstParam(value: string | string[] | undefined): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0] ?? "";
  return "";
}

/**
 * Subscribes to `campaigns.get` once. A null result is "Not found".
 * The role on the result is the campaign role.
 *
 * While the campaign has homebrew (`hasHomebrew`) it also subscribes to `homebrew.content`, once for every screen
 * (plan homebrew HB19, as the website's HomebrewProvider): readers call `useHomebrewOverlay()` and resolve through
 * src/lib/homebrew/resolve. A campaign without homebrew costs no query.
 */
export function CampaignProvider({
  campaignId,
  children,
}: {
  campaignId: string;
  children: ReactNode;
}) {
  const campaign = useQuery(api.campaigns.get, campaignId.length > 0 ? { campaignId } : "skip");
  const state: CampaignState =
    campaignId.length === 0 || campaign === null
      ? { status: "missing" }
      : campaign === undefined
        ? { status: "loading" }
        : { status: "ready", campaign };
  const hasHomebrew = campaign?.hasHomebrew === true;
  const content = useQuery(api.homebrew.content, hasHomebrew ? { campaignId: campaign._id } : "skip");
  const homebrew = useMemo<HomebrewState>(() => {
    if (!hasHomebrew) return NONE;
    return content === undefined ? LOADING : { overlay: buildOverlay(content), loading: false };
  }, [hasHomebrew, content]);
  return (
    <CampaignContext.Provider value={state}>
      <HomebrewContext.Provider value={homebrew}>{children}</HomebrewContext.Provider>
    </CampaignContext.Provider>
  );
}

/** The campaign's homebrew overlay; empty outside a campaign, while it loads, or for a campaign without any. */
export function useHomebrewOverlay(): HomebrewOverlay {
  return useContext(HomebrewContext).overlay;
}

/** Whether the campaign's homebrew is still on its way (for a screen that would drop unknown ids meanwhile). */
export function useHomebrewLoading(): boolean {
  return useContext(HomebrewContext).loading;
}

export function useCampaignState(): CampaignState {
  const state = useContext(CampaignContext);
  if (!state) throw new Error("useCampaignState must be used inside CampaignProvider");
  return state;
}

/**
 * Whether the open campaign uses AI (`settings.aiEnabled`, plan ai-switch): off hides the Lorekeeper and the map
 * generator. The server refuses them by itself. True outside a campaign and while it loads.
 */
export function useAiOn(): boolean {
  const state = useContext(CampaignContext);
  return state?.status !== "ready" || state.campaign.settings?.aiEnabled !== false;
}

/** The loaded campaign. The role is `campaigns.get`'s `role`. */
export function useCampaign(): LoadedCampaign {
  const state = useCampaignState();
  if (state.status !== "ready") throw new Error("useCampaign requires a loaded campaign");
  return state.campaign;
}

/** Loading, Not found, or the screen inside the shared `QueryBoundary`. Does not subscribe; the provider already did. */
export function CampaignScreen({ children }: { children: ReactNode }) {
  const state = useCampaignState();
  if (state.status === "loading") {
    return (
      <View style={styles.fill}>
        <Loading label="Loading campaign" />
      </View>
    );
  }
  if (state.status === "missing") {
    return (
      <View style={styles.fill}>
        <Empty title="Not found" />
      </View>
    );
  }
  return (
    <View style={styles.fill}>
      <QueryBoundary>{children}</QueryBoundary>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    backgroundColor: colors.ink,
    flex: 1,
    padding: space[4],
  },
});
