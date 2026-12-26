import { useQuery } from "convex/react";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";

import { fromSrd } from "../../../../../src/lib/adversaries/custom";
import { countLine } from "../../../../../src/lib/adversaries/catalogue";
import { srdAdversary } from "../../../../../src/lib/srd/adversary-lookup";
import type { AdversaryDef } from "../../../../../src/lib/srd/types";
import { api, type Id } from "../../convex";
import { useCampaign } from "../../shell/campaign-provider";
import { useWritesEnabled } from "../../shell/offline";
import { sectionLabel } from "../../shell/sections";
import { Button } from "../../ui/button";
import { Empty } from "../../ui/empty";
import { Loading } from "../../ui/loading";
import { colors } from "../../theme/colors";
import { FormScroll } from "../homebrew/keyboard";
import { LeaveGuard } from "../homebrew/leave";
import { homebrewHref } from "../homebrew/types";

import { AddToEncounterSheet } from "./add-sheet";
import { CampaignBlocksProvider, useCampaignBlocks } from "./campaign-blocks";
import { Catalogue, useVisibleAdversaries } from "./catalogue";
import { SlotBoundary } from "./controls";
import { CustomAdversaries } from "./custom";
import { CustomEditor } from "./editor";
import { EncountersTab } from "./encounters";
import { EnvironmentsTab } from "./environments";
import { advStyles } from "./styles";
import type { AddTarget, Editing } from "./types";

