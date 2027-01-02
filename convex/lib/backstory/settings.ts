import { BACKSTORY_DAILY_RANGE } from "../../../src/lib/admin/config";
import { DEFAULT_BACKSTORY_DAILY } from "../../../src/lib/backstory/limits";
import { resolveTableSettings } from "../../../src/lib/config/campaign-settings";
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { aiOn, assertAiOn } from "../ai";
import { appConfigRow } from "../appOwner";
import { featureOn, requireFeature } from "../features";

/** The adjustable settings of the backstory assistant (plan backstory-assistant, BS2). Every reader goes through here. */

/** Whether `value` is a daily limit the app owner may set. */
export function validDailyLimit(value: number): boolean {
  return Number.isInteger(value) && value >= BACKSTORY_DAILY_RANGE.min && value <= BACKSTORY_DAILY_RANGE.max;
}

/** Messages one person may send per UTC day, over all their campaigns: the app owner's number, else the default. */
export async function dailyLimit(ctx: QueryCtx): Promise<number> {
  const saved = (await appConfigRow(ctx))?.backstory?.dailyMessages;
  return saved !== undefined && validDailyLimit(saved) ? saved : DEFAULT_BACKSTORY_DAILY;
}

/** Whether the checker may read the GM's private notes in this campaign. Off: no checker call and no flags. */
export async function secretsCheckOn(_ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<boolean> {
  return resolveTableSettings(campaign.tableSettings).backstorySecrets;
}

type WeaverCtx = QueryCtx & { user: Doc<"users">; campaign: Doc<"campaigns"> };

/** Whether The Weaver is on for the caller in this campaign: the campaign uses AI and the owner's switch is on for them. */
export async function weaverOn(ctx: WeaverCtx): Promise<boolean> {
  return aiOn(ctx.campaign) && (await featureOn(ctx, ctx.user, "backstory"));
}

/** `weaverOn`, or AI_OFF / FEATURE_OFF. Every client-callable function of The Weaver calls it first. */
export async function requireWeaver(ctx: WeaverCtx): Promise<void> {
  assertAiOn(ctx.campaign);
  await requireFeature(ctx, ctx.user, "backstory");
}
