import { v, type Infer } from "convex/values";

import { resolveTableSettings } from "../src/lib/config/campaign-settings";
import { adminMessages } from "../src/lib/errors/admin";
import { appError } from "../src/lib/errors/app-error";
import { campaignMessages } from "../src/lib/errors/campaigns";
import { frameHasMechanic } from "../src/lib/frames/index";
import { isCampaignOptionId, optionsFor, resolveOptions } from "../src/lib/frames/options";
import { campaignNameKey, createCampaignSchema, startingLevel } from "../src/lib/validation/campaigns";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { normalizeEmail } from "./lib/allowlist";
import { readAppConfig } from "./lib/appConfig";
import { liveCounts, syncLiveCounters } from "./lib/campaignCounters";
import { playersSeeHands } from "./lib/handSharing";
import { hasPlayerHomebrew } from "./lib/homebrew";
import { seedCodex } from "./lib/codex";
import { campaignFearState } from "./lib/fear";
import {
  campaignMutation,
  campaignQuery,
  creatorMutation,
  gmMutation,
  keyedUserMutation,
  maybeUserQuery,
  userMutation,
  userQuery,
} from "./lib/functions";
import { atLeast, campaignAccess, inviteEmail, permissionFor, type CampaignPermission } from "./lib/permissions";
import { assertRulesUnlocked } from "./lib/ruleModes";
import {
  campaignSummaryValidator,
  customFrameValidator,
  frameIdValidator,
  tomeChapterValidator,
} from "./lib/validators/campaigns";
import { refuseAtPlayersCap } from "./members";
import { settingsRow } from "./lib/settingsRow";
import { timeOfDayValidator } from "./tables/campaigns";
import { campaignLight } from "./lib/campaignLight";
import { fearValueValidator, seesFear } from "./lib/fearVisibility";

// Moved to ./lib/fearVisibility (dcm-uh6r: importing them from this entry module loaded all of it); callers may keep
// importing them from here.
export { fearValueValidator, seesFear };

/**
 * What `get` returns: the campaign summary without GM Fear (PF7). Fear changes on every click, and the whole campaign
 * page reads `get`; Fear has its own query (`fear` below), so a Fear click re-sends only that.
 */
const summaryValidator = campaignSummaryValidator.omit("fear").extend({
  /**
   * The caller created the campaign (config G1). `role` is "gm" for the creator and every co-GM, so every GM screen
   * works for a co-GM unchanged; what only the creator may do (delete, archive, co-GMs) keys on this.
   */
  isCreator: v.boolean(),
  /**
   * The caller is the app owner reading the campaign without being in it (config AD13, Q27 b): `role` "gm" (they see
   * what the GM sees, and more: N1 changed), `isCreator` false, and every write is refused.
   */
  ownerView: v.boolean(),
});

export type CampaignSummary = Infer<typeof summaryValidator>;

/** The summary's `role`: "gm" for the creator and co-GMs (permission owner or better), "player" otherwise. */
type SummaryRole = CampaignSummary["role"];

const listItemValidator = campaignSummaryValidator.omit("fear").extend({ isCreator: v.boolean(), fear: fearValueValidator });

/**
 * What `list` returns per campaign: the summary plus its Fear, which Load Campaign shows on every card. Only the title
 * menu subscribes to `list` (never a campaign page), so a Fear click inside a campaign does not re-send it.
 */
export type CampaignListItem = Infer<typeof listItemValidator>;

/** The card's Fear: the number, or null for a caller who may not see it (R1); a co-GM's card keeps the number. */
async function withFear(ctx: QueryCtx, summary: Omit<CampaignSummary, "ownerView">, campaign: Doc<"campaigns">, permission: CampaignPermission | null): Promise<CampaignListItem> {
  if (!seesFear(campaign, permission)) return { ...summary, fear: null };
  const state = await ctx.db
    .query("campaignState")
    .withIndex("by_campaign", (q) => q.eq("campaignId", summary._id))
    .unique();
  return { ...summary, fear: state?.fear ?? 0 };
}

/** `markOpened` skips the write when the stored open is younger than this. */
export const OPEN_THROTTLE_MS = 5 * 60 * 1000;

