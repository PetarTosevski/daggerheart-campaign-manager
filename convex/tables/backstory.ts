import { defineTable } from "convex/server";
import { v } from "convex/values";

import {
  backstoryAboutValidator,
  backstoryFailureValidator,
  backstoryReservedValidator,
  backstoryRoleValidator,
  backstoryStatusValidator,
  backstorySummaryValidator,
  backstoryUsageValidator,
} from "../lib/backstory/validators";

/**
 * The backstory assistant (plan backstory-assistant, BS1). Everything belongs to one campaign and goes with its purge
 * (`convex/cleanup.ts`) and with its player's account (`convex/accountPurge.ts`). Conversations are kept until their
 * player deletes them; usage rows expire after 13 months (`convex/backstoryRetention.ts`).
 */
export const backstoryTables = {
  /** A player's conversation. Only they read it, and the GM and co-GMs while `sharedWithGm` is on. */
  backstoryConversations: defineTable({
    campaignId: v.id("campaigns"),
    userId: v.id("users"),
    /** Made from the player's own first message, or typed by them; never from a model's words. */
    title: v.string(),
    sharedWithGm: v.boolean(),
    messageCount: v.number(),
    lastAt: v.number(),
    createdAt: v.number(),
    /** The character the conversation is about (widened, optional): see `backstoryAboutValidator`. */
    about: v.optional(backstoryAboutValidator),
    /** The latest summary the player asked for (`convex/backstorySummary.ts`, BS2). */
    summary: v.optional(backstorySummaryValidator),
  })
    .index("by_user_campaign_last", ["userId", "campaignId", "lastAt"])
    .index("by_campaign_shared_last", ["campaignId", "sharedWithGm", "lastAt"])
    .index("by_user_campaign_summary", ["userId", "campaignId", "summary.status"]),

  /** Messages of a conversation; `userId` is its player, on replies too. Assistant rows are patched while they stream. */
  backstoryMessages: defineTable({
    conversationId: v.id("backstoryConversations"),
    campaignId: v.id("campaigns"),
    userId: v.id("users"),
    role: backstoryRoleValidator,
    status: backstoryStatusValidator,
    text: v.string(),
    errorCode: v.optional(backstoryFailureValidator),
    usage: v.optional(backstoryUsageValidator),
    model: v.optional(v.string()),
    reserved: v.optional(backstoryReservedValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_conversation", ["conversationId"])
    .index("by_user_campaign_status", ["userId", "campaignId", "status"])
    .index("by_campaign", ["campaignId"])
    .index("by_status_updated", ["status", "updatedAt"]),

  /**
   * What the checker wants the GM to know about a player's story. It may hold GM secrets: only the GM and co-GMs ever
   * read this table. `conversationId` may name a conversation its player has deleted since.
   */
  backstoryFlags: defineTable({
    campaignId: v.id("campaigns"),
    conversationId: v.id("backstoryConversations"),
    /** The player the flag is about. */
    userId: v.id("users"),
    text: v.string(),
    createdAt: v.number(),
    dismissedAt: v.optional(v.number()),
  })
    .index("by_campaign_dismissed", ["campaignId", "dismissedAt"])
    .index("by_dismissed", ["dismissedAt"])
    .index("by_user", ["userId"]),

  /** Messages and real cost per person, UTC day ("YYYY-MM-DD") and campaign. The daily limit sums a person's day. */
  backstoryUsage: defineTable({
    userId: v.id("users"),
    campaignId: v.id("campaigns"),
    day: v.string(),
    messages: v.number(),
    /** US dollars x 1,000,000. */
    costMicros: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user_day_campaign", ["userId", "day", "campaignId"])
    .index("by_campaign", ["campaignId"])
    .index("by_updated", ["updatedAt"]),
};
