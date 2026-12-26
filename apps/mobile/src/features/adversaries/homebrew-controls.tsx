import { useMutation } from "convex/react";
import { StyleSheet, Text, View } from "react-native";

import type { HomebrewMode } from "../../../../../src/lib/homebrew/types";
import { srdAdversary } from "../../../../../src/lib/srd/adversary-lookup";
import { api } from "../../convex";
import { useWritesEnabled } from "../../shell/offline";
import { Button } from "../../ui/button";
import { useWriter } from "../homebrew/draft";
import { WriteNotice } from "../homebrew/notices";

import { advStyles } from "./styles";
import type { CustomAdversary } from "./types";

export function originalName(basedOn: string): string {
  return srdAdversary(basedOn)?.name ?? "its original";
}

/** What the block is in this campaign, in one line. */
function standing(row: CustomAdversary): string {
  if (row.mode === undefined) return "Made before homebrew: it runs no effects and cannot replace its original.";
  if (row.archivedAt !== undefined) return "Homebrew, archived: encounters that have it keep it.";
  if (row.basedOn === undefined) return "Homebrew, beside the book.";
  return row.mode === "replace" ? `Homebrew, replaces ${originalName(row.basedOn)} in this campaign.` : `Homebrew, beside ${originalName(row.basedOn)}.`;
}

/**
 * What the GM does with a whole homebrew adversary (website: src/components/homebrew/adversaries/controls.tsx): replace
 * its original or sit beside it, Archive, Restore, and "Make it homebrew" for a block made before homebrew. `on`: the
 * campaign's homebrew switch, and the campaign can be changed; otherwise only the line shows.
 */
export function HomebrewControls({ row, on }: { row: CustomAdversary; on: boolean }) {
  const writes = useWritesEnabled();
  const writer = useWriter();
  const setMode = useMutation(api.customAdversaries.setMode);
  const archive = useMutation(api.customAdversaries.archive);
  const restore = useMutation(api.customAdversaries.restore);
  const makeHomebrew = useMutation(api.customAdversaries.makeHomebrew);
  if (row.mode === undefined && !on) return null;

  const target = { campaignId: row.campaignId, customId: row._id };
  const based = { ...target, version: row.version ?? 1 };
  const blocked = !writes || writer.pending;
  const other: HomebrewMode = row.mode === "replace" ? "beside" : "replace";
  return (
    <View style={[advStyles.section, styles.line]}>
      <Text accessibilityLiveRegion="polite" style={advStyles.body}>
        {standing(row)}
      </Text>
      {!on ? null : row.mode === undefined ? (
        <View style={advStyles.row}>
          <Button accessibilityLabel={`Make ${row.name} homebrew`} disabled={blocked} onPress={() => void writer.run(() => makeHomebrew(target))} variant="outline">
            Make it homebrew
          </Button>
        </View>
      ) : (
        <View style={advStyles.row}>
          {row.basedOn === undefined || row.archivedAt !== undefined ? null : (
            <Button disabled={blocked} onPress={() => void writer.run(() => setMode({ ...based, mode: other }))} variant="outline">
              {other === "replace" ? "Replace the original" : "Sit beside it"}
            </Button>
          )}
          {row.archivedAt === undefined ? (
            <Button accessibilityLabel={`Archive ${row.name}`} disabled={blocked} onPress={() => void writer.run(() => archive(based))} variant="danger">
              Archive
            </Button>
          ) : (
            <Button accessibilityLabel={`Restore ${row.name}`} disabled={blocked} onPress={() => void writer.run(() => restore(based))} variant="outline">
              Restore
            </Button>
          )}
        </View>
      )}
      <WriteNotice typed={false} writer={writer} />
    </View>
  );
}

/** A line of its own among a stat block's buttons. */
const styles = StyleSheet.create({ line: { width: "100%" } });
