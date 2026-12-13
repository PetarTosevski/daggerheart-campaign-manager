// Resolver leaf: armor (plan homebrew, architecture 5). The overlay first, then the SRD equipment lists
// (src/lib/srd/equipment-index.ts, the light leaf derived.ts already reads).

import { getArmor } from "../../srd/equipment-index";
import type { Armor } from "../../srd/types";
import { markOf, type HomebrewOverlay } from "../overlay";
import type { HomebrewMark } from "../types";

/** An armor as the campaign has it; `homebrew` is set when the campaign's row answers. */
export type ResolvedArmor = Armor & { homebrew?: HomebrewMark };

/** The armor `id` means in this campaign: a replacing or beside row (under the asked id), else the SRD armor. */
export function resolveArmor(overlay: HomebrewOverlay, id: string): ResolvedArmor | undefined {
  const row = overlay.armor.get(id);
  if (row === undefined) return getArmor(id);
  const original = row.basedOn === undefined ? undefined : getArmor(row.basedOn);
  return {
    id,
    name: row.name,
    tier: row.tier,
    baseThresholds: row.baseThresholds,
    baseScore: row.baseScore,
    feature: row.feature,
    source: original?.source ?? "core",
    homebrew: markOf(row),
  };
}
