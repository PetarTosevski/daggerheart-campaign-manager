import { Text, View } from "react-native";

import { useWritesEnabled, useWritesOffReason } from "../../shell/offline";
import { Button } from "../../ui/button";

import type { Draft, Writer } from "./draft";
import type { FieldSpec } from "./specs";
import { styles } from "./styles";

export const TEXT_KEPT = "What you typed is still here.";

/**
 * Why the last write did not go through and what to do: the server's message, then that the typed text was kept. While a
 * write waits for a lost connection it says so. `typed`: the form holds unsaved text.
 */
export function WriteNotice({ writer, typed }: { writer: Pick<Writer, "error" | "pending"> & { changed?: boolean }; typed: boolean }) {
  const writes = useWritesEnabled();
  const reason = useWritesOffReason();
  if (writer.pending && !writes) {
    return (
      <Text accessibilityLiveRegion="polite" style={styles.noticeText}>
        Waiting for the connection. {TEXT_KEPT} It is saved once you are back online.
      </Text>
    );
  }
  const next = writer.changed ? "Check the entry as it is now, then try again." : typed ? "You can try again." : null;
  return (
    <>
      {writer.error === null ? null : (
        <Text accessibilityRole="alert" style={styles.error}>
          {[writer.error, typed ? TEXT_KEPT : null, next].filter(Boolean).join(" ")}
        </Text>
      )}
      {!writes && typed ? (
        <Text accessibilityLiveRegion="polite" style={styles.noticeText}>
          {[reason, TEXT_KEPT].filter(Boolean).join(" ")}
        </Text>
      ) : null}
    </>
  );
}

/** Under a field someone else saved while it was being edited: the saved value, and which of the two to keep. */
export function ConflictNotice({ spec, saved, draft }: { spec: FieldSpec; saved: string; draft: Draft }) {
  if (!draft.conflicts.includes(spec.key)) return null;
  const shown = spec.kind === "choice" ? (spec.choices.find((choice) => choice.value === saved)?.label ?? saved) : saved;
  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <Text style={styles.noticeText}>
        {spec.label} changed while you were editing it. Saved now: {shown === "" ? "nothing" : `“${shown}”`}. Choose which one to keep, then save.
      </Text>
      <Button accessibilityLabel={`Keep what I typed for ${spec.label}`} onPress={() => draft.keep(spec.key)} variant="outline">
        Keep what I typed
      </Button>
      <Button accessibilityLabel={`Use the saved ${spec.label}`} onPress={() => draft.drop([spec.key])} variant="outline">
        Use the saved one
      </Button>
    </View>
  );
}