const TABS = [
  { id: "catalogue", label: "Catalogue" },
  { id: "encounters", label: "Encounters" },
  { id: "environment", label: "Environment" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** Ended encounters listed at first, and per "Show more". */
const ENDED_PAGE = 20;

function srdTarget(def: AdversaryDef): AddTarget {
  return { source: { kind: "srd", adversaryId: def.id }, name: def.name, type: def.type, tier: def.tier };
}

/** The way into Homebrew while its switch is on for this campaign (user answer Q2 a). */
function HomebrewLink({ campaignId }: { campaignId: string }) {
  const router = useRouter();
  if (useCampaignBlocks().homebrewOn !== true) return null;
  return (
    <Button onPress={() => router.navigate(homebrewHref(campaignId))} variant="outline">
      Open Homebrew
    </Button>
  );
}

/** The editor over the page: one of the campaign's blocks as it is now, or a new one. */
function OpenEditor({ campaignId, editing, onDone }: { campaignId: Id<"campaigns">; editing: Editing; onDone: (saved?: Id<"customAdversaries">) => void }) {
  const { customs, homebrewOn } = useCampaignBlocks();
  if (customs === undefined || homebrewOn === undefined) return <Loading label="Loading the adversary editor" />;
  const shared = { campaignId, homebrewEnabled: homebrewOn, onDone };
  if ("block" in editing) return <CustomEditor {...shared} block={editing.block} />;
  const custom = customs.find((row) => row._id === editing.customId);
  if (custom !== undefined) return <CustomEditor {...shared} custom={custom} />;
  return (
    <>
      <Empty message="This adversary is no longer in the campaign." title="Not found" />
      <Button onPress={() => onDone()} variant="outline">
        Close
      </Button>
    </>
  );
}

/**
 * Adversaries (D8), GM only: the route renders this after `campaigns.get` says the caller is the GM, so a player
 * never subscribes. Catalogue (SRD stat blocks, then custom adversaries), Encounters (builder with the tracker
 * inline) and Environment tabs. One `encounters.list` serves the builder and every "Add to encounter". The editor opens
 * over the page, which stays as it was underneath: a tab or another row can't drop what is typed.
 */
export function AdversariesView() {
  const campaign = useCampaign();
  const campaignId = campaign._id;
  const { hopeAndFear } = campaign.options;
  const writes = useWritesEnabled();
  const [tab, setTab] = useState<TabId>("catalogue");
  const [endedLimit, setEndedLimit] = useState(ENDED_PAGE);
  const encounters = useQuery(api.encounters.list, { campaignId, endedLimit });
  const [adding, setAdding] = useState<AddTarget | null>(null);
  const [selectedCustom, setSelectedCustom] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const page = useRef<ScrollViewInstance>(null);
  const customTop = useRef(0);
  const [environmentId, setEnvironmentId] = useState<string | null>(null);
  const visible = useVisibleAdversaries(hopeAndFear, campaign.frameId);

  function duplicateAndEdit(def: AdversaryDef) {
    // A replaced entry is shown as the campaign has it; a new copy starts from the book's block and its effects.
    const { basedOn, ...initial } = fromSrd(srdAdversary(def.id) ?? def);
    setEditing({ block: { initial, basedOn } });
  }

  function closeEditor(saved?: Id<"customAdversaries">) {
    const made = editing !== null && "block" in editing;
    setEditing(null);
    if (saved === undefined || !made) return;
    // A new block is opened in the list it was added to.
    setTab("catalogue");
    setSelectedCustom(saved);
    page.current?.scrollTo({ y: customTop.current, animated: false });
  }

  function renderActions(def: AdversaryDef) {
    return (
      <>
        <Button accessibilityLabel={`Add ${def.name} to an encounter`} onPress={() => setAdding(srdTarget(def))} variant="outline">
          + Add to encounter
        </Button>
        <Button accessibilityLabel={`Duplicate and edit ${def.name}`} disabled={!writes} onPress={() => duplicateAndEdit(def)} variant="outline">
          Duplicate & edit
        </Button>
      </>
    );
  }

  const blurb = hopeAndFear
    ? "Adversary and environment stat blocks from the Core Rulebook and Hope & Fear, with encounters and their Battle Points. Only you can see this page."
    : "Adversary and environment stat blocks from the Core Rulebook, with encounters and their Battle Points. Only you can see this page.";

  return (
    <CampaignBlocksProvider campaignId={campaignId}>
      <View style={styles.fill}>
        <View
          accessibilityElementsHidden={editing !== null}
          importantForAccessibility={editing === null ? "auto" : "no-hide-descendants"}
          pointerEvents={editing === null ? "auto" : "none"}
          style={styles.fill}
        >
          <ScrollView contentContainerStyle={advStyles.stack} keyboardShouldPersistTaps="handled" ref={page}>
            <Text accessibilityRole="header" style={advStyles.title}>
              {sectionLabel("adversaries")}
            </Text>
            <Text style={advStyles.muted}>{countLine(visible, visible.length)}</Text>
            <Text style={advStyles.body}>{blurb}</Text>
            <HomebrewLink campaignId={campaignId} />

            <View accessibilityLabel="Adversary views" accessibilityRole="tablist" style={advStyles.tabRow}>
              {TABS.map((t) => (
                <Pressable
                  accessibilityRole="tab"
                  accessibilityState={{ selected: tab === t.id }}
                  key={t.id}
                  onPress={() => setTab(t.id)}
                  style={[advStyles.tab, tab === t.id ? advStyles.tabOn : null]}
                >
                  <Text style={[advStyles.tabText, tab === t.id ? advStyles.tabTextOn : null]}>{t.label}</Text>
                </Pressable>
              ))}
            </View>

            {tab === "catalogue" ? (
              <>
                <SlotBoundary label="The catalogue">
                  <Catalogue frameId={campaign.frameId} hopeAndFear={hopeAndFear} renderActions={renderActions} />
                </SlotBoundary>
                <View
                  onLayout={(event) => {
                    customTop.current = event.nativeEvent.layout.y;
                  }}
                >
                  <SlotBoundary label="Custom adversaries">
                    <CustomAdversaries campaignId={campaignId} onAdd={setAdding} onEdit={setEditing} onSelect={setSelectedCustom} selectedId={selectedCustom} />
                  </SlotBoundary>
                </View>
              </>
            ) : tab === "encounters" ? (
              <SlotBoundary label="Encounters">
                {encounters === undefined ? (
                  <Loading label="Loading encounters" />
                ) : (
                  <EncountersTab campaignId={campaignId} encounters={encounters} onMoreEnded={() => setEndedLimit((n) => n + ENDED_PAGE)} />
                )}
              </SlotBoundary>
            ) : (
              <SlotBoundary label="Environments">
                <EnvironmentsTab
                  campaignId={campaignId}
                  frameId={campaign.frameId}
                  hopeAndFear={hopeAndFear}
                  onSelect={setEnvironmentId}
                  renderAdversaryActions={renderActions}
                  selectedId={environmentId}
                />
              </SlotBoundary>
            )}
            <AddToEncounterSheet campaignId={campaignId} encounters={encounters} onClose={() => setAdding(null)} target={adding} />
          </ScrollView>
        </View>
        {editing === null ? null : (
          <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, styles.over]}>
            <LeaveGuard unsaved={null}>
              <FormScroll>
                <OpenEditor campaignId={campaignId} editing={editing} onDone={closeEditor} />
              </FormScroll>
            </LeaveGuard>
          </View>
        )}
      </View>
    </CampaignBlocksProvider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  over: { backgroundColor: colors.ink },
});
