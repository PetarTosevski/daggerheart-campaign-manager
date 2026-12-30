import { v } from "convex/values";

import { DEFAULT_BACKSTORY_DAILY } from "../src/lib/backstory/limits";
import { appError } from "../src/lib/errors/app-error";
import { recordAdminChange } from "./lib/adminAudit";
import { appConfigRow } from "./lib/appOwner";
import { dailyLimit, validDailyLimit } from "./lib/backstory/settings";
import { appOwnerMutation, appOwnerQuery } from "./lib/functions";

/**
 * App admin, the backstory assistant's daily limit (plan backstory-assistant, BS2). Owner only (`appOwner*`). Its money
 * counts on the Lorekeeper's monthly budget, which `adminLorekeeper.setLimit` sets.
 */

/** The daily messages per person in force, and the default. */
export const settings = appOwnerQuery({
  args: {},
  returns: v.object({ dailyMessages: v.number(), defaultDailyMessages: v.number() }),
  handler: async (ctx) => ({ dailyMessages: await dailyLimit(ctx), defaultDailyMessages: DEFAULT_BACKSTORY_DAILY }),
});

/**
 * Sets the daily messages per person: a whole number in BACKSTORY_DAILY_RANGE (1 to 500), else INVALID. Holds from the
 * next message. Audited as `lorekeeper.set` with field "backstoryDaily"; the value already in force writes nothing.
 */
export const setDailyLimit = appOwnerMutation({
  args: { dailyMessages: v.number() },
  returns: v.null(),
  handler: async (ctx, { dailyMessages }) => {
    if (!validDailyLimit(dailyMessages)) throw appError("INVALID");
    const before = await dailyLimit(ctx);
    if (dailyMessages === before) return null;
    const row = await appConfigRow(ctx);
    const saved = { backstory: { ...row?.backstory, dailyMessages }, updatedAt: Date.now() };
    if (row === null) await ctx.db.insert("appConfig", { key: "app", ...saved });
    else await ctx.db.patch("appConfig", row._id, saved);
    await recordAdminChange(ctx, ctx.user._id, { action: "lorekeeper.set", field: "backstoryDaily", from: before, to: dailyMessages });
    return null;
  },
});