async function summarise(ctx: QueryCtx, campaign: Doc<"campaigns">, role: SummaryRole, isCreator: boolean, lastOpenedAt: number): Promise<Omit<CampaignSummary, "ownerView">> {
  // A table's players: a handful (bounded read).
  const members = await ctx.db
    .query("campaignMembers")
    .withIndex("by_campaign_user", (q) => q.eq("campaignId", campaign._id))
    .take(100);
  return {
    _id: campaign._id,
    frameId: campaign.frameId,
    name: campaign.name,
    tier: campaign.tier,
    level: campaign.level,
    custom: campaign.custom ?? null,
    tome: campaign.tome ?? null,
    options: resolveOptions(campaign.frameId, campaign.options),
    createdAt: campaign.createdAt,
    lastOpenedAt,
    players: members.length,
    role,
    isCreator,
    settings: resolveTableSettings(campaign.tableSettings),
    archived: campaign.archivedAt !== undefined,
    hasHomebrew: hasPlayerHomebrew(campaign),
  };
}

/** When the user last opened the campaign (`campaignOpens`), or `fallback` if they have not since opens moved there. */
async function openedAt(ctx: QueryCtx, userId: Id<"users">, campaignId: Id<"campaigns">, fallback: () => number | Promise<number>) {
  const open = await ctx.db
    .query("campaignOpens")
    .withIndex("by_user_campaign", (q) => q.eq("userId", userId).eq("campaignId", campaignId))
    .unique();
  return open?.lastOpenedAt ?? (await fallback());
}

/**
 * The most campaigns Load Campaign lists. Each summary costs a few reads, so an unbounded list hit Convex's 4096-read
 * limit for an account with hundreds of campaigns (the e2e GM, 2026-10-20). Each source is read newest first.
 */
const LIST_MAX = 100;

/** Campaigns the user runs (GM) or plays in (member or invited), most recently opened first; at most `LIST_MAX`. */
export const list = userQuery({
  args: {},
  returns: v.array(listItemValidator),
  handler: async (ctx) => {
    const user = ctx.user;
    const owned = await ctx.db
      .query("campaigns")
      .withIndex("by_owner_deletedAt_lastOpened", (q) => q.eq("ownerId", user._id).eq("deletedAt", undefined))
      .order("desc")
      .take(LIST_MAX);
    const rows: { campaign: Doc<"campaigns">; isCreator: boolean; fallback: number }[] = owned.map((c) => ({
      campaign: c,
      isCreator: true,
      fallback: c.lastOpenedAt,
    }));
    // A joined or invited campaign's role comes from `permissionFor`, as in `get`: a co-GM (owner) lists as "gm" with
    // `isCreator` false, which Load Campaign badges "Co-GM" (dcm-6dtb, user 2026-11-04); everyone else as "player".
    const seen = new Set(owned.map((c) => c._id));
    const memberships = await ctx.db
      .query("campaignMembers")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .order("desc")
      .take(LIST_MAX);
    for (const m of memberships) {
      const c = await ctx.db.get("campaigns", m.campaignId);
      if (c && c.deletedAt === undefined && !seen.has(c._id)) {
        rows.push({ campaign: c, isCreator: false, fallback: m.lastOpenedAt });
        seen.add(c._id);
      }
    }
    const email = inviteEmail(user);
    if (email !== null) {
      const invites = await ctx.db
        .query("campaignInvites")
        .withIndex("by_email", (q) => q.eq("email", email))
        .order("desc")
        .take(LIST_MAX);
      for (const i of invites) {
        const c = await ctx.db.get("campaigns", i.campaignId);
        if (c && c.deletedAt === undefined && !seen.has(c._id)) {
          rows.push({ campaign: c, isCreator: false, fallback: i.createdAt });
          seen.add(c._id);
        }
      }
    }
    const opened = await Promise.all(
      rows.map(async (r) => ({ ...r, lastOpenedAt: await openedAt(ctx, user._id, r.campaign._id, () => r.fallback) })),
    );
    opened.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
    return Promise.all(
      opened.slice(0, LIST_MAX).map(async (r) => {
        const permission = r.isCreator ? "creator" : await permissionFor(ctx, user, { type: "campaign", campaign: r.campaign }, "owner");
        const role: SummaryRole = atLeast(permission, "owner") ? "gm" : "player";
        return withFear(ctx, await summarise(ctx, r.campaign, role, r.isCreator, r.lastOpenedAt), r.campaign, permission);
      }),
    );
  },
});

