import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { COUNT_MAX, LISTED } from "../../convex/backstoryFlags";
import { DISMISSED_FLAG_TTL_MS } from "../../convex/backstoryRetention";
import { FAKED, stepUntil, stubModel } from "../fixtures/backstory/model";
import { buildWorld, type Role } from "./authz/world";
import { errorCode } from "./helpers";

// BS2: the GM's flag list, and the campaign switch that turns the check against the GM's private notes off.

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

async function setup() {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const conversation = (sharedWithGm: boolean) =>
    t.run((ctx) => ctx.db.insert("backstoryConversations", { campaignId, userId: w.users.player, title: "A", sharedWithGm, messageCount: 1, lastAt: 1, createdAt: 1 }));
  const flag = (conversationId: Id<"backstoryConversations">, text: string, of: { campaignId?: Id<"campaigns"> } = {}) =>
    t.run((ctx) => ctx.db.insert("backstoryFlags", { campaignId, conversationId, userId: w.users.player, text, createdAt: 5, ...of }));
  const list = (who: Role = "gm") => w.as(who).query(api.backstoryFlags.list, { campaignId });
  const count = (who: Role = "gm") => w.as(who).query(api.backstoryFlags.count, { campaignId });
  const dismiss = (flagId: Id<"backstoryFlags">, who: Role = "gm") => w.as(who).mutation(api.backstoryFlags.dismiss, { campaignId, flagId });
  return { ...w, conversation, flag, list, count, dismiss };
}

describe("the GM's flags", () => {
  it("lists the open ones newest first, with the player and whether the conversation opens", async () => {
    const s = await setup();
    const shared = await s.conversation(true);
    const hidden = await s.conversation(false);
    const gone = await s.conversation(true);
    await s.t.run((ctx) => ctx.db.delete("backstoryConversations", gone));
    const first = await s.flag(shared, "One");
    await s.flag(hidden, "Two");
    await s.flag(gone, "Three");
    const rows = await s.list();
    expect(rows.map((r) => [r.text, r.sharedWithGm])).toEqual([["Three", false], ["Two", false], ["One", true]]);
    expect(rows[2]).toEqual({ _id: first, userId: s.users.player, playerName: "player-a", conversationId: shared, sharedWithGm: true, text: "One", createdAt: 5 });
    expect(await s.list("coGm")).toEqual(rows);
    expect(await s.count()).toBe(3);
  });

  it("dismissing takes one off every GM's list, once", async () => {
    const s = await setup();
    const id = await s.flag(await s.conversation(false), "One");
    await s.dismiss(id, "coGm");
    const dismissedAt = (await s.t.run((ctx) => ctx.db.get("backstoryFlags", id)))!.dismissedAt;
    expect(dismissedAt).toEqual(expect.any(Number));
    expect(await s.list()).toEqual([]);
    expect(await s.count()).toBe(0);
    await s.dismiss(id);
    expect((await s.t.run((ctx) => ctx.db.get("backstoryFlags", id)))!.dismissedAt).toBe(dismissedAt);
  });

  it("no player reads, counts or dismisses one, not even about themselves", async () => {
    const s = await setup();
    const id = await s.flag(await s.conversation(true), "One");
    for (const who of ["player", "otherPlayer"] as const) {
      for (const call of [s.list(who), s.count(who), s.dismiss(id, who)]) expect(await code(call)).toBe("FORBIDDEN");
    }
  });

  it("another campaign's flag is not found and not listed", async () => {
    const s = await setup();
    const other = await s.t.run(async (ctx) => {
      const { _id, _creationTime, ...campaign } = (await ctx.db.get("campaigns", s.campaignId))!;
      void _id;
      void _creationTime;
      return ctx.db.insert("campaigns", { ...campaign, name: "Other", nameKey: "other" });
    });
    const id = await s.flag(await s.conversation(true), "Elsewhere", { campaignId: other });
    expect(await s.list()).toEqual([]);
    expect(await code(s.dismiss(id))).toBe("NOT_FOUND");
  });

  it("is bounded", async () => {
    const s = await setup();
    const conversationId = await s.conversation(false);
    await s.t.run(async (ctx) => {
      for (let i = 0; i < COUNT_MAX + 5; i++) await ctx.db.insert("backstoryFlags", { campaignId: s.campaignId, conversationId, userId: s.users.player, text: `${i}`, createdAt: i });
    });
    const rows = await s.list();
    expect(rows).toHaveLength(LISTED);
    expect(rows[0]!.text).toBe(`${COUNT_MAX + 4}`);
    expect(await s.count()).toBe(COUNT_MAX);
  });

  it("with the feature off: FEATURE_OFF, and a badge of 0", async () => {
    const s = await setup();
    const id = await s.flag(await s.conversation(true), "One");
    await s.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "backstory", mode: "off", changedAt: 1, changedBy: s.users.appOwner }));
    expect(await code(s.list())).toBe("FEATURE_OFF");
    expect(await code(s.dismiss(id))).toBe("FEATURE_OFF");
    expect(await s.count()).toBe(0);
  });
});

describe("old dismissed flags", () => {
  it("go 90 days after the GM dismissed them; open ones and recent ones stay", async () => {
    const s = await setup();
    const c = await s.conversation(true);
    const now = Date.now();
    await s.flag(c, "Open");
    const old = await s.flag(c, "Old");
    const recent = await s.flag(c, "Recent");
    await s.t.run(async (ctx) => {
      await ctx.db.patch("backstoryFlags", old, { dismissedAt: now - DISMISSED_FLAG_TTL_MS - 1000 });
      await ctx.db.patch("backstoryFlags", recent, { dismissedAt: now - 1000 });
    });
    await s.t.mutation(internal.backstoryRetention.expireDismissedFlags, {});
    const left = await s.t.run((ctx) => ctx.db.query("backstoryFlags").collect());
    expect(left.map((f) => f.text).sort()).toEqual(["Open", "Recent"]);
  });
});

describe("the campaign switch backstorySecrets", () => {
  let model = stubModel();
  beforeEach(() => {
    vi.useFakeTimers(FAKED);
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    model = stubModel();
    model.says("checker", '{"steer":"loss","flag":"Close to a secret."}');
    vi.stubGlobal("fetch", model.fetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ANTHROPIC_API_KEY;
    vi.unstubAllGlobals();
  });

  it("off: no checker call and no flag; on again: both", async () => {
    const s = await setup();
    const { campaignId } = s;
    const say = async () => {
      await s.as("player").mutation(api.backstory.start, { campaignId, message: "I grew up at sea." });
      await stepUntil(async () => (await s.t.run((ctx) => ctx.db.query("backstoryMessages").collect())).every((m) => m.status === "done"));
    };
    const set = (value: boolean) => s.as("gm").mutation(api.campaignSettings.set, { campaignId, change: { key: "backstorySecrets", value } });
    await set(false);
    await say();
    expect(model.calls.map((c) => c.kind)).toEqual(["talker"]);
    expect(model.calls[0]!.raw).not.toMatch(/gm_secrets|<next_direction>\\n/);
    expect(await s.list()).toEqual([]);
    await set(true);
    await say();
    expect(model.calls.map((c) => c.kind)).toEqual(["talker", "checker", "talker"]);
    expect((await s.list()).map((f) => f.text)).toEqual(["Close to a secret."]);
  });
});
