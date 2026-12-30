import { ConvexError } from "convex/values";

import { BACKSTORY_LIMITS } from "@/lib/backstory/limits";
import { errorMessage } from "@/lib/convex-errors";
import { backstoryMessages } from "@/lib/errors/backstory";

import type { Id } from "../../../convex/_generated/dataModel";
import { BUDGET_REACHED } from "./copy";

/** Pure helpers of the Backstory page (plan backstory-assistant, BS3). */

export const MESSAGE_MAX = BACKSTORY_LIMITS.message;
/** The character count shows from here on, near the limit. */
const COUNTER_FROM = MESSAGE_MAX - 150;
/** `backstory.access` answers this many for the app owner, who has no daily limit. */
const NO_LIMIT = 9999;

export type Access = { available: boolean; canAsk: boolean; remaining: number; budgetReached: boolean };

/** Why no message can be sent, or null. The budget comes last: a person's own limit is the nearer reason. */
export function disabledReason(access: Access | undefined): string | null {
  if (access === undefined || access.canAsk) return null;
  if (!access.available) return backstoryMessages.BACKSTORY_UNAVAILABLE;
  if (access.remaining <= 0) return backstoryMessages.BACKSTORY_DAILY_LIMIT;
  if (access.budgetReached) return BUDGET_REACHED;
  return null;
}

/** "3 messages left today", or null while loading and for the app owner. */
export function messagesLeft(access: Access | undefined): string | null {
  if (access === undefined || !access.available || access.remaining >= NO_LIMIT) return null;
  const left = Math.max(0, access.remaining);
  return `${left} ${left === 1 ? "message" : "messages"} left today`;
}

/** "1,400 / 1,500" near the limit, else null. */
export function counterText(length: number): string | null {
  return length >= COUNTER_FROM ? `${length.toLocaleString("en-US")} / ${MESSAGE_MAX.toLocaleString("en-US")}` : null;
}

function codeOf(error: unknown): string | null {
  if (!(error instanceof ConvexError)) return null;
  const code = (error.data as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}

/** What a refused message or summary says; `full` offers a new conversation. */
export function sendFailure(error: unknown): { text: string; full: boolean } {
  const code = codeOf(error);
  return { text: code === "LOREKEEPER_CAP_DEPLOYMENT" ? BUDGET_REACHED : errorMessage(error), full: code === "BACKSTORY_CONVERSATION_FULL" };
}

/** The text of a stored error code (a failed reply or summary). */
export function storedErrorText(code: string | undefined): string {
  return errorMessage(new ConvexError({ code: code ?? "BACKSTORY_FAILED" }));
}

/** The saved page in the Notes tab of the journal. */
export function journalPageHref(campaignId: string, pageId: string): string {
  return `/campaigns/${campaignId}/journal?tab=notes&page=${pageId}`;
}

/** "30 Dec". */
export function shortDate(at: number): string {
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** "30 Dec, 14:05". */
export function shortDateTime(at: number): string {
  return new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const LOCAL = "optimistic-";

/** A placeholder id for a row the server has not written yet (never sent back to it). */
export function localMessageId(label: string): Id<"backstoryMessages"> {
  return `${LOCAL}${label}` as Id<"backstoryMessages">;
}

export function isLocalMessage(id: string): boolean {
  return id.startsWith(LOCAL);
}
