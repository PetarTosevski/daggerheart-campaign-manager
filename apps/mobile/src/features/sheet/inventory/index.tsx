import { useMutation } from "convex/react";
import { useState } from "react";
import { Text, View } from "react-native";

import { lootOf } from "../../../../../../src/components/party/inventory/catalog";
import { api, type Id } from "../../../convex";
import { useCampaign, useHomebrewOverlay } from "../../../shell/campaign-provider";
import { useWritesEnabled } from "../../../shell/offline";
import { Button } from "../../../ui/button";
import { withOptimistic } from "../../adversaries/use-tracker";
import { styles } from "../../homebrew/styles";
import { homebrewTag } from "../catalog";
import { useKeyedRun } from "../intent";
import type { SheetData } from "../types";

import { lootMeta } from "./meta";
import { LootPicker } from "./picker";
import { usedOne } from "./used-one";

type Item = SheetData["inventory"][number];

/**
 * The inventory's lines and the loot list (plan homebrew PH1, as LT2 on the website). A line that stands for an entry of
 * the list shows the campaign's version of it: name, count, text, and Use for a consumable. The owner adds from the list;
 * the GM gives from it (posted to the feed).
 */
export function InventoryLines({
  characterId,
  inventory,
  canEdit,
  onRemoveItem,
}: {
  characterId?: Id<"characters">;
  inventory: readonly Item[];
  canEdit: boolean;
  onRemoveItem: (itemId: string) => void;
}) {
  const writes = useWritesEnabled();
  const overlay = useHomebrewOverlay();
  const isGm = useCampaign().role === "gm";
  const [picking, setPicking] = useState(false);
  return (
    <View style={styles.section}>
      {inventory.length === 0 ? <Text style={styles.muted}>Nothing carried.</Text> : null}
      {inventory.map((item) => {
        const loot = item.ref === undefined ? undefined : lootOf(overlay, item.ref);
        const name = loot?.name ?? item.name;
        const count = item.count ?? 1;
        return (
          <View key={item.id} style={styles.section}>
            <Text style={styles.body}>{`${name}${homebrewTag(loot?.homebrew ? { homebrew: true } : undefined)}${count > 1 ? ` ×${count}` : ""}`}</Text>
            {loot === undefined ? null : (
              <>
                <Text style={styles.body}>{loot.text}</Text>
                <Text style={styles.muted}>{lootMeta(loot)}</Text>
              </>
            )}
            {canEdit ? (
              <View style={styles.wrap}>
                {loot?.kind === "consumable" && characterId !== undefined ? <UseButton characterId={characterId} itemId={item.id} name={name} /> : null}
                <Button disabled={!writes} onPress={() => onRemoveItem(item.id)} variant="outline">
                  {`Remove ${name}`}
                </Button>
              </View>
            ) : null}
          </View>
        );
      })}
      {canEdit && characterId !== undefined ? (
        <>
          <Button disabled={!writes} onPress={() => setPicking(true)} variant="outline">
            {isGm ? "Give from the loot list" : "Add from the loot list"}
          </Button>
          {picking ? <LootPicker characterId={characterId} isGm={isGm} onClose={() => setPicking(false)} /> : null}
        </>
      ) : null}
    </View>
  );
}

/** Uses one of a consumable: one fewer at once, its text in the feed, undone from the feed. */
function UseButton({ characterId, itemId, name }: { characterId: Id<"characters">; itemId: string; name: string }) {
  const writes = useWritesEnabled();
  const { run, busy, error } = useKeyedRun();
  const use = withOptimistic(useMutation(api.inventory.use), (store, args) => {
    const view = store.getQuery(api.charactersReads.get, { characterId: args.characterId });
    if (!view) return;
    const sheet = { ...view.sheet, inventory: usedOne(view.sheet.inventory, args.itemId) };
    store.setQuery(api.charactersReads.get, { characterId: args.characterId }, { ...view, sheet });
  });
  return (
    <>
      <Button
        accessibilityLabel={`Use ${name}`}
        disabled={!writes || busy}
        onPress={() => void run(async (idempotencyKey) => use({ characterId, itemId, idempotencyKey }))}
      >
        Use
      </Button>
      {error === null ? null : (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </>
  );
}
