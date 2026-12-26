import { Linking, Text, View } from "react-native";

import { useCampaign } from "../../../shell/campaign-provider";
import { Button } from "../../../ui/button";
import { styles } from "../styles";

const SITE = process.env.EXPO_PUBLIC_SITE_URL?.replace(/\/+$/, "") ?? "https://dualityheart.com";

/**
 * What an entry's editor hands the effect editor (tracer PH2 replaces this file's body; the editors in ../ stay as they
 * are). An item's effects are one `feature` entry, as on the website.
 */
export type EffectsPanelProps = {
  kind: "card" | "feature";
  /** The saved effect JSON text, or undefined for an entry without effects. */
  text: string | undefined;
  /** The id a new effect names: the original's, or the entry's own. */
  effectId: string;
  /** The feature's name when it copies one of the 13 that run on built-in code (HB17). */
  builtIn?: string;
  /** The copy takes its original's place now (not beside, not archived). */
  replacing: boolean;
  readOnly: boolean;
  /** Another write of the entry is running. */
  busy: boolean;
  /** Writes the effects on the entry's live version; false when it was refused (the editor shows why, the draft stays). */
  onSave: (text: string) => Promise<boolean>;
};

/** Until PH2: whether the entry has effects, and where they are edited. */
export function EffectsPanel({ kind, text, builtIn }: EffectsPanelProps) {
  const campaignId = useCampaign()._id;
  return (
    <View style={styles.card} testID="homebrew-effects">
      <Text accessibilityRole="header" style={styles.h2}>
        Effects
      </Text>
      <Text style={styles.body}>
        {text !== undefined
          ? "This entry has effects. They stay as they are when you change its printed fields here."
          : kind === "card"
            ? "No effects: the card shows its text and is used out of combat."
            : "No effects: it shows its text and runs nothing."}
      </Text>
      {builtIn === undefined ? null : <Text style={styles.body}>Runs on built-in code: {builtIn}.</Text>}
      <Text style={styles.muted}>Effects are edited on the website for now.</Text>
      <Button
        accessibilityLabel="Open Homebrew on the website"
        onPress={() => void Linking.openURL(`${SITE}/campaigns/${campaignId}/homebrew`)}
        variant="outline"
      >
        Open the website
      </Button>
    </View>
  );
}
