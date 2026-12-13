/**
 * Errors of campaign homebrew (plan homebrew, bead dcm-jh6d.73). Contract: see `actionLog.ts`; add this domain's codes
 * here only. Tests and the UI key on the code, never the text.
 */
export const homebrewMessages = {
  /** A write named a version that is no longer the entry's current one, or a queued prompt names a use that is gone. */
  HOMEBREW_CHANGED: "This homebrew changed since you opened it. Look again and retry.",
  /** A table already holds the most rows a campaign may keep, or the effects are over their size cap. */
  HOMEBREW_LIMIT: "This campaign has as much homebrew of this kind as it can hold.",
  /** Another live entry of the campaign already replaces this original. */
  HOMEBREW_REPLACED: "Another homebrew entry already replaces this one. Archive it or set it beside first.",
  /** The entry's key is taken in this campaign, or is not a valid key. */
  HOMEBREW_KEY_TAKEN: "That homebrew id is taken or not valid.",
  /** The original a copy names does not exist. */
  HOMEBREW_UNKNOWN: "That entry does not exist.",
} as const satisfies Record<string, string>;

export type HomebrewErrorCode = keyof typeof homebrewMessages;
