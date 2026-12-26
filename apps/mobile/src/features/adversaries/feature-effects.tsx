import { Text, View } from "react-native";

import type { CustomFeature, FeatureEffectEntry, LinkedEffect } from "../../../../../src/lib/adversaries/custom";
import { checkDraft, fixMessage } from "../../../../../src/lib/homebrew/editor/check";
import { Button } from "../../ui/button";

import { useLocked } from "./editor-fields";
import { advStyles } from "./styles";

/** The links with feature `index`'s effect set, added or (null) removed. */
export function withEffect(links: readonly LinkedEffect[], index: number, entry: FeatureEffectEntry | null): LinkedEffect[] {
  if (entry === null) return links.filter((link) => link.feature !== index);
  if (!links.some((link) => link.feature === index)) return [...links, { feature: index, entry }];
  return links.map((link) => (link.feature === index ? { ...link, entry } : link));
}

/** The first thing wrong with a block's effects, in words that name the feature; null when the server will take them. */
export function effectsProblem(text: string): string | null {
  const entries = JSON.parse(text) as FeatureEffectEntry[];
  const issue = checkDraft("adversary", entries).issues[0];
  if (issue === undefined) return null;
  const at = /^\[(\d+)\]\.?/.exec(issue.path);
  const entry = at ? entries[Number(at[1])] : undefined;
  if (!at || !entry) return `The effects: ${issue.message}`;
  return `The effect of ${String(entry.feature)}: ${fixMessage(entry, { ...issue, path: issue.path.slice(at[0].length) })}`;
}

/** Effects whose feature is gone (renamed or removed where effects are not shown): each goes to a feature without one, or away. */
export function OrphanEffects({ features, links, onChange }: { features: readonly CustomFeature[]; links: readonly LinkedEffect[]; onChange: (links: LinkedEffect[]) => void }) {
  const locked = useLocked();
  const orphans = links.filter((link) => link.feature === null);
  if (orphans.length === 0) return null;
  const free = features.flatMap((feature, index) => (links.some((link) => link.feature === index) ? [] : [{ index, name: feature.name.trim() || `Feature ${index + 1}` }]));
  return (
    <View style={advStyles.paper}>
      <Text accessibilityRole="header" style={advStyles.h3}>
        Effects without a feature
      </Text>
      <Text style={advStyles.body}>These name a feature this adversary no longer has, so they never run. Give one to the feature it belongs to, or remove it.</Text>
      {orphans.map((orphan, i) => {
        const name = String(orphan.entry.feature);
        return (
          <View key={i} style={advStyles.section}>
            <Text style={advStyles.h3}>{name}</Text>
            <View style={advStyles.row}>
              {free.map((feature) => (
                <Button
                  accessibilityLabel={`Give the effect of ${name} to ${feature.name}`}
                  disabled={locked}
                  key={feature.index}
                  onPress={() => onChange(links.map((link) => (link === orphan ? { ...link, feature: feature.index } : link)))}
                  variant="outline"
                >
                  {`Give to ${feature.name}`}
                </Button>
              ))}
              <Button accessibilityLabel={`Remove the effect of ${name}`} disabled={locked} onPress={() => onChange(links.filter((link) => link !== orphan))} variant="danger">
                Remove effect
              </Button>
            </View>
          </View>
        );
      })}
    </View>
  );
}
