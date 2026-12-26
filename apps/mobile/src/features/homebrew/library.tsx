import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { sectionHref } from "../../shell/sections";
import { Button } from "../../ui/button";
import { ChoiceRow } from "../settings/controls";

import { TextField } from "./fields";
import { useAccess, useLibrary, type LibraryEntry } from "./gate";
import { FormScroll } from "./keyboard";
import { styles } from "./styles";
import { copyHref, entryHref, LIBRARY_TYPES, MODE_LABEL, newHref, typeOf, type LibraryType } from "./types";

function statusOf(entry: LibraryEntry): string {
  if (entry.archived) return "Archived";
  return entry.basedOn === undefined ? "New" : MODE_LABEL[entry.mode];
}

/**
 * The GM's Homebrew library (website: src/components/homebrew/library): the campaign's entries by type with a name
 * search, archived ones included, and the ways to copy or make one. A row opens the entry's editor.
 */
export function Library() {
  const entries = useLibrary();
  const { campaignId, readOnly } = useAccess();
  const router = useRouter();
  const [type, setType] = useState<LibraryType>("card");
  const [search, setSearch] = useState("");
  const current = typeOf(type);
  const query = search.trim().toLowerCase();
  const ofType = entries.filter((entry) => entry.type === type);
  const shown = ofType.filter((entry) => entry.name.toLowerCase().includes(query)).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <FormScroll>
      <Text accessibilityRole="header" style={styles.title}>
        Homebrew
      </Text>
      <Text style={styles.body}>This campaign’s own versions of the book’s content. Only you and your co-GMs see this page.</Text>
      <ChoiceRow
        choices={LIBRARY_TYPES.map((item) => ({
          value: item.id,
          label: `${item.label} (${entries.filter((entry) => entry.type === item.id).length})`,
        }))}
        label="Homebrew types"
        onChange={setType}
        value={type}
      />
      {type === "adversary" ? (
        <View style={styles.section}>
          <Text style={styles.muted}>Copy or make an adversary on the Adversaries page. It is listed here too.</Text>
          <Button onPress={() => router.navigate(sectionHref(campaignId, "adversaries"))} variant="outline">
            Open Adversaries
          </Button>
        </View>
      ) : readOnly ? null : (
        <View style={styles.wrap}>
          <Button accessibilityLabel={`Copy ${current.one} from the book`} onPress={() => router.push(copyHref(campaignId, type))}>
            Copy from the book
          </Button>
          <Button accessibilityLabel={`Make a new one: ${current.label.toLowerCase()}`} onPress={() => router.push(newHref(campaignId, type))} variant="outline">
            Make a new one
          </Button>
        </View>
      )}
      <TextField label={`Search ${current.label.toLowerCase()}`} onChange={setSearch} value={search} />
      {ofType.length === 0 ? (
        <Text style={styles.muted}>{current.empty}</Text>
      ) : shown.length === 0 ? (
        <Text style={styles.muted}>Nothing matches “{search.trim()}”.</Text>
      ) : (
        shown.map((entry) => (
          <Pressable
            accessibilityLabel={`${entry.name}, ${entry.detail}, ${statusOf(entry)}`}
            accessibilityRole="button"
            key={entry.entryId}
            onPress={() => router.push(entryHref(campaignId, type, entry.entryId))}
            style={styles.row}
          >
            <Text style={styles.rowName}>{entry.name}</Text>
            <Text style={styles.muted}>
              {entry.detail} · {statusOf(entry)}
            </Text>
          </Pressable>
        ))
      )}
    </FormScroll>
  );
}
