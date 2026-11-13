import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { Text, View } from "react-native";

import { errorMessage } from "../../../../../../src/lib/convex-errors";

import { api, type Id } from "../../../convex";
import { useWritesEnabled } from "../../../shell/offline";
import { Button } from "../../../ui/button";
import { withOptimistic } from "../../adversaries/use-tracker";

import { useEditor } from "./editor-state";
import { editStyles } from "./styles";

/** The bar goes at once; the draft layout follows when the server answers. */
function clearStatus(store: OptimisticLocalStore, args: { campaignId: Id<"campaigns">; mapId: string }) {
  const key = { campaignId: args.campaignId, mapId: args.mapId };
  if (store.getQuery(api.combatMapDraft.status, key) !== undefined) store.setQuery(api.combatMapDraft.status, key, null);
}

/**
 * The draft bar (plan map-editor ME12, as the website's ME6 bar on ME5's drafts): while the map has a draft, "Draft:
 * players still see the published map" with Publish and Discard. Publish copies the draft over the map players see;
 * Discard throws it away after a confirm. Without a draft, a note that the first edit starts one.
 */
export function DraftBar({
  campaignId,
  mapId,
  status,
}: {
  campaignId: Id<"campaigns">;
  mapId: Id<"combatMaps">;
  /** `combatMapDraft.status` for the map, read once by the editor (the Scene card's generate asks with it too, MF2). */
  status: FunctionReturnType<typeof api.combatMapDraft.status> | undefined;
}) {
  const { selectObject, setError } = useEditor();
  const writes = useWritesEnabled();
  const publish = withOptimistic(useMutation(api.combatMapDraft.publish), clearStatus);
  const discard = withOptimistic(useMutation(api.combatMapDraft.discard), clearStatus);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  if (status === undefined) return null;
  if (status === null) {
    return (
      <Text style={editStyles.hint} testID="combat-draft-none">
        Players see this map as it is. Your first edit starts a draft.
      </Text>
    );
  }

  async function finish(action: "publish" | "discard") {
    setBusy(true);
    setError(null);
    setConfirming(false);
    // The draft's object ids end with it (ME5): a selection made in the draft names nothing afterwards.
    selectObject(null);
    try {
      if (action === "publish") await publish({ campaignId, mapId });
      else await discard({ campaignId, mapId });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View accessibilityLabel="Draft" style={editStyles.panel} testID="combat-draft-bar">
      <Text style={editStyles.hint}>
        <Text style={editStyles.chipText}>Draft:</Text> players still see the published map.
      </Text>
      {confirming ? (
        <View accessibilityLabel="Discard the draft?" style={editStyles.row}>
          <Text style={editStyles.hint}>Throw away every change since the draft began?</Text>
          <Button disabled={busy || !writes} onPress={() => void finish("discard")} variant="dangerSolid">
            Discard changes
          </Button>
          <Button onPress={() => setConfirming(false)} variant="outline">
            Keep editing
          </Button>
        </View>
      ) : (
        <View style={editStyles.row}>
          <Button disabled={busy || !writes} onPress={() => void finish("publish")} variant="solid">
            Publish
          </Button>
          <Button disabled={busy || !writes} onPress={() => setConfirming(true)} variant="outline">
            Discard
          </Button>
        </View>
      )}
    </View>
  );
}
