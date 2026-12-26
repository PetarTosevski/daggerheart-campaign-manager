import type { AdversaryIndexEntry } from "@/lib/srd/adversary-index";
import type { AdversaryDef } from "@/lib/srd/types";

import type { Doc } from "../../../../convex/_generated/dataModel";

/**
 * An SRD entry (its index entry, or its whole stat block) as the campaign has it (plan homebrew HB16): the homebrew
 * block's name, numbers and texts under the entry's id, with the entry's book, page and frame, as the server's
 * `resolveAdversary` reads it. Not that function: it imports the whole SRD table, which stays off the route (RD4c).
 */
export function campaignVersion<T extends AdversaryIndexEntry | AdversaryDef>(entry: T, row: Doc<"customAdversaries">): T & { homebrew: true } {
  return {
    ...entry,
    name: row.name,
    // The write path keeps the tier within 1-4 and the range one of RANGES (src/lib/adversaries/custom.ts).
    tier: row.tier as AdversaryDef["tier"],
    type: row.type,
    hordePerHp: row.hordePerHp,
    description: row.description,
    motives: row.motives,
    difficulty: row.difficulty,
    thresholds: row.thresholds,
    hp: row.hp,
    stress: row.stress,
    attack: row.attack,
    experiences: row.experiences,
    features: row.features.map(({ countdown, ...f }) =>
      countdown === undefined ? f : { ...f, countdown: typeof countdown === "number" ? `Countdown (${countdown})` : countdown },
    ),
    homebrew: true,
  } as unknown as T & { homebrew: true };
}