/**
 * The user's pending email invite to the campaign (by their verified email, `inviteEmail`), or null. A co-GM invite
 * (`role: "coGm"`) makes the member row a co-GM when it is accepted (`markOpened`, `members.joinByCode`).
 */
export async function pendingInvite(ctx: QueryCtx, campaignId: Id<"campaigns">, user: Doc<"users">): Promise<Doc<"campaignInvites"> | null> {
  const email = inviteEmail(user);
  if (email === null) return null;
  return ctx.db
    .query("campaignInvites")
    .withIndex("by_campaign_email", (q) => q.eq("campaignId", campaignId).eq("email", email))
    .first();
}

/** Removes the user's email invites to a campaign once they are a member. */
export async function deleteInvites(ctx: MutationCtx, campaignId: Id<"campaigns">, user: Doc<"users">) {
  if (!user.email) return;
  const invites = await ctx.db
    .query("campaignInvites")
    .withIndex("by_campaign_email", (q) => q.eq("campaignId", campaignId).eq("email", normalizeEmail(user.email!)))
    .collect();
  for (const invite of invites) await ctx.db.delete("campaignInvites", invite._id);
}

/** One campaign by id (a raw URL segment), or null if it is unknown, deleted, not visible to the user, or they are signed out. */
export const get = maybeUserQuery({
  args: { campaignId: v.string() },
  returns: v.union(summaryValidator, v.null()),
  handler: async (ctx, args) => {
    const user = ctx.user;
    const campaignId = ctx.db.normalizeId("campaigns", args.campaignId);
    if (user === null || campaignId === null) return null;
    // AD13: the app owner in no role gets the read-only view (permission "owner", never "creator").
    const access = await campaignAccess(ctx, user, campaignId, "creator", { ownerView: true });
    if (access === null) return null;
    const { campaign, ownerView } = access;
    // Owner or better (the creator and every co-GM) is the GM to every screen; only the creator is `isCreator`.
    const role: SummaryRole = atLeast(access.permission, "owner") ? "gm" : "player";
    const isCreator = access.permission === "creator";
    // The owner has no open of their own (markOpened refuses them), so their view shows the campaign's creation.
    if (ownerView) return { ...(await summarise(ctx, campaign, role, false, campaign.createdAt)), ownerView };
    const lastOpenedAt = await openedAt(ctx, user._id, campaign._id, async () => {
      if (isCreator) return campaign.lastOpenedAt;
      const member = await ctx.db
        .query("campaignMembers")
        .withIndex("by_campaign_user", (q) => q.eq("campaignId", campaign._id).eq("userId", user._id))
        .unique();
      return member?.lastOpenedAt ?? campaign.createdAt;
    });
    return { ...(await summarise(ctx, campaign, role, isCreator, lastOpenedAt)), ownerView: false };
  },
});

/**
 * The campaign's GM Fear (0–12), every member. Its own small query so a Fear change re-sends only this, not the campaign
 * summary that the whole campaign page reads (PF7). null for a player while "Players see the GM's Fear" is off (R1);
 * the GM and co-GMs always get the number.
 */
export const fear = campaignQuery({
  need: "view",
  enough: "owner",
  args: {},
  returns: fearValueValidator,
  handler: async (ctx) => (seesFear(ctx.campaign, ctx.permission) ? (await campaignFearState(ctx, ctx.campaign._id)).fear : null),
});

// No 0/O/1/I/L so codes read clearly aloud and on paper.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

function newJoinCode(): string {
  // Rejection sampling keeps every character equally likely (256 % 31 ≠ 0).
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let code = "";
  const byte = new Uint8Array(1);
  while (code.length < CODE_LENGTH) {
    crypto.getRandomValues(byte);
    if (byte[0] < limit) code += CODE_ALPHABET[byte[0] % CODE_ALPHABET.length];
  }
  return code;
}

