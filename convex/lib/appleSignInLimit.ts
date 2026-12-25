/**
 * The limits of native Sign in with Apple (dcm-gdzi.6, SW7). The caller is anonymous and the token's subject means
 * nothing until it is verified, so there are two steps:
 *
 * - `enforceAppleAttemptLimit`, before Apple's keys are fetched and the signature is checked, for every token of the
 *   right shape. It bounds the key fetches (and the checks) a flood of forged tokens can cause: `AppleKeyCache` only
 *   helps while an isolate keeps its module state, which Convex does not promise (the local backend starts every action
 *   with a fresh one), so a forged token can cost a fetch. The bucket is per client address, so somebody else's flood
 *   does not use up a real person's tries. A far larger global bucket bounds a flood from many addresses.
 * - `enforceAppleSignInLimit`, after the token is verified: one global bucket over real sign-ins, like
 *   `authSignUpGlobal` for password sign-ups (`authRateLimit.ts`). Forged tokens never reach it. (It used to be spent
 *   before the check, so 60 forged tokens locked everybody out.)
 *
 * Past a limit the call fails with `RATE_LIMITED`. Skipped on the local e2e backend, as the other auth limits are.
 */
import { HOUR, RateLimiter } from "@convex-dev/rate-limiter";

import { appError } from "../../src/lib/errors/app-error";
import { components } from "../_generated/api";
import { env, type ActionCtx } from "../_generated/server";
import { fakeCodeMode } from "./authEmail";

export const APPLE_SIGN_IN_LIMITS = {
  authAppleNativeGlobal: { kind: "token bucket", rate: 600, period: HOUR, capacity: 60 },
  authAppleAttemptAddress: { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  authAppleAttemptGlobal: { kind: "token bucket", rate: 6000, period: HOUR, capacity: 600 },
} as const;

const appleLimiter = new RateLimiter(components.rateLimiter, APPLE_SIGN_IN_LIMITS);

type LimitCtx = Parameters<RateLimiter<typeof APPLE_SIGN_IN_LIMITS>["limit"]>[0];

/**
 * The bucket key of a client address: an IPv4 address as it is, an IPv6 address by its /64 network, because one
 * connection usually gets a whole /64 and can use a new address for every call.
 */
export function addressKey(ip: string): string {
  const address = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address)?.[1];
  if (mapped !== undefined) return mapped;
  if (!address.includes(":")) return address;
  const [head = "", tail] = address.split("::");
  const groups = head === "" ? [] : head.split(":");
  if (tail !== undefined) {
    const after = tail === "" ? [] : tail.split(":");
    while (groups.length + after.length < 8) groups.push("0");
    groups.push(...after);
  }
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** Spends one try of the caller's address and one of everybody's, before a key is fetched; throws `RATE_LIMITED`. */
export async function enforceAppleAttemptLimit(ctx: LimitCtx & Pick<ActionCtx, "meta">): Promise<void> {
  if (fakeCodeMode(env)) return;
  const { ip } = await ctx.meta.getRequestMetadata();
  // An address over its own limit stops here, so it cannot use up the global bucket. Null only without an HTTP request.
  if (ip !== null && !(await appleLimiter.limit(ctx, "authAppleAttemptAddress", { key: addressKey(ip) })).ok) {
    throw appError("RATE_LIMITED");
  }
  if (!(await appleLimiter.limit(ctx, "authAppleAttemptGlobal")).ok) throw appError("RATE_LIMITED");
}

/** Spends one token of the apple-native bucket, for a verified token only; throws `RATE_LIMITED` when none is left. */
export async function enforceAppleSignInLimit(ctx: LimitCtx): Promise<void> {
  if (fakeCodeMode(env)) return;
  const result = await appleLimiter.limit(ctx, "authAppleNativeGlobal");
  if (!result.ok) throw appError("RATE_LIMITED");
}
