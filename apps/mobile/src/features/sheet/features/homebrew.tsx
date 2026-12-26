import { useMemo } from "react";

import { builtInOff } from "../../../../../../src/lib/domain/class-features/built-in-off";
import { owned } from "../../../../../../src/lib/domain/feature-effects/owned";
import { isEmptyOverlay } from "../../../../../../src/lib/homebrew/overlay";
import { useHomebrewOverlay } from "../../../shell/campaign-provider";
import { homebrewTag } from "../catalog";
import type { SheetSlotProps } from "../contract";
import { parseFeatureSheet } from "./parse-sheet";
import { FeatureNote, FeatureRow, FeatureSection } from "./ui";

/**
 * The homebrew features this character holds, as the campaign has them now (plan homebrew HB19): the copies that take a
 * book feature's place, the features the GM gave, and those of equipped homebrew weapons and armor (`owned`). Nothing
 * in a campaign without homebrew. A built-in feature with steps of its own lost its button above (HB17): the phone has
 * no feature drawer to run the new steps, so the row says where they run. A feature that a given one takes the place of
 * (HB12b) is named with the one that replaces it ("Nimble · Replaced by Tide Reader"), as on the website's cards.
 */
export function HomebrewFeaturesSection({ character, hopeAndFear }: Pick<SheetSlotProps, "character" | "hopeAndFear">) {
  const overlay = useHomebrewOverlay();
  const { homebrew, replaced } = useMemo(() => {
    const parsed = isEmptyOverlay(overlay) ? null : parseFeatureSheet(character.sheet);
    if (parsed === null) return { homebrew: [], replaced: [] };
    const scope = { hopeAndFear, overlay };
    const held = owned(parsed, scope);
    const names = new Map(held.map((feature) => [feature.featureId, feature.name]));
    // What the character would hold without the pairs, and which given feature took its place.
    const pairs = parsed.homebrewReplaces ?? [];
    const before = pairs.length === 0 ? [] : owned({ ...parsed, homebrewReplaces: undefined }, scope);
    const replaced = before.flatMap((feature) => {
      const pair = names.has(feature.featureId) ? undefined : pairs.find((p) => p.replaced === feature.featureId && names.has(p.given));
      return pair ? [{ featureId: feature.featureId, title: `${feature.name} · Replaced by ${names.get(pair.given)}` }] : [];
    });
    return { homebrew: held.filter((feature) => feature.homebrew !== undefined), replaced };
  }, [character.sheet, hopeAndFear, overlay]);
  if (homebrew.length === 0) return null;
  return (
    <FeatureSection testID="homebrew-features" title="Homebrew features">
      {homebrew.map((feature) => (
        <FeatureRow key={feature.featureId} text={feature.text} title={`${feature.name}${homebrewTag(feature)}`}>
          {builtInOff(overlay, feature.featureId) ? (
            <FeatureNote>This campaign gave it its own steps: use it from the Combat Map on the website.</FeatureNote>
          ) : null}
        </FeatureRow>
      ))}
      {replaced.map((feature) => (
        <FeatureRow key={feature.featureId} title={feature.title} />
      ))}
    </FeatureSection>
  );
}
