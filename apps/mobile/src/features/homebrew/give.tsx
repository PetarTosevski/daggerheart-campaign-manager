import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";

import { MAX_CONSUMABLES } from "../../../../../src/components/party/inventory/catalog";
import { replaceableFeatures } from "../../../../../src/lib/domain/feature-effects/owned";
import { resolveFeature } from "../../../../../src/lib/homebrew/resolve/feature";
import { api } from "../../convex";
import { useCampaign, useHomebrewOverlay } from "../../shell/campaign-provider";
import { Button } from "../../ui/button";
import { Loading } from "../../ui/loading";
import { ChoiceRow } from "../settings/controls";
import { parseFeatureSheet } from "../sheet/features/parse-sheet";
import { useIntent } from "../sheet/intent";

import { useAccess } from "./gate";
import { WriteNotice } from "./notices";
import { styles } from "./styles";

type Member = FunctionReturnType<typeof api.charactersReads.listByCampaign>[number];

/** The "no feature" choice: the given one is added beside the others. */
const ADDED = "";

function Party({ children }: { children: (member: Member) => ReactNode }) {
  const { campaignId } = useAccess();
  const party = useQuery(api.charactersReads.listByCampaign, { campaignId });
  if (party === undefined) return <Loading label="Loading the party" />;
  if (party.length === 0) return <Text style={styles.muted}>No characters yet.</Text>;
  return <>{party.map(children)}</>;
}

/** Gives a beside or new feature to chosen characters, if wanted in place of one they have (HB12b), and takes it back. */
export function GiveFeature({ featureId, name }: { featureId: string; name: string }) {
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.h2}>
        Give to characters
      </Text>
      <Party>{(member) => <FeatureRow featureId={featureId} key={member._id} member={member} name={name} />}</Party>
    </View>
  );
}

function FeatureRow({ member, featureId, name }: { member: Member; featureId: string; name: string }) {
  const { campaignId, readOnly, writes } = useAccess();
  const overlay = useHomebrewOverlay();
  const { hopeAndFear } = useCampaign().options;
  const give = useIntent(api.homebrewFeatures.give);
  const take = useIntent(api.homebrewFeatures.take);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState(ADDED);
  const { sheet } = member;
  const has = (sheet.homebrewFeatures ?? []).includes(featureId);
  const places = useMemo(() => {
    const parsed = has ? null : parseFeatureSheet(sheet);
    if (parsed === null) return [];
    return replaceableFeatures(parsed, { hopeAndFear, overlay })
      .map((feature) => ({ value: feature.featureId, label: feature.name }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [has, sheet, hopeAndFear, overlay]);
  const place = places.find((option) => option.value === picked);
  const replaced = has ? sheet.homebrewReplaces?.find((pair) => pair.given === featureId)?.replaced : undefined;
  const blocked = !writes || readOnly || give.pending || take.pending;
  const target = { campaignId, characterId: member._id, featureId };

  async function giveIt() {
    const done = await give.fire({ ...target, ...(place === undefined ? {} : { replaces: place.value }) });
    if (done === undefined) return;
    setPicked(ADDED);
    setChoosing(false);
  }

  return (
    <View style={styles.row}>
      <Text style={styles.rowName}>{sheet.name}</Text>
      {has ? (
        <Text style={styles.muted}>
          Has it{replaced === undefined ? "" : `, in place of ${resolveFeature(overlay, replaced)?.name ?? "another feature"}`}
        </Text>
      ) : null}
      {has ? (
        <Button accessibilityLabel={`Take ${name} back from ${sheet.name}`} disabled={blocked} onPress={() => void take.fire(target)} variant="outline">
          Take back
        </Button>
      ) : (
        <>
          {places.length > 0 && !choosing ? (
            <Button accessibilityLabel={`Give ${name} to ${sheet.name} in place of a feature`} disabled={blocked} onPress={() => setChoosing(true)} variant="outline">
              In place of…
            </Button>
          ) : null}
          {choosing ? (
            <ChoiceRow
              choices={[{ value: ADDED, label: "No feature (add it)" }, ...places]}
              disabled={blocked}
              label={`Takes the place of (${sheet.name})`}
              onChange={setPicked}
              value={place?.value ?? ADDED}
            />
          ) : null}
          <Button
            accessibilityLabel={`Give ${name} to ${sheet.name}${place === undefined ? "" : ` in place of ${place.label}`}`}
            disabled={blocked}
            onPress={() => void giveIt()}
          >
            Give
          </Button>
        </>
      )}
      <WriteNotice typed={false} writer={{ error: give.error ?? take.error, pending: give.pending || take.pending }} />
    </View>
  );
}

const COUNTS = Array.from({ length: MAX_CONSUMABLES }, (_, i) => ({ value: `${i + 1}`, label: `${i + 1}` }));

/** Gives a loot item or consumable to chosen characters: it joins their inventory (`inventory.give`, as the sheet's list). */
export function GiveLoot({ lootRef, name }: { lootRef: string; name: string }) {
  const [count, setCount] = useState("1");
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.h2}>
        Give to characters
      </Text>
      <ChoiceRow choices={COUNTS} label="How many" onChange={setCount} value={count} />
      <Party>{(member) => <LootRow count={Number(count)} key={member._id} lootRef={lootRef} member={member} name={name} />}</Party>
    </View>
  );
}

function LootRow({ member, lootRef, name, count }: { member: Member; lootRef: string; name: string; count: number }) {
  const { campaignId, readOnly, writes } = useAccess();
  const give = useIntent(api.inventory.give);
  const { sheet } = member;
  const line = sheet.inventory.find((item) => item.ref === lootRef);
  return (
    <View style={styles.row}>
      <Text style={styles.rowName}>{sheet.name}</Text>
      <Text accessibilityLiveRegion="polite" style={styles.muted}>
        {line === undefined ? "Carries none" : `Carries ${line.count ?? 1}`}
      </Text>
      <Button
        accessibilityLabel={`Give ${count} ${name} to ${sheet.name}`}
        disabled={!writes || readOnly || give.pending}
        onPress={() => void give.fire({ campaignId, characterId: member._id, ref: lootRef, count })}
      >
        Give
      </Button>
      <WriteNotice typed={false} writer={give} />
    </View>
  );
}
