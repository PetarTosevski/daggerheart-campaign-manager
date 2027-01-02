/**
 * Errors of the backstory assistant (plan backstory-assistant, BS1). Contract: see `actionLog.ts`. The app-wide monthly
 * budget is the Lorekeeper's, so its refusal is `LOREKEEPER_CAP_DEPLOYMENT`. `BACKSTORY_FAILED`, `BACKSTORY_REFUSED`,
 * `BACKSTORY_TIMEOUT` and `BACKSTORY_UNAVAILABLE` are also stored as a reply's `errorCode`.
 */
export const backstoryMessages = {
  /** No ANTHROPIC_API_KEY on the deployment (and no e2e fake model). */
  BACKSTORY_UNAVAILABLE: "The Weaver isn't set up on this server.",
  /** The GM keeps The Weaver off in this campaign (`tableSettings.backstoryEnabled: false`). */
  BACKSTORY_OFF: "The Weaver is turned off in this campaign.",
  /** An empty message or one over 1,500 characters. */
  BACKSTORY_MESSAGE_INVALID: "Write a message of at most 1,500 characters.",
  /** An empty title or one over 80 characters. */
  BACKSTORY_TITLE_INVALID: "Give the conversation a title of at most 80 characters.",
  /** The caller already has a reply or a summary on its way in this campaign. */
  BACKSTORY_BUSY: "The Weaver is still working on your last request.",
  /** A summary of a conversation in which the player has not told any idea yet (BS2). */
  BACKSTORY_NO_IDEAS: "Tell the Weaver about your character first, then save a summary.",
  /** The daily messages per person (40 unless the app owner sets another number). */
  BACKSTORY_DAILY_LIMIT: "You've used today's messages. The Weaver is back tomorrow.",
  /** A conversation or message that is gone or that the caller may not read: the same answer for both. */
  BACKSTORY_NOT_FOUND: "That conversation isn't there anymore.",
  /** 200 messages per conversation. */
  BACKSTORY_CONVERSATION_FULL: "This conversation is full. Start a new one.",
  BACKSTORY_FAILED: "The Weaver couldn't answer just now. Try again.",
  BACKSTORY_REFUSED: "The Weaver can't answer that one. Try saying it another way.",
  BACKSTORY_TIMEOUT: "The Weaver took too long to answer. Try again.",
} as const satisfies Record<string, string>;