/** A join code no campaign uses yet. */
export async function freshJoinCode(ctx: QueryCtx): Promise<string> {
  let code = newJoinCode();
  while (await ctx.db.query("campaigns").withIndex("by_joinCode", (q) => q.eq("joinCode", code)).first()) {
    code = newJoinCode();
  }
  return code;
}

/** The owner's live campaign with this name key, if any (names are unique per GM among live campaigns). */
function liveNamesake(ctx: QueryCtx, ownerId: Id<"users">, nameKey: string) {
  return ctx.db
    .query("campaigns")
    .withIndex("by_owner_deletedAt_nameKey", (q) => q.eq("ownerId", ownerId).eq("deletedAt", undefined).eq("nameKey", nameKey))
    .first();
}

/**
 * The campaign caps (config AD5a, Q19 a, Q9 a): refuses one more live, non-archived campaign for this GM past
 * `campaignsPerGm` (CAP_CAMPAIGNS_PER_GM) or in the app past `campaignsApp` (CAP_CAMPAIGNS_APP). Archived and deleted
 * campaigns don't count; the app owner is capped too. Reads the live-campaign counters (dcm-8hs6,
 * `lib/campaignCounters.ts`): two rows, which sit in the read set, so two concurrent creates past the cap conflict and
 * retry (OCC). Not backfilled yet (no GM row, or no complete app row): that count is one indexed read of at most `cap`
 * campaigns, as before the counters.
 * Called by `create`, `restore` and `campaignSettings.unarchive` before a campaign becomes live and not archived.
 */
export async function assertCampaignCaps(ctx: QueryCtx, ownerId: Id<"users">): Promise<void> {
  const { caps } = await readAppConfig(ctx);
  const counts = await liveCounts(ctx, ownerId);
  const mine =
    counts.gm ??
    (
      await ctx.db
        .query("campaigns")
        .withIndex("by_owner_deletedAt_archivedAt", (q) =>
          q.eq("ownerId", ownerId).eq("deletedAt", undefined).eq("archivedAt", undefined),
        )
        .take(caps.campaignsPerGm)
    ).length;
  if (mine >= caps.campaignsPerGm) {
    throw appError("CAP_CAMPAIGNS_PER_GM", adminMessages.CAP_CAMPAIGNS_PER_GM);
  }
  const all =
    counts.app ??
    (
      await ctx.db
        .query("campaigns")
        .withIndex("by_deletedAt_archivedAt", (q) => q.eq("deletedAt", undefined).eq("archivedAt", undefined))
        .take(caps.campaignsApp)
    ).length;
  if (all >= caps.campaignsApp) throw appError("CAP_CAMPAIGNS_APP", adminMessages.CAP_CAMPAIGNS_APP);
}

/**
 * Creates a campaign with its Fear state, campaign time (if the frame has
 * it), join code and the frame's starting characters (all secret). Rate-limited per user. Refused past the campaign
 * caps (AD5a, `assertCampaignCaps`).
 */
export const create = keyedUserMutation({
  rateLimit: "createCampaign",
  args: {
    frameId: frameIdValidator,
    name: v.string(),
    custom: v.optional(customFrameValidator),
  },
  returns: v.object({ campaignId: v.id("campaigns") }),
  handler: async (ctx, raw) => {
    const input = createCampaignSchema.parse(raw);
    const user = ctx.user;
    return ctx.once("campaign_create", input, async () => {
      const nameKey = campaignNameKey(input.name);
      if ((await liveNamesake(ctx, user._id, nameKey)) !== null) {
        throw appError("NAME_TAKEN", campaignMessages.NAME_TAKEN);
      }
      await assertCampaignCaps(ctx, user._id);
      const tier = input.custom?.startingTier ?? 1;
      const now = Date.now();
      // XS1: the GM's Expansions setting, when set, decides Hope & Fear for frames that offer it.
      const hopeAndFear = (await settingsRow(ctx, user))?.expansions?.hopeAndFear;
      const offersHopeAndFear = optionsFor(input.frameId).some((o) => o.id === "hopeAndFear");
      const campaignId = await ctx.db.insert("campaigns", {
        ownerId: user._id,
        frameId: input.frameId,
        name: input.name,
        nameKey,
        tier,
        level: startingLevel(tier),
        custom: input.custom,
        createdAt: now,
        lastOpenedAt: now,
        joinCode: await freshJoinCode(ctx),
        ...(hopeAndFear !== undefined && offersHopeAndFear ? { options: { hopeAndFear } } : {}),
      });
      await syncLiveCounters(ctx, null, { ownerId: user._id, deletedAt: undefined, archivedAt: undefined });
      await ctx.db.insert("campaignState", { campaignId, fear: 0 });
      if (frameHasMechanic(input.frameId, "campaignTime")) {
        await ctx.db.insert("campaignTime", { campaignId, week: 1, cycle: "DAY", cycleDay: 1 });
      }
      await seedCodex(ctx, campaignId, input.frameId);
      return { campaignId };
    });
  },
});

