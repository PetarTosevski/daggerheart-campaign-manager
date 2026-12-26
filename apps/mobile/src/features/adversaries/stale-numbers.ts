import { thresholdsLabel } from "../../../../../src/lib/adversaries/catalogue";
import { instanceStats, type StatSource } from "../../../../../src/lib/domain/encounters/instances";

import type { EncounterInstance } from "./types";

/**
 * What "Update numbers" would change on a running instance (user answer Q7 a: an edit reaches its attack and features at
 * once, its numbers only here): "Difficulty 14 → 16", …; empty when the instance has the block's numbers. The numbers
 * are the ones `encounterTracking.updateNumbers` writes (`instanceStats`); a Minion group keeps its size. Same lines as
 * the website's (src/components/adversaries/tracker/rules.ts, which the phone cannot import).
 */
export function staleNumbers({ stats, minionCount }: Pick<EncounterInstance, "stats" | "minionCount">, block: StatSource): string[] {
  const fresh = instanceStats(block, minionCount);
  const out: string[] = [];
  if (fresh.difficulty !== stats.difficulty) out.push(`Difficulty ${stats.difficulty} → ${fresh.difficulty}`);
  if (fresh.major !== stats.major || fresh.severe !== stats.severe) out.push(`Thresholds ${thresholdsLabel(stats)} → ${thresholdsLabel(fresh)}`);
  if (minionCount === undefined && fresh.hpMax !== stats.hpMax) out.push(`HP ${stats.hpMax} → ${fresh.hpMax}`);
  if (fresh.stressMax !== stats.stressMax) out.push(`Stress ${stats.stressMax} → ${fresh.stressMax}`);
  return out;
}
