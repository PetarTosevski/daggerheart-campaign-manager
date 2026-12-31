import { v, type Infer } from "convex/values";

/**
 * The backstory assistant's stored unions and shapes (plan backstory-assistant, BS1), shared by its tables, functions
 * and client types. The numbers are in `src/lib/backstory/limits.ts`.
 */

/**
 * Which of the player's characters a conversation is about: the one they are creating in the wizard, or one of their
 * sheets. Absent (conversations opened from the Backstory page itself): their newest character in play, else the draft.
 */
export const backstoryAboutValidator = v.union(
  v.object({ kind: v.literal("draft") }),
  v.object({ kind: v.literal("character"), characterId: v.id("characters") }),
);
export type BackstoryAbout = Infer<typeof backstoryAboutValidator>;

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

/** Why a summary was not saved (BS2): a failed call, no ideas to list, or no room in the player's journal. */
export const summaryFailureValidator = v.union(
  ...backstoryFailureValidator.members,
  v.literal("BACKSTORY_NO_IDEAS"),
  v.literal("NOTE_PAGE_LIMIT"),
  v.literal("NOTE_JOURNAL_FULL"),
);
export type SummaryFailure = Infer<typeof summaryFailureValidator>;

/** The latest summary asked for in a conversation. `at` is when, and tells one request from the next. */
export const backstorySummaryValidator = v.object({
  status: v.union(v.literal("pending"), v.literal("done"), v.literal("error")),
  at: v.number(),
  /** With `done`: the journal page it was saved as. The player may have deleted it since. */
  pageId: v.optional(v.id("journalPages")),
  /** With `error`. */
  errorCode: v.optional(summaryFailureValidator),
});
export type BackstorySummary = Infer<typeof backstorySummaryValidator>;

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
