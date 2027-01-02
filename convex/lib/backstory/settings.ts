import { BACKSTORY_DAILY_RANGE } from "../../../src/lib/admin/config";
import { DEFAULT_BACKSTORY_DAILY } from "../../../src/lib/backstory/limits";
import { resolveTableSettings } from "../../../src/lib/config/campaign-settings";
import { appError } from "../../../src/lib/errors/app-error";
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { aiOn, assertAiOn } from "../ai";
import { appConfigRow } from "../appOwner";
import { featureOn, requireFeature } from "../features";

/** The adjustable settings of the backstory assistant (plan backstory-assistant, BS2). Every reader goes through here. */

/** Whether `value` is a daily limit the app owner may set (a GM: the same, and at most the owner's). */
export function validDailyLimit(value: number): boolean {
  return Number.isInteger(value) && value >= BACKSTORY_DAILY_RANGE.min && value <= BACKSTORY_DAILY_RANGE.max;
}

/** Messages one person may send per UTC day, over all their campaigns: the app owner's number, else the default. */
export async function dailyLimit(ctx: QueryCtx): Promise<number> {
  const saved = (await appConfigRow(ctx))?.backstory?.dailyMessages;
  return saved !== undefined && validDailyLimit(saved) ? saved : DEFAULT_BACKSTORY_DAILY;
}

/** Messages one person may send per UTC day in this campaign: the GM's number, or null for no limit but the app's. */
export function campaignDailyLimit(campaign: Doc<"campaigns">): number | null {
  return resolveTableSettings(campaign.tableSettings).backstoryDaily;
}

/** Whether the checker may read the GM's private notes in this campaign. Off: no checker call and no flags. */
export async function secretsCheckOn(_ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<boolean> {
  return resolveTableSettings(campaign.tableSettings).backstorySecrets;
}

type WeaverCtx = QueryCtx & { user: Doc<"users">; campaign: Doc<"campaigns"> };

/** Whether the GM has The Weaver on in this campaign. */
function weaverInCampaign(campaign: Doc<"campaigns">): boolean {
  return resolveTableSettings(campaign.tableSettings).backstoryEnabled;
}

/** Whether The Weaver is on for the caller here: AI and The Weaver in the campaign, and the app owner's switch for them. */
export async function weaverOn(ctx: WeaverCtx): Promise<boolean> {
  return aiOn(ctx.campaign) && weaverInCampaign(ctx.campaign) && (await featureOn(ctx, ctx.user, "backstory"));
}

/** `weaverOn`, or AI_OFF / BACKSTORY_OFF / FEATURE_OFF. Every client-callable function of The Weaver calls it first. */
export async function requireWeaver(ctx: WeaverCtx): Promise<void> {
  assertAiOn(ctx.campaign);
  if (!weaverInCampaign(ctx.campaign)) throw appError("BACKSTORY_OFF");
  await requireFeature(ctx, ctx.user, "backstory");
}
