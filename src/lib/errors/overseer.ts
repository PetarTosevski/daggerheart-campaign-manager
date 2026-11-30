/**
 * Errors of the Overseer (plan `.omc/plans/overseer.yaml`: the desktop notetaker's sessions in the Journal). Contract:
 * see `actionLog.ts`; add this domain's codes here only. The HTTP routes answer with status codes, not these.
 */
export const overseerMessages = {
  /** A connection id that is not in this campaign. */
  OVERSEER_CONNECTION_NOT_FOUND: "That notetaker connection isn't there anymore.",
  /** CONNECTIONS_MAX live connections per campaign (O-D3). */
  OVERSEER_CONNECTION_LIMIT: "This campaign already has 5 notetaker connections. Revoke one first.",
  /** An Overseer session id that is not in this campaign (bad id, other campaign, deleted). */
  OVERSEER_SESSION_NOT_FOUND: "That notetaker session isn't in this campaign anymore.",
} as const satisfies Record<string, string>;
