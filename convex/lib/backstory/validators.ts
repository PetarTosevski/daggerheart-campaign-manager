import { v, type Infer } from "convex/values";

/**
 * The backstory assistant's stored unions and shapes (plan backstory-assistant, BS1), shared by its tables, functions
 * and client types. The numbers are in `src/lib/backstory/limits.ts`.
 */

export const backstoryRoleValidator = v.union(v.literal("player"), v.literal("assistant"));

export const backstoryStatusValidator = v.union(
  v.literal("pending"),
  v.literal("streaming"),
  v.literal("done"),
  v.literal("error"),
  v.literal("stopped"),
);
export type BackstoryStatus = Infer<typeof backstoryStatusValidator>;

export const IN_FLIGHT = ["pending", "streaming"] as const satisfies readonly BackstoryStatus[];

/** Why a reply failed. Never any text of the failed call. */
export const backstoryFailureValidator = v.union(
  v.literal("BACKSTORY_FAILED"),
  v.literal("BACKSTORY_REFUSED"),
  v.literal("BACKSTORY_TIMEOUT"),
  v.literal("BACKSTORY_UNAVAILABLE"),
);
export type BackstoryFailure = Infer<typeof backstoryFailureValidator>;

/** Tokens and real cost of a reply, both calls together. */
export const backstoryUsageValidator = v.object({
  input: v.number(),
  output: v.number(),
  cacheRead: v.number(),
  cacheWrite: v.number(),
  costMicros: v.number(),
});

/** What is still booked for a reply on the app's monthly budget, and the periods it was booked in. */
export const backstoryReservedValidator = v.object({ micros: v.number(), day: v.string(), month: v.string() });
export type BackstoryReserved = Infer<typeof backstoryReservedValidator>;
