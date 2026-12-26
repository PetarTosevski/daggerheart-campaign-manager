import { useNavigation, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Text, View } from "react-native";

import type { HomebrewItemKind, HomebrewMode } from "../../../../../src/lib/homebrew/types";
import { api } from "../../convex";
import { useHomebrewOverlay } from "../../shell/campaign-provider";
import { Button } from "../../ui/button";
import { ChoiceRow } from "../settings/controls";
import { useIntent } from "../sheet/intent";

import { bookEntries, findInBook, type BookEntry } from "./book";
import { TextField } from "./fields";
import { useAccess } from "./gate";
import { FormScroll } from "./keyboard";
import { WriteNotice } from "./notices";
import { ITEM_KINDS } from "./specs";
import { styles } from "./styles";
import { entryHref, typeOf, type MadeHere } from "./types";

const MODES: readonly { value: HomebrewMode; label: string }[] = [
  { value: "replace", label: "Replaces the original" },
  { value: "beside", label: "Sits beside it" },
];

/** Matches drawn at once; a longer list asks for more letters. */
const SHOWN = 20;

/**
 * Goes to a new entry once it exists, in this screen's place (Back returns to the library). Not when the GM has gone
 * elsewhere meanwhile (a create that waited for the connection).
 */
export function useOpenMade(type: MadeHere): (entryId: string) => void {
  const { campaignId } = useAccess();
  const router = useRouter();
  const navigation = useNavigation();
  return (entryId) => {
    if (!navigation.isFocused()) return;
    router.replace(entryHref(campaignId, type, entryId));
  };
}

/** Finds a book entry by name and copies it, in its original's place in this campaign or beside it. */
export function CopyFromBook({ type }: { type: MadeHere }) {
  const { campaignId, writes, readOnly } = useAccess();
  const overlay = useHomebrewOverlay();
  const open = useOpenMade(type);
  const card = useIntent(api.homebrewCards.create);
  const feature = useIntent(api.homebrewFeatures.create);
  const item = useIntent(api.homebrewItems.create);
  const [kind, setKind] = useState<HomebrewItemKind>("weapon");
  const [mode, setMode] = useState<HomebrewMode>("replace");
  const [search, setSearch] = useState("");
  const entries = useMemo(() => bookEntries(type === "item" ? kind : type, overlay), [type, kind, overlay]);
  const matches = findInBook(entries, search);
  const pending = card.pending || feature.pending || item.pending;

  async function copy(entry: BookEntry) {
    const args = { campaignId, basedOn: entry.id, mode };
    const made = type === "card" ? await card.fire(args) : type === "feature" ? await feature.fire(args) : await item.fire({ ...args, kind });
    if (made) open(made.entryId);
  }

  return (
    <FormScroll>
      <Text accessibilityRole="header" style={styles.title}>
        Copy {typeOf(type).one}
      </Text>
      {type === "item" ? <ChoiceRow choices={ITEM_KINDS} label="Kind" onChange={setKind} value={kind} /> : null}
      <ChoiceRow choices={MODES} label="The copy" onChange={setMode} value={mode} />
      {type === "feature" && mode === "beside" ? (
        <Text style={styles.muted}>A Hope feature can only be replaced. A copy beside the book is given to characters by hand.</Text>
      ) : null}
      <TextField label="Find it in the book" onChange={setSearch} value={search} />
      <WriteNotice typed={false} writer={{ error: card.error ?? feature.error ?? item.error, pending }} />
      {search.trim() !== "" && matches.length === 0 ? <Text style={styles.muted}>Nothing matches “{search.trim()}”.</Text> : null}
      {matches.slice(0, SHOWN).map((entry) => (
        <View key={entry.id} style={styles.row}>
          <Text style={styles.rowName}>{entry.name}</Text>
          <Text style={styles.muted}>
            {entry.detail}
            {entry.copy === undefined ? "" : ` · Replaced by ${entry.copy} · Homebrew`}
          </Text>
          <Button
            accessibilityLabel={`Copy ${entry.name}, ${entry.detail}`}
            disabled={!writes || readOnly || pending || (mode === "beside" && entry.replaceOnly === true)}
            onPress={() => void copy(entry)}
            variant="outline"
          >
            Copy
          </Button>
        </View>
      ))}
      {matches.length > SHOWN ? (
        <Text style={styles.muted}>
          {SHOWN} of {matches.length} shown. Type more of the name to narrow it down.
        </Text>
      ) : null}
    </FormScroll>
  );
}