/**
 * Records that the user opened the campaign (drives "Continue" and the list
 * order) in `campaignOpens`, at most once per `OPEN_THROTTLE_MS`; it never
 * writes the campaign document. For an invited player, opening the campaign
 * accepts the invite: it becomes a member row.
 */
export const markOpened = campaignMutation({
  need: "view",
  enough: "owner",
  // Opening an archived campaign still records the open (and accepts an invite): it changes nothing in the campaign.
  archived: "allow",
  // Read-only mode (AD10, Q31 a): opening a campaign still records.
  readOnly: "allow",
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const { user, campaign } = ctx;
    const now = Date.now();
    if (ctx.permission !== "owner") {
      const member = await ctx.db
        .query("campaignMembers")
        .withIndex("by_campaign_user", (q) => q.eq("campaignId", campaign._id).eq("userId", user._id))
        .unique();
      const invite = member === null ? await pendingInvite(ctx, campaign._id, user) : null;
      if (invite !== null) {
        await refuseAtPlayersCap(ctx, campaign._id); // AD5b: CAP_PLAYERS past the players cap.
        // Q8 b: an invite the creator sent as co-GM makes them a co-GM now, on acceptance, not before.
        await ctx.db.insert("campaignMembers", {
          campaignId: campaign._id,
          userId: user._id,
          joinedAt: now,
          lastOpenedAt: now,
          ...(invite.role === undefined ? {} : { role: invite.role }),
        });
        await deleteInvites(ctx, campaign._id, user);
      }
    }
    const open = await ctx.db
      .query("campaignOpens")
      .withIndex("by_user_campaign", (q) => q.eq("userId", user._id).eq("campaignId", campaign._id))
      .unique();
    if (open === null) {
      await ctx.db.insert("campaignOpens", { userId: user._id, campaignId: campaign._id, lastOpenedAt: now });
    } else if (now - open.lastOpenedAt >= OPEN_THROTTLE_MS) {
      await ctx.db.patch("campaignOpens", open._id, { lastOpenedAt: now });
    }
    return null;
  },
});

/**
 * Deletes a campaign (its creator only, config G1 Q7 a; a co-GM is FORBIDDEN). Recoverable with `restore` until the
 * purge. Allowed on an archived campaign: deleting is not an edit of its content.
 */
export const remove = creatorMutation({
  archived: "allow",
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const deletedAt = Date.now();
    await ctx.db.patch("campaigns", ctx.campaign._id, { deletedAt });
    await syncLiveCounters(ctx, ctx.campaign, { ...ctx.campaign, deletedAt });
    return null;
  },
});

/**
 * Undoes `remove` (its creator only), within the campaign caps unless it is archived (AD5a). Not a campaign wrapper, because those treat a
 * deleted campaign as missing; a deleted campaign is `NOT_FOUND` to anyone
 * who does not own it.
 */
