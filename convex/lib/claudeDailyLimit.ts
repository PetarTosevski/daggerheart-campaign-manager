/**
 * The app's shared daily cap on Claude calls that people start with a button: laying out a combat map
 * (`combatMapGenerate.generate`) and reading a photographed sheet (`photoImport.read`). Each user already has an hourly
 * limit (`RATE_LIMITS` in `functions.ts`), but sign-up is open, so only a cap over everybody bounds what the API key can
 * spend in a day. The Lorekeeper has its own caps (`convex/lib/lorekeeper`).
 *
 * One generation or one import counts as one, also when a Sprites map asks Claude for its setting first. The day runs
 * from midnight to midnight UTC. Past the cap the call fails with `CLAUDE_DAILY_LIMIT`, before anything is sent. Skipped on the
 * local e2e backend, as the other limits are (it has no API key and never calls the real API).
 */
import { DAY, RateLimiter } from "@convex-dev/rate-limiter";

import { appError } from "../../src/lib/errors/app-error";
import { components } from "../_generated/api";
import { env } from "../_generated/server";
import { fakeCodeMode } from "./authEmail";

/** How many map generations and photo imports the whole app may make in one day. The owner may change this number. */
export const CLAUDE_CALLS_PER_DAY = 200;

export const CLAUDE_DAILY_LIMITS = {
  claudeCallsDaily: { kind: "fixed window", rate: CLAUDE_CALLS_PER_DAY, period: DAY, start: 0 },
} as const;

const dailyLimiter = new RateLimiter(components.rateLimiter, CLAUDE_DAILY_LIMITS);

type LimitCtx = Parameters<RateLimiter<typeof CLAUDE_DAILY_LIMITS>["limit"]>[0];

/**
 * Spends one of today's shared Claude calls; throws `CLAUDE_DAILY_LIMIT` when none is left. Call it after the access
 * check and the caller's own limit, right before the API call.
 */
export async function enforceClaudeDailyLimit(ctx: LimitCtx): Promise<void> {
  if (fakeCodeMode(env)) return;
  const result = await dailyLimiter.limit(ctx, "claudeCallsDaily");
  if (!result.ok) throw appError("CLAUDE_DAILY_LIMIT");
}
