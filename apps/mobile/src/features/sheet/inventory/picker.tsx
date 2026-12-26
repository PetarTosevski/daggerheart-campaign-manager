import { useMemo, useRef, useState } from "react";
import { ScrollView, Text, useWindowDimensions, View, type HostInstance } from "react-native";

import { filterLoot, lootList, MAX_CONSUMABLES, type LootEntry, type LootFilter } from "../../../../../../src/components/party/inventory/catalog";
import { api, type Id } from "../../../convex";
import { useCampaign, useHomebrewOverlay } from "../../../shell/campaign-provider";
import { useWritesEnabled } from "../../../shell/offline";
import { Button } from "../../../ui/button";
import { Sheet } from "../../../ui/sheet";
import { TextField } from "../../homebrew/fields";
import { useKeyboardOverlap } from "../../homebrew/keyboard";
import { styles } from "../../homebrew/styles";
import { ChoiceRow } from "../../settings/controls";
import { useIntent } from "../intent";

import { lootMeta } from "./meta";

const KINDS: readonly { value: LootFilter["kind"]; label: string }[] = [
  { value: "any", label: "All" },
  { value: "item", label: "Items" },
  { value: "consumable", label: "Consumables" },
];
const RARITIES: readonly { value: LootFilter["rarity"]; label: string }[] = [
  { value: "any", label: "Any rarity" },
  { value: "common", label: "Common" },
  { value: "uncommon", label: "Uncommon" },
  { value: "rare", label: "Rare" },
  { value: "legendary", label: "Legendary" },
];
const COUNTS = Array.from({ length: MAX_CONSUMABLES }, (_, i) => ({ value: `${i + 1}`, label: `${i + 1}` }));

/** Entries drawn at once: the whole list is 240 long. */
const PAGE = 30;
/** How much of the window the sheet's list may take, and the least it keeps above the keyboard. */
const LIST_SHARE = 0.7;
const LIST_MIN = 160;

/**
 * The loot list as a sheet: the books' items and consumables with the campaign's copies in their place, plus its own.
 * Search by name, kind and rarity; one tap adds the chosen number (or gives it, for the GM).
 */
export function LootPicker({ characterId, isGm, onClose }: { characterId: Id<"characters">; isGm: boolean; onClose: () => void }) {
  const campaignId = useCampaign()._id;
  const writes = useWritesEnabled();
  const overlay = useHomebrewOverlay();
  const list = useMemo(() => lootList(overlay), [overlay]);
  const [filter, setFilter] = useState<LootFilter>({ query: "", kind: "any", rarity: "any" });
  const [count, setCount] = useState("1");
  const [limit, setLimit] = useState(PAGE);
  const [done, setDone] = useState<string | null>(null);
  const add = useIntent(api.inventory.add);
  const give = useIntent(api.inventory.give);
  const frame = useRef<HostInstance>(null);
  const covered = useKeyboardOverlap(frame);
  const window = useWindowDimensions();
  const shown = filterLoot(list, filter);
  const verb = isGm ? "Give" : "Add";
  const error = add.error ?? give.error;

  function narrow(change: Partial<LootFilter>) {
    setFilter({ ...filter, ...change });
    setLimit(PAGE);
  }

  async function pick(entry: LootEntry) {
    setDone(null);
    const args = { characterId, ref: entry.id, count: Number(count) };
    const made = isGm ? await give.fire({ ...args, campaignId }) : await add.fire(args);
    if (made) setDone(`${isGm ? "Gave" : "Added"} ${count === "1" ? "" : `${count} × `}${entry.name}.`);
  }

  return (
    <Sheet onClose={onClose} open title="Loot list">
      <View collapsable={false} ref={frame} style={{ paddingBottom: covered }}>
        <ScrollView
          contentContainerStyle={styles.stack}
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: Math.max(LIST_MIN, window.height * LIST_SHARE - covered) }}
        >
          <TextField label="Search loot by name" onChange={(query) => narrow({ query })} value={filter.query} />
          <ChoiceRow choices={KINDS} label="Kind" onChange={(kind) => narrow({ kind })} value={filter.kind} />
          <ChoiceRow choices={RARITIES} label="Rarity" onChange={(rarity) => narrow({ rarity })} value={filter.rarity} />
          <ChoiceRow choices={COUNTS} label="How many" onChange={setCount} value={count} />
          <Text style={styles.muted}>
            {shown.length} of {list.length}. A character carries at most {MAX_CONSUMABLES} of each consumable.
          </Text>
          {shown.slice(0, limit).map((entry) => (
            <View key={entry.id} style={styles.row}>
              <Text style={styles.rowName}>{entry.name}</Text>
              <Text style={styles.muted}>{lootMeta(entry)}</Text>
              <Text style={styles.body}>{entry.text}</Text>
              <Button accessibilityLabel={`${verb} ${entry.name}`} disabled={!writes || add.pending || give.pending} onPress={() => void pick(entry)} variant="outline">
                {verb}
              </Button>
            </View>
          ))}
          {shown.length > limit ? (
            <Button onPress={() => setLimit(limit + PAGE)} variant="outline">
              Show more
            </Button>
          ) : null}
        </ScrollView>
        {/* Under the list, so the outcome shows wherever the list is scrolled to. */}
        {done === null ? null : (
          <Text accessibilityLiveRegion="polite" style={styles.status}>
            {done}
          </Text>
        )}
        {error === null ? null : (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
      </View>
    </Sheet>
  );
}
