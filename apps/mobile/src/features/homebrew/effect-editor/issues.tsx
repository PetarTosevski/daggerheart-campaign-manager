import { Pressable, Text, View } from "react-native";

import { fixMessage, parsePath, type DraftCheck } from "../../../../../../src/lib/homebrew/editor/check";
import { getAt, type Draft } from "../../../../../../src/lib/homebrew/editor/state";
import { formatPath, type Path } from "../../../../../../src/lib/homebrew/effect-schema/issues";
import { styles } from "../styles";

const SHOWN = 5;

/** What the validator refuses, in words; each opens the part it is about. `base`: the entry's path, left out of the words. */
export function Issues({ check, draft, base, onOpen }: { check: DraftCheck; draft: Draft; base: Path; onOpen: (path: Path) => void }) {
  if (check.ok) return null;
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.error}>
        Fix before saving
      </Text>
      {check.issues.slice(0, SHOWN).map((issue, i) => {
        const path = parsePath(issue.path);
        const text = fixMessage(getAt(draft, base), { ...issue, path: formatPath(path.slice(base.length)) });
        return (
          <Pressable accessibilityHint="Opens the part to fix" accessibilityLabel={text} accessibilityRole="button" key={i} onPress={() => onOpen(path)} style={styles.row}>
            <Text style={styles.error}>{text}</Text>
          </Pressable>
        );
      })}
      {check.issues.length > SHOWN ? <Text style={styles.error}>And {check.issues.length - SHOWN} more.</Text> : null}
    </View>
  );
}
