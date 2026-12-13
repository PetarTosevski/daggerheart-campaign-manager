// Resolver leaf: feature effects (plan homebrew, architecture 5). The overlay first, then the SRD feature effect
// registry. Imports only the feature effect tables.

import { parseFeatureId } from "../../domain/feature-effects/ids";
import type { FeatureEffect } from "../../domain/feature-effects/types";
import { featureEffect } from "../../srd/feature-effects";
import type { HomebrewOverlay } from "../overlay";
import { entryEffectsOf } from "./effects";

/**
 * The effect entry of feature `id` in this campaign. A campaign row answers with its own effects (under the asked id,
 * its source and owner read from the id), or with none when it has no effect data or its text does not read.
 */
export function resolveFeatureEffect(overlay: HomebrewOverlay, id: string): FeatureEffect | undefined {
  const row = overlay.features.get(id);
  if (row === undefined) return featureEffect(id);
  const entry = entryEffectsOf(row);
  const parts = parseFeatureId(id);
  if (entry === null || parts === null) return undefined;
  return { ...entry, featureId: id, source: parts.source, owner: parts.owner } as unknown as FeatureEffect;
}
