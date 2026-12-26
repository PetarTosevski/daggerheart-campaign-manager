"use client";

import { useQuery } from "convex/react";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

/** Whether the dock offers the Contest: the rule is on (`ruleSettings.get`) and the caller is the GM or a co-GM. */
export function useContestAllowed(campaignId: Id<"campaigns">): boolean {
  const rules = useQuery(api.ruleSettings.get, { campaignId });
  return rules?.modes.pcConflict === true && rules.canEdit;
}