export const restore = userMutation({
  args: { campaignId: v.id("campaigns") },
  returns: v.null(),
  handler: async (ctx, { campaignId }) => {
    const campaign = await ctx.db.get("campaigns", campaignId);
    if (campaign === null) throw appError("NOT_FOUND");
    const permission = await permissionFor(ctx, ctx.user, { type: "campaign", campaign }, "creator");
    // Creator only (Q7 a): a deleted campaign is NOT_FOUND to everyone else, co-GMs included.
    const creator = atLeast(permission, "creator");
    if (permission === null || (campaign.deletedAt !== undefined && !creator)) throw appError("NOT_FOUND");
    if (!creator) throw appError("FORBIDDEN");
    if (campaign.deletedAt === undefined) return null;
    // Being deleted permanently: part of its data may already be gone, so it can't come back.
    if (campaign.deletedAt === PURGE_REQUESTED_AT) throw appError("NOT_FOUND");
    if ((await liveNamesake(ctx, campaign.ownerId, campaign.nameKey)) !== null) {
      throw appError("NAME_TAKEN", "Another campaign now uses that name.");
    }
    // AD5a: an archived campaign comes back archived and doesn't count toward the caps (unarchive checks them).
    if (campaign.archivedAt === undefined) await assertCampaignCaps(ctx, campaign.ownerId);
    await ctx.db.patch("campaigns", campaign._id, { deletedAt: undefined });
    await syncLiveCounters(ctx, campaign, { ...campaign, deletedAt: undefined });
    return null;
  },
});

/**
 * The `deletedAt` that marks a campaign its GM asked to delete permanently (`purge`). It is older than any real
 * deletion, so `internal.cleanup.purgeCampaign` (which purges only campaigns deleted more than `PURGE_AFTER_MS` ago)
 * accepts it, and `listDeleted` and `restore` treat the campaign as gone at once.
 */
export const PURGE_REQUESTED_AT = 1;

/** The most deleted campaigns Load Campaign lists. */
const DELETED_LIST_MAX = 50;

const deletedCampaignValidator = v.object({
  _id: v.id("campaigns"),
  name: v.string(),
  frameId: frameIdValidator,
  createdAt: v.number(),
  deletedAt: v.number(),
});

export type DeletedCampaign = Infer<typeof deletedCampaignValidator>;

/** The caller's own deleted campaigns (restorable or deletable for good), most recently deleted first; at most 50. */
export const listDeleted = userQuery({
  args: {},
  returns: v.array(deletedCampaignValidator),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("campaigns")
      .withIndex("by_owner_deletedAt_lastOpened", (q) => q.eq("ownerId", ctx.user._id).gt("deletedAt", PURGE_REQUESTED_AT))
      .order("desc")
      .take(DELETED_LIST_MAX);
    return rows.map((c) => ({ _id: c._id, name: c.name, frameId: c.frameId, createdAt: c.createdAt, deletedAt: c.deletedAt ?? 0 }));
  },
});

/**
 * Deletes a deleted campaign for good (its creator only; bead dcm-bxp.30): marks it `PURGE_REQUESTED_AT` and schedules the
 * batched `internal.cleanup.purgeCampaign`. Like `restore`, not a campaign wrapper: a deleted campaign is `NOT_FOUND`
 * to anyone who does not own it. A live campaign is `INVALID` (delete it first); asking again while the purge runs is
 * a no-op.
 */
export const purge = userMutation({
  args: { campaignId: v.id("campaigns") },
  returns: v.null(),
  handler: async (ctx, { campaignId }) => {
    const campaign = await ctx.db.get("campaigns", campaignId);
    if (campaign === null) throw appError("NOT_FOUND");
    const permission = await permissionFor(ctx, ctx.user, { type: "campaign", campaign }, "creator");
    // Creator only (Q7 a): a deleted campaign is NOT_FOUND to everyone else, co-GMs included.
    const creator = atLeast(permission, "creator");
    if (permission === null || (campaign.deletedAt !== undefined && !creator)) throw appError("NOT_FOUND");
    if (!creator) throw appError("FORBIDDEN");
    if (campaign.deletedAt === undefined) throw appError("INVALID", "Delete the campaign before deleting it permanently.");
    if (campaign.deletedAt === PURGE_REQUESTED_AT) return null;
    await ctx.db.patch("campaigns", campaign._id, { deletedAt: PURGE_REQUESTED_AT });
    // Already deleted, so not live: a no-op for the counters, kept so every deletedAt write goes through them.
    await syncLiveCounters(ctx, campaign, { ...campaign, deletedAt: PURGE_REQUESTED_AT });
    await ctx.scheduler.runAfter(0, internal.cleanup.purgeCampaign, { campaignId: campaign._id });
    return null;
  },
});

