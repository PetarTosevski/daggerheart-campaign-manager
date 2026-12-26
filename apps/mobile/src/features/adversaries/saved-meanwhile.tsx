import { useState } from "react";
import { Text, View } from "react-native";

import { attackLabel, experienceLabel, thresholdsLabel } from "../../../../../src/lib/adversaries/catalogue";
import type { CustomField } from "../../../../../src/lib/adversaries/custom";
import { summarizeUse } from "../../../../../src/lib/homebrew/editor/summary";
import { Button } from "../../ui/button";
import { styles } from "../homebrew/styles";

import type { BlockDraft, BlockValues, FeatureList } from "./block-draft";
import { StatBlock } from "./stat-block";
import type { StatBlockData } from "./types";

const FIELD_LABEL: Record<CustomField, string> = {
  name: "Name",
  tier: "Tier",
  type: "Type",
  hordePerHp: "Creatures per HP",
  description: "Description",
  motives: "Motives & Tactics",
  difficulty: "Difficulty",
  thresholds: "Thresholds",
  hp: "HP",
  stress: "Stress",
  attack: "Attack",
  experiences: "Experiences",
  features: "Features and effects",
};

/** A saved field in words; the features are listed instead (`SavedFeatures`). */
function inWords(key: Exclude<CustomField, "features">, values: BlockValues): string {
  if (key === "thresholds") return thresholdsLabel(values.thresholds);
  if (key === "attack") return `${attackLabel(values.attack.modifier)} · ${values.attack.name}: ${values.attack.range} · ${values.attack.damage}`;
  if (key === "experiences") return experienceLabel(values.experiences);
  return String(values[key] ?? "");
}

function SavedFeatures({ list, links }: FeatureList) {
  if (list.length === 0) return <Text style={styles.body}>No features.</Text>;
  return list.map((feature, i) => {
    const uses = links?.find((link) => link.feature === i)?.entry.uses;
    return (
      <View accessible key={i}>
        <Text style={styles.rowName}>{feature.name}</Text>
        <Text style={styles.body}>{feature.text}</Text>
        <Text style={styles.muted}>{Array.isArray(uses) && uses.length > 0 ? uses.map((use) => summarizeUse(use)).join(" ") : "No effect."}</Text>
      </View>
    );
  });
}

/**
 * What another GM saved while this editor was open: the names of the fields, the saved stat block on request, and for
 * each field both changed which of the two to keep. Save waits for those answers.
 */
export function SavedMeanwhile({ draft, block }: { draft: BlockDraft; block: StatBlockData }) {
  const [shown, setShown] = useState(false);
  if (draft.moved.length === 0) return null;
  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <Text style={styles.noticeText}>
        This adversary was saved elsewhere while it was open here. Changed: {draft.moved.map((key) => FIELD_LABEL[key]).join(", ")}. The fields you have not edited show the saved values.
      </Text>
      {draft.conflicts.map((key) => (
        <View key={key} style={styles.section}>
          <Text style={styles.noticeText}>
            You edited {FIELD_LABEL[key]} too. Saved now:{key === "features" ? "" : ` ${inWords(key, draft.saved) || "nothing"}`}
          </Text>
          {key === "features" ? <SavedFeatures {...draft.saved.features} /> : null}
          <Button accessibilityLabel={`Keep what I typed for ${FIELD_LABEL[key]}`} onPress={() => draft.keep(key)} variant="outline">
            Keep what I typed
          </Button>
          <Button accessibilityLabel={`Use the saved ${FIELD_LABEL[key]}`} onPress={() => draft.drop(key)} variant="outline">
            Use the saved one
          </Button>
        </View>
      ))}
      <Button onPress={() => setShown(!shown)} variant="outline">
        {shown ? "Hide the saved version" : "Show the saved version"}
      </Button>
      {shown ? <StatBlock block={block} subtitle="As it is saved now" /> : null}
    </View>
  );
}
