import { useQuery } from "convex/react";
import { useNavigation, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";

import { blank, fromSrd } from "../../../../../src/lib/adversaries/custom";
import { adversariesFor } from "../../../../../src/lib/domain/adversaries";
import { ADVERSARIES } from "../../../../../src/lib/srd/adversaries";
import { api, type Id } from "../../convex";
import { useCampaign } from "../../shell/campaign-provider";
import { Button } from "../../ui/button";
import { Empty } from "../../ui/empty";
import { CustomEditor } from "../adversaries/editor";
import { HomebrewControls } from "../adversaries/homebrew-controls";
import type { NewBlock } from "../adversaries/types";

import { LoadedEntry } from "./editor";
import { TextField } from "./fields";
import { useAccess } from "./gate";
import { FormScroll } from "./keyboard";
import { LeaveGuard } from "./leave";
import { styles } from "./styles";
import { entryHref } from "./types";

// Homebrew adversaries in the phone's own adversary editor (plan homebrew PH3): its printed fields, effects and mode. The
// Homebrew screens open only while homebrew is on (gate.tsx) and already read that, so the editor is told.

type Saved = Id<"customAdversaries">;

/** Matches drawn at once; a longer list asks for more letters. */
const SHOWN = 20;

/** Goes on once the editor and its guard are gone: the guard would ask about changes that are saved. Not when the GM went elsewhere meanwhile. */
function Leaving({ to }: { to: string | null }) {
  const router = useRouter();
  const navigation = useNavigation();
  useEffect(() => {
    if (!navigation.isFocused()) return;
    if (to === null) router.back();
    else router.replace(to);
  }, [navigation, router, to]);
  return <Empty title="Adversaries" />;
}

/** One homebrew adversary: what it is in this campaign, Archive / Restore, and its editor. */
export function AdversaryEntry({ entryId }: { entryId: string }) {
  const { campaignId, readOnly } = useAccess();
  const rows = useQuery(api.customAdversaries.list, { campaignId });
  const [closed, setClosed] = useState(false);
  if (closed) return <Leaving to={null} />;
  return (
    <LoadedEntry find={(row) => row._id === entryId} noun="adversary" rows={rows}>
      {(row) => (
        <LeaveGuard unsaved={null}>
          <FormScroll>
            <HomebrewControls on={!readOnly} row={row} />
            <CustomEditor campaignId={campaignId} custom={row} homebrewEnabled key={row._id} onDone={() => setClosed(true)} readOnly={readOnly} />
          </FormScroll>
        </LeaveGuard>
      )}
    </LoadedEntry>
  );
}

/** A new block in the editor; it is made by Save, which opens it as an entry. `onCancel` goes back to where it began. */
function MakeAdversary({ block, onCancel }: { block: NewBlock; onCancel: () => void }) {
  const { campaignId, readOnly } = useAccess();
  const [saved, setSaved] = useState<Saved | null>(null);
  if (saved !== null) return <Leaving to={entryHref(campaignId, "adversary", saved)} />;
  return (
    <LeaveGuard unsaved={null}>
      <FormScroll>
        <CustomEditor block={block} campaignId={campaignId} homebrewEnabled onDone={(id) => (id === undefined ? onCancel() : setSaved(id))} readOnly={readOnly} />
      </FormScroll>
    </LeaveGuard>
  );
}

/** Finds a book adversary this campaign can use; the editor opens on the copy, with replace / beside. */
export function CopyAdversary() {
  const { options, frameId } = useCampaign();
  const { readOnly } = useAccess();
  const [search, setSearch] = useState("");
  const [block, setBlock] = useState<NewBlock | null>(null);
  const query = search.trim().toLowerCase();
  const matches = useMemo(
    () => (query === "" ? [] : adversariesFor(ADVERSARIES, { hopeAndFear: options.hopeAndFear, frameId }).filter((def) => def.name.toLowerCase().includes(query))),
    [query, options.hopeAndFear, frameId],
  );
  if (block !== null) return <MakeAdversary block={block} onCancel={() => setBlock(null)} />;
  return (
    <FormScroll>
      <Text accessibilityRole="header" style={styles.title}>
        Copy an adversary
      </Text>
      <Text style={styles.muted}>The copy opens in the editor, where you say whether it replaces the original.</Text>
      <TextField label="Find it in the book" onChange={setSearch} value={search} />
      {query !== "" && matches.length === 0 ? <Text style={styles.muted}>Nothing matches “{search.trim()}”.</Text> : null}
      {matches.slice(0, SHOWN).map((def) => (
        <View key={def.id} style={styles.row}>
          <Text style={styles.rowName}>{def.name}</Text>
          <Text style={styles.muted}>
            Tier {def.tier} {def.type}
          </Text>
          <Button
            accessibilityLabel={`Copy ${def.name}, Tier ${def.tier} ${def.type}`}
            disabled={readOnly}
            onPress={() => {
              const { basedOn, ...initial } = fromSrd(def);
              setBlock({ initial, basedOn });
            }}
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

/** A new adversary from the improvised statistics by tier (CB p.208). */
export function NewAdversary() {
  const [block] = useState<NewBlock>(() => ({ initial: blank(1, "Standard") }));
  const [cancelled, setCancelled] = useState(false);
  if (cancelled) return <Leaving to={null} />;
  return <MakeAdversary block={block} onCancel={() => setCancelled(true)} />;
}
