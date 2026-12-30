import type { OptimisticLocalStore } from "convex/browser";
import { insertAtTop, optimisticallyUpdateValueInPaginatedQuery } from "convex/react";

import { BACKSTORY_LIMITS, NEW_CONVERSATION_TITLE } from "@/lib/backstory/limits";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { BackstoryConversationView, BackstoryMessageView } from "../../../convex/backstory";
import { localMessageId } from "./model";

/**
 * Optimistic updates of the Backstory page (CL4). Each mirrors one intent of `backstory`, `backstorySummary` or
 * `backstoryFlags`, never mutates a store object and skips a query that is not loaded.
 */

type InCampaign = { campaignId: Id<"campaigns"> };
type InConversation = InCampaign & { conversationId: Id<"backstoryConversations"> };

/** Applies `patch` to one conversation in `getConversation` and in both lists. */
function patchConversation(store: OptimisticLocalStore, { campaignId, conversationId }: InConversation, patch: (row: BackstoryConversationView) => Partial<BackstoryConversationView>) {
  const one = store.getQuery(api.backstory.getConversation, { campaignId, conversationId });
  if (one !== undefined) store.setQuery(api.backstory.getConversation, { campaignId, conversationId }, { ...one, ...patch(one) });
  const lists = store.getQuery(api.backstory.listConversations, { campaignId });
  if (lists === undefined) return;
  const apply = (rows: BackstoryConversationView[]) => rows.map((row) => (row._id === conversationId ? { ...row, ...patch(row) } : row));
  store.setQuery(api.backstory.listConversations, { campaignId }, { mine: apply(lists.mine), shared: apply(lists.shared) });
}

/** `backstory.ask`: the message and a pending reply go on top of the newest-first list; the first message names the conversation. */
export function askLocally(store: OptimisticLocalStore, args: InConversation & { message: string }, now = Date.now()): void {
  const { campaignId, conversationId } = args;
  const text = args.message.trim();
  const base = { conversationId, createdAt: now, updatedAt: now };
  const message: BackstoryMessageView = { ...base, _id: localMessageId("message"), _creationTime: now, role: "player", status: "done", text };
  const reply: BackstoryMessageView = { ...base, _id: localMessageId("reply"), _creationTime: now + 1, role: "assistant", status: "pending", text: "" };
  for (const item of [message, reply]) {
    insertAtTop({ paginatedQuery: api.backstory.listMessages, argsToMatch: { campaignId, conversationId }, localQueryStore: store, item });
  }
  patchConversation(store, args, (row) => ({
    messageCount: row.messageCount + 2,
    lastAt: now,
    ...(row.messageCount === 1 && row.title === NEW_CONVERSATION_TITLE ? { title: text.replace(/\s+/g, " ").slice(0, BACKSTORY_LIMITS.title) } : {}),
  }));
}

/** `backstory.stop`: the reply ends as stopped with the text it has. */
export function stopLocally(store: OptimisticLocalStore, args: InCampaign & { answerId: Id<"backstoryMessages"> }, conversationId: Id<"backstoryConversations">): void {
  optimisticallyUpdateValueInPaginatedQuery(store, api.backstory.listMessages, { campaignId: args.campaignId, conversationId }, (row) =>
    row._id === args.answerId && (row.status === "pending" || row.status === "streaming") ? { ...row, status: "stopped" as const } : row,
  );
}

/** `backstory.setSharedWithGm`. */
export function shareLocally(store: OptimisticLocalStore, args: InConversation & { sharedWithGm: boolean }): void {
  patchConversation(store, args, () => ({ sharedWithGm: args.sharedWithGm }));
}

/** `backstory.rename`. */
export function renameLocally(store: OptimisticLocalStore, args: InConversation & { title: string }): void {
  patchConversation(store, args, () => ({ title: args.title.replace(/\s+/g, " ").trim() }));
}

/** `backstory.removeConversation`: it leaves the list. */
export function removeLocally(store: OptimisticLocalStore, { campaignId, conversationId }: InConversation): void {
  const lists = store.getQuery(api.backstory.listConversations, { campaignId });
  if (lists === undefined) return;
  store.setQuery(api.backstory.listConversations, { campaignId }, { ...lists, mine: lists.mine.filter((row) => row._id !== conversationId) });
}

/** `backstorySummary.request`: the summary is on its way. */
export function requestSummaryLocally(store: OptimisticLocalStore, { campaignId, conversationId }: InConversation, now = Date.now()): void {
  if (store.getQuery(api.backstorySummary.status, { campaignId, conversationId }) === undefined) return;
  store.setQuery(api.backstorySummary.status, { campaignId, conversationId }, { status: "pending", at: now });
}

/** `backstoryFlags.dismiss`: the flag leaves the list and the badge. */
export function dismissLocally(store: OptimisticLocalStore, { campaignId, flagId }: InCampaign & { flagId: Id<"backstoryFlags"> }): void {
  const flags = store.getQuery(api.backstoryFlags.list, { campaignId });
  if (flags === undefined || !flags.some((flag) => flag._id === flagId)) return;
  store.setQuery(
    api.backstoryFlags.list,
    { campaignId },
    flags.filter((flag) => flag._id !== flagId),
  );
  const count = store.getQuery(api.backstoryFlags.count, { campaignId });
  if (count !== undefined) store.setQuery(api.backstoryFlags.count, { campaignId }, Math.max(0, count - 1));
}
