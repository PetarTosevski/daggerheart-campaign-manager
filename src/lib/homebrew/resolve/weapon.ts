// Resolver leaf: weapons (plan homebrew, architecture 5). The overlay first, then the SRD equipment lists
// (src/lib/srd/equipment-index.ts, the light leaf derived.ts already reads).

import { getWeapon } from "../../srd/equipment-index";
import type { Weapon } from "../../srd/types";
import { markOf, type HomebrewOverlay } from "../overlay";
import type { HomebrewMark } from "../types";

/** A weapon as the campaign has it; `homebrew` is set when the campaign's row answers. */
export type ResolvedWeapon = Weapon & { homebrew?: HomebrewMark };

/** The weapon `id` means in this campaign: a replacing or beside row (under the asked id), else the SRD weapon. */
export function resolveWeapon(overlay: HomebrewOverlay, id: string): ResolvedWeapon | undefined {
  const row = overlay.weapons.get(id);
  if (row === undefined) return getWeapon(id);
  const original = row.basedOn === undefined ? undefined : getWeapon(row.basedOn);
  return {
    id,
    name: row.name,
    slot: row.slot,
    category: row.category,
    tier: row.tier,
    trait: row.trait,
    range: row.range,
    damage: row.damage,
    damageType: row.damageType,
    burden: row.burden,
    feature: row.feature,
    source: original?.source ?? "core",
    ...(original?.classId === undefined ? {} : { classId: original.classId }),
    homebrew: markOf(row),
  };
}