export const TOME_TEXT_MAX = 20000;

/** Saves one chapter of a custom campaign's tome. GM only; players read it. */
export const updateTome = gmMutation({
  args: { chapter: tomeChapterValidator, text: v.string() },
  returns: v.null(),
  handler: async (ctx, { chapter, text }) => {
    const campaign = ctx.campaign;
    if (campaign.frameId !== "custom") {
      throw appError("INVALID", "Only a custom campaign has a tome you write yourself.");
    }
    if (text.length > TOME_TEXT_MAX) {
      throw appError("INVALID", `Keep each chapter under ${TOME_TEXT_MAX} characters.`);
    }
    const tome = campaign.tome ?? { overview: "", incident: "", mechanics: "" };
    await ctx.db.patch("campaigns", campaign._id, { tome: { ...tome, [chapter]: text } });
    return null;
  },
});

/**
 * Switches an optional rule for the campaign (the frame's campaign options). GM and co-GM. Locked while a session is
 * live (RULES_LOCKED; rule switches Q17 a: every switch in House rules and the Campaign Rules panel).
 */
export const setOption = gmMutation({
  args: { option: v.string(), enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { option, enabled }) => {
    const campaign = ctx.campaign;
    await assertRulesUnlocked(ctx, campaign._id);
    if (!isCampaignOptionId(option) || !optionsFor(campaign.frameId).some((o) => o.id === option)) {
      throw appError("INVALID", "That rule isn't available in this campaign.");
    }
    await ctx.db.patch("campaigns", campaign._id, { options: { ...(campaign.options ?? {}), [option]: enabled } });
    return null;
  },
});

/**
 * The GM's switch "Players can see each other's cards" (F7-H4, dcm-bxp.99.24; on by default): the campaign's typed
 * `playersSeeHands` field (F8-I1, dcm-bxp.99.27). GM only.
 */
export const setPlayersSeeHands = gmMutation({
  args: { enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { enabled }) => {
    const campaign = ctx.campaign;
    if (playersSeeHands(campaign) === enabled) return null;
    await ctx.db.patch("campaigns", campaign._id, { playersSeeHands: enabled });
    return null;
  },
});

/**
 * The campaign's time of day (dcm-bxp.54), every member: the light every map follows (`campaignLight`). In a frame
 * with campaign time (the Witherwild) the time phase decides and `phase` names it; elsewhere it is the GM's
 * Day / Dim / Night and `phase` is null. `canSet`: the caller may change it here (edit access, no campaign time).
 */
export const timeOfDay = campaignQuery({
  need: "view",
  enough: "edit",
  args: {},
  returns: v.object({
    phase: v.union(v.string(), v.null()),
    light: timeOfDayValidator,
    canSet: v.boolean(),
  }),
  handler: async (ctx) => {
    const { phase, light } = await campaignLight(ctx, ctx.campaign);
    const canSet = atLeast(ctx.permission, "edit") && !frameHasMechanic(ctx.campaign.frameId, "campaignTime");
    return { phase, light, canSet };
  },
});

/**
 * Sets the campaign's time of day (dcm-bxp.54): one shared value, set from the dashboard and the Combat Map header.
 * Edit access. Refused (INVALID) in a frame with campaign time, where the time phase decides the light.
 */
export const setTimeOfDay = campaignMutation({
  need: "edit",
  args: { timeOfDay: timeOfDayValidator },
  returns: v.null(),
  handler: async (ctx, { timeOfDay }) => {
    const campaign = ctx.campaign;
    if (frameHasMechanic(campaign.frameId, "campaignTime")) {
      throw appError("INVALID", "Campaign time sets the light in this campaign.");
    }
    if ((campaign.timeOfDay ?? "day") === timeOfDay) return null;
    await ctx.db.patch("campaigns", campaign._id, { timeOfDay });
    return null;
  },
});
