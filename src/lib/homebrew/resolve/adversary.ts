// Resolver leaf: adversary stat blocks (plan homebrew, architecture 5). The overlay first, then the SRD adversary list
// (src/lib/srd/adversary-lookup.ts). The GM's only: a player's overlay never holds adversaries.

import { srdAdversary } from "../../srd/adversary-lookup";
import type { AdversaryDef, Range } from "../../srd/types";
import { markOf, type HomebrewOverlay } from "../overlay";
import type { HomebrewMark } from "../types";

/** A stat block as the campaign has it; `homebrew` is set when the campaign's row answers. */
export type ResolvedAdversary = AdversaryDef & { homebrew?: HomebrewMark };

/**
 * The stat block `id` means in this campaign: a replacing or beside row (under the asked id), else the SRD entry. A
 * copy keeps its original's book, page and frame; a block made from scratch reads as core. A plain-number countdown
 * of a custom feature reads as its printed label, "Countdown (N)".
 */
export function resolveAdversary(overlay: HomebrewOverlay, id: string): ResolvedAdversary | undefined {
  const row = overlay.adversaries.get(id);
  if (row === undefined) return srdAdversary(id);
  const original = row.basedOn === undefined ? undefined : srdAdversary(row.basedOn);
  return {
    id,
    name: row.name,
    // The write path keeps a custom block's tier within 1-4 (src/lib/adversaries/custom.ts `validateCustom`).
    tier: row.tier as AdversaryDef["tier"],
    type: row.type,
    ...(row.hordePerHp === undefined ? {} : { hordePerHp: row.hordePerHp }),
    description: row.description,
    motives: row.motives,
    difficulty: row.difficulty,
    thresholds: row.thresholds,
    hp: row.hp,
    stress: row.stress,
    // The write path keeps the range one of RANGES (src/lib/adversaries/custom.ts).
    attack: { modifier: row.attack.modifier, name: row.attack.name, range: row.attack.range as Range, damage: row.attack.damage },
    experiences: row.experiences,
    features: row.features.map(({ countdown, ...f }) =>
      countdown === undefined ? f : { ...f, countdown: typeof countdown === "number" ? `Countdown (${countdown})` : countdown },
    ),
    source: original?.source ?? "core",
    ...(original?.frameId === undefined ? {} : { frameId: original.frameId }),
    ...(original?.page === undefined ? {} : { page: original.page }),
    homebrew: markOf(row),
  };
}
