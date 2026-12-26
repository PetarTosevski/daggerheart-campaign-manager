import { useQuery } from "convex/react";
import { useRouter } from "expo-router";
import { Text, View } from "react-native";

import { api, type Id } from "../../convex";
import { Button } from "../../ui/button";

import { styles } from "./styles";
import { homebrewHref } from "./types";

/**
 * Campaign settings' way into Homebrew, for the GM and co-GMs only (the caller checks the role) and only while the
 * switch is on for this campaign. The screen it opens reads the same `homebrew.library`.
 */
export function HomebrewLink({ campaignId }: { campaignId: Id<"campaigns"> }) {
  const library = useQuery(api.homebrew.library, { campaignId });
  return library?.enabled === true ? <OpenHomebrew campaignId={campaignId} /> : null;
}

function OpenHomebrew({ campaignId }: { campaignId: string }) {
  const router = useRouter();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.h2}>
        Homebrew
      </Text>
      <Text style={styles.muted}>Copy, change and make cards, features, items and adversaries for this campaign.</Text>
      <Button onPress={() => router.navigate(homebrewHref(campaignId))} variant="outline">
        Open Homebrew
      </Button>
    </View>
  );
}
