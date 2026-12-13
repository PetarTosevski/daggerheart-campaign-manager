import { ConvexError, v, type Infer } from "convex/values";

import type { AppError, AppErrorCode } from "../src/lib/errors/app-error";
import { modelForPass } from "../src/lib/lorekeeper/flow";
import { costMicros, DEFAULT_MAX_TOKENS, SHORT_MAX_TOKENS } from "../src/lib/lorekeeper/pricing";
import { parseRuleMatch, ruleMatchBody, validRuleMatch } from "../src/lib/lorekeeper/rule-match";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { ClaudeFailure, lorekeeperAvailable, messagesStream, modelFor, SONNET } from "./lib/claude";
import { reserve, settle } from "./lib/lorekeeper/caps";
import { frameIdValidator } from "./lib/validators/campaigns";
import { reservationValidator, ruleMatchValidator } from "./lib/validators/lorekeeper";

/**
 * The Lorekeeper suggests a rule switch for a ruling (plan config-close CF2, dcm-jh6d.74). `lorekeeperRulings.pin` and
 * `update` (a changed text) schedule `run` after the ruling is saved, so saving never waits for it or fails with it.
 *
 * `run`: `start` books the ask like a question of the GM who saved the ruling (daily questions, campaign and monthly
 * budget, `caps.reserve`) or ends it silently (Lorekeeper off, a cap reached, the ruling gone or edited again); one
 * model call with the Lorekeeper's client and model; `finish` settles the real cost and stores a match the registry
 * has. Any failure stores nothing.
 *
 * The reservation has no row of its own: `start` also schedules `release`, which gives the booked worst case back if
 * the run dies; `finish` cancels it.
 */

/** After this the run is taken for dead (the model call itself ends after CLAUDE_TIMEOUT_MS, 2 minutes). */
export const RELEASE_MS = 5 * 60 * 1000;

/** The refusals of `caps.reserve`: the ask is skipped without a word. */
const CAP_CODES: ReadonlySet<AppErrorCode> = new Set<AppErrorCode>([
  "LOREKEEPER_CAP_USER",
  "LOREKEEPER_CAP_CAMPAIGN",
  "LOREKEEPER_CAP_DEPLOYMENT",
  "LOREKEEPER_PAUSED",
]);

const bookingValidator = v.object({
  userId: v.id("users"),
  campaignId: v.id("campaigns"),
  reserved: reservationValidator,
});
type Booking = Infer<typeof bookingValidator>;

const startValidator = v.object({
  frameId: frameIdValidator,
  title: v.string(),
  booking: bookingValidator,
  releaseId: v.id("_scheduled_functions"),
});
type Start = Infer<typeof startValidator>;

async function settleBooking(ctx: MutationCtx, { userId, campaignId, reserved }: Booking, reservedMicros: number, actualMicros: number) {
  await settle(ctx, { userId, campaignId, day: reserved.day, month: reserved.month }, reservedMicros, actualMicros);
}

/** Books the ask and returns what the model call needs; null = skip it. `text` is the text that was saved. */
export const start = internalMutation({
  args: { rulingId: v.id("lorekeeperRulings"), userId: v.id("users"), text: v.string() },
  returns: v.union(startValidator, v.null()),
  handler: async (ctx, { rulingId, userId, text }): Promise<Start | null> => {
    const ruling = await ctx.db.get("lorekeeperRulings", rulingId);
    if (ruling === null || ruling.text !== text || !lorekeeperAvailable()) return null;
    const [user, campaign] = await Promise.all([ctx.db.get("users", userId), ctx.db.get("campaigns", ruling.campaignId)]);
    if (user === null || campaign === null || campaign.deletedAt !== undefined || campaign.archivedAt !== undefined) return null;
    let reserved: Booking["reserved"];
    try {
      reserved = await reserve(ctx, user, campaign, modelForPass("primary", modelFor("answer")), Date.now());
    } catch (error) {
      // `reserve` checks every cap before its first write, so nothing is booked here.
      if (error instanceof ConvexError && CAP_CODES.has((error.data as AppError).code)) return null;
      throw error;
    }
    const booking: Booking = { userId, campaignId: campaign._id, reserved };
    const releaseId = await ctx.scheduler.runAfter(RELEASE_MS, internal.lorekeeperRuleMatch.release, { booking });
    return { frameId: campaign.frameId, title: ruling.title, booking, releaseId };
  },
});

/** Gives back the reservation of a run that never finished. */
export const release = internalMutation({
  args: { booking: bookingValidator },
  returns: v.null(),
  handler: async (ctx, { booking }) => {
    await settleBooking(ctx, booking, booking.reserved.micros, 0);
    return null;
  },
});

/** Settles the real cost and stores the match, unless the ruling is gone or its text changed meanwhile. */
export const finish = internalMutation({
  args: {
    rulingId: v.id("lorekeeperRulings"),
    text: v.string(),
    booking: bookingValidator,
    releaseId: v.id("_scheduled_functions"),
    actualMicros: v.number(),
    match: v.union(ruleMatchValidator, v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { rulingId, text, booking, releaseId, actualMicros, match }) => {
    const job = await ctx.db.system.get("_scheduled_functions", releaseId);
    const open = job !== null && job.state.kind === "pending";
    if (open) await ctx.scheduler.cancel(releaseId);
    await settleBooking(ctx, booking, open ? booking.reserved.micros : 0, actualMicros);
    if (match === null) return null;
    const ruling = await ctx.db.get("lorekeeperRulings", rulingId);
    const campaign = await ctx.db.get("campaigns", booking.campaignId);
    if (ruling === null || ruling.text !== text || campaign === null || validRuleMatch(match, campaign.frameId) === null) return null;
    await ctx.db.patch("lorekeeperRulings", ruling._id, { ruleSuggestion: match });
    return null;
  },
});

export const run = internalAction({
  args: { rulingId: v.id("lorekeeperRulings"), userId: v.id("users"), text: v.string() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const started: Start | null = await ctx.runMutation(internal.lorekeeperRuleMatch.start, args);
    if (started === null) return null;
    const { frameId, title, booking, releaseId } = started;
    const { rulingId, text } = args;
    // A shorter answer past the monthly limit (config AD6) is Sonnet's at half the length, as in lorekeeperRun.
    const short = booking.reserved.mode === "short";
    const model = modelForPass("primary", short ? SONNET : modelFor("answer"));
    let actualMicros = 0;
    let match: Infer<typeof ruleMatchValidator> | null = null;
    try {
      const body = ruleMatchBody(frameId, { title, text }, { model, maxTokens: short ? SHORT_MAX_TOKENS : DEFAULT_MAX_TOKENS });
      const result = await messagesStream(body, () => {}, () => {});
      actualMicros = costMicros(result.usage, result.model || model);
      match = parseRuleMatch(result.text, frameId);
    } catch (error) {
      // A failed call gives no suggestion (the client already logged the reason); its usage so far still counts.
      if (!(error instanceof ClaudeFailure)) throw error;
      actualMicros = costMicros(error.partial.usage, model);
    } finally {
      await ctx.runMutation(internal.lorekeeperRuleMatch.finish, { rulingId, text, booking, releaseId, actualMicros, match });
    }
    return null;
  },
});
