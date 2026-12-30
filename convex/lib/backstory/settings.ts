import { DEFAULT_BACKSTORY_DAILY } from "../../../src/lib/backstory/limits";
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

/**
 * The two settings of the backstory assistant that BS2 makes adjustable (plan backstory-assistant). Every reader goes
 * through these functions, so BS2 changes only their bodies.
 */

/** Messages one person may send per UTC day, over all their campaigns. */
export async function dailyLimit(ctx: QueryCtx): Promise<number> {
  void ctx;
  return DEFAULT_BACKSTORY_DAILY;
}

/** Whether the checker may read the GM's private notes in this campaign. Off: no checker call and no flags. */
export async function secretsCheckOn(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<boolean> {
  void ctx;
  void campaign;
  return true;
}
