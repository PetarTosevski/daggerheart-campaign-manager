// Resolver leaf: adversary feature effects (plan homebrew, architecture 5). The overlay first, then the SRD adversary
// effect registry. Imports only the adversary effect tables.

import type { AdversaryFeatureEffect } from "../../domain/adversary-effects/types";
import { adversaryEffects } from "../../srd/adversary-effects";
import type { HomebrewOverlay } from "../overlay";
import { featureEffectsListOf } from "./effects";

/**
 * The effect entries of stat block `id` in this campaign (one per feature). A campaign row answers with its own (under
 * the asked id), or with none when it has no effect data or its text does not read.
 */
export function resolveAdversaryEffects(overlay: HomebrewOverlay, id: string): readonly AdversaryFeatureEffect[] {
  const row = overlay.adversaries.get(id);
  if (row === undefined) return adversaryEffects(id);
  const list = featureEffectsListOf(row);
  return list === null ? [] : list.map((e) => ({ ...e, adversaryId: id }) as unknown as AdversaryFeatureEffect);
}

/** The effect entry of one feature (by its printed name) of stat block `id` in this campaign, or undefined. */
export function resolveAdversaryFeatureEffect(overlay: HomebrewOverlay, id: string, feature: string): AdversaryFeatureEffect | undefined {
  return resolveAdversaryEffects(overlay, id).find((e) => e.feature === feature);
}
