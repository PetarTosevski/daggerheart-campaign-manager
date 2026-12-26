import { useQuery } from "convex/react";
import { useRouter } from "expo-router";
import { Text } from "react-native";

import { api } from "../../convex";
import { CustomEditor } from "../adversaries/editor";

import { LoadedEntry } from "./editor";
import { useAccess } from "./gate";
import { FormScroll } from "./keyboard";
import { styles } from "./styles";
import { MODE_LABEL } from "./types";

/** A homebrew adversary in the phone's own adversary editor (its effects and mode: tracer PH3). */
export function AdversaryEntry({ entryId }: { entryId: string }) {
  const { campaignId } = useAccess();
  const router = useRouter();
  const rows = useQuery(api.customAdversaries.list, { campaignId });
  return (
    <LoadedEntry find={(row) => row._id === entryId} noun="adversary" rows={rows}>
      {(row) => (
        <FormScroll>
          <Text style={styles.body}>
            {row.archivedAt !== undefined ? "Archived" : row.basedOn === undefined || row.mode === undefined ? "New" : MODE_LABEL[row.mode]}. Its effects, and whether it
            replaces its original, are edited on the website for now.
          </Text>
          {/* The Homebrew screens open only while homebrew is on (gate.tsx), and already read that. */}
          <CustomEditor campaignId={campaignId} custom={row} homebrewEnabled key={row._id} onDone={() => router.back()} />
        </FormScroll>
      )}
    </LoadedEntry>
  );
}
