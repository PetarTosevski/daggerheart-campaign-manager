import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { STALE_RUN_MS, USAGE_TTL_MS } from "../../convex/backstoryRetention";
import { WATCHDOG_MS } from "../../convex/backstoryRun";
import { messageReserveMicros } from "../../convex/lib/backstory/usage";
import { fakeEvents, SONNET } from "../../convex/lib/claude";
import { UNCAPPED_LEFT, usageDay, usageMonth } from "../../convex/lib/lorekeeper/caps";
import { checkerRequest } from "../../src/lib/backstory/checker";
import { BACKSTORY_LIMITS, DEFAULT_BACKSTORY_DAILY, NEW_CONVERSATION_TITLE } from "../../src/lib/backstory/limits";
import { OPENING_TURN, talkerRequest } from "../../src/lib/backstory/prompt";
import { costMicros, ZERO_USAGE } from "../../src/lib/lorekeeper/pricing";
import { FAKED, hangingResponse, REPLY_USAGE, stepUntil, stubModel, textReply } from "../fixtures/backstory/model";
import { sseResponse } from "../fixtures/lorekeeper/sse";
import { buildWorld, type Role } from "./authz/world";
import { errorCode } from "./helpers";

// BS1: the backstory assistant's chat, limits, access and retention. fetch is stubbed; no test reaches the API.

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));
const NOW = Date.UTC(2026, 11, 15, 12);
/** The real cost of one stubbed call. */
const CALL_COST = costMicros({ ...ZERO_USAGE, ...REPLY_USAGE }, SONNET);

let model = stubModel();

beforeEach(() => {
  vi.useFakeTimers(FAKED);
  vi.setSystemTime(NOW);
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  model = stubModel();
  vi.stubGlobal("fetch", model.fetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.ANTHROPIC_API_KEY;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup() {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const start = (who: Role = "player", args: { message?: string; sharedWithGm?: boolean } = { message: "I grew up at sea." }) =>
    w.as(who).mutation(api.backstory.start, { campaignId, ...args });
  const ask = (conversationId: Id<"backstoryConversations">, message = "Go on.", who: Role = "player") =>
    w.as(who).mutation(api.backstory.ask, { campaignId, conversationId, message });
  const get = (conversationId: Id<"backstoryConversations">, who: Role) => w.as(who).query(api.backstory.getConversation, { campaignId, conversationId });
  const read = (conversationId: Id<"backstoryConversations">, who: Role) =>
    w.as(who).query(api.backstory.listMessages, { campaignId, conversationId, paginationOpts: { numItems: 50, cursor: null } });
  const row = (id: Id<"backstoryMessages">) => t.run((ctx) => ctx.db.get("backstoryMessages", id));
  /** Runs until no reply is in flight. */
  const finish = () =>
    stepUntil(async () => (await t.run((ctx) => ctx.db.query("backstoryMessages").collect())).every((m) => m.status !== "pending" && m.status !== "streaming"));
  const usage = () => t.run((ctx) => ctx.db.query("backstoryUsage").collect());
  const lorekeeperRows = () => t.run((ctx) => ctx.db.query("lorekeeperUsage").collect());
  const setBudget = (monthlyUsd: number) =>
    t.run(async (ctx) => {
      const config = (await ctx.db.query("appConfig").first())!;
      await ctx.db.patch("appConfig", config._id, { lorekeeper: { ...config.lorekeeper, monthlyUsd } });
    });
  const access = (who: Role) => w.as(who).query(api.backstory.access, { campaignId, day: usageDay(NOW) });
  return { ...w, start, ask, get, read, row, finish, usage, lorekeeperRows, setBudget, access };
}

describe("a conversation", () => {
  it("streams the talker's reply into the row and shows neither cost, model nor booking", async () => {
    const s = await setup();
    const { conversationId, answerId } = await s.start();
    expect((await s.read(conversationId, "player")).page.map((m) => [m.role, m.status])).toEqual([["assistant", "pending"], ["player", "done"]]);
    await s.finish();
    const [reply, message] = (await s.read(conversationId, "player")).page;
    expect(reply).toEqual({ _id: answerId, _creationTime: expect.any(Number), conversationId, role: "assistant", status: "done", text: "Who raised them?", createdAt: expect.any(Number), updatedAt: expect.any(Number) });
    expect(message!.text).toBe("I grew up at sea.");
    expect(await s.get(conversationId, "player")).toMatchObject({ title: "I grew up at sea.", mine: true, sharedWithGm: false, messageCount: 2, playerName: "player-a" });
    expect(await s.row(answerId)).toMatchObject({ model: SONNET, usage: { input: 2 * REPLY_USAGE.input, output: 2 * REPLY_USAGE.output, costMicros: 2 * CALL_COST }, reserved: { micros: 0 } });
  });

  it("opens with the assistant when there is no message: no checker call, and the first message names it", async () => {
    const s = await setup();
    const { conversationId } = await s.start("player", {});
    await s.finish();
    expect(model.calls.map((c) => c.kind)).toEqual(["talker"]);
    expect(model.calls[0]!.raw).toContain(OPENING_TURN);
    expect(await s.get(conversationId, "player")).toMatchObject({ title: NEW_CONVERSATION_TITLE, messageCount: 1 });
    await s.ask(conversationId, "A  sailor\nwho fears water");
    await s.finish();
    expect(await s.get(conversationId, "player")).toMatchObject({ title: "A sailor who fears water", messageCount: 3 });
    expect(model.of("talker")[1]!.body.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("refuses empty and long messages, bad titles, a full conversation and a server without a model", async () => {
    const s = await setup();
    for (const message of ["  ", "a".repeat(BACKSTORY_LIMITS.message + 1)]) expect(await code(s.start("player", { message }))).toBe("BACKSTORY_MESSAGE_INVALID");
    const { conversationId } = await s.start();
    await s.finish();
    const rename = (title: string) => s.as("player").mutation(api.backstory.rename, { campaignId: s.campaignId, conversationId, title });
    expect(await code(rename(" "))).toBe("BACKSTORY_TITLE_INVALID");
    expect(await code(rename("a".repeat(81)))).toBe("BACKSTORY_TITLE_INVALID");
    await rename(" The  sailor ");
    expect((await s.get(conversationId, "player")).title).toBe("The sailor");
    await s.t.run((ctx) => ctx.db.patch("backstoryConversations", conversationId, { messageCount: BACKSTORY_LIMITS.messagesPerConversation - 1 }));
    expect(await code(s.ask(conversationId))).toBe("BACKSTORY_CONVERSATION_FULL");
    delete process.env.ANTHROPIC_API_KEY;
    expect(await code(s.start())).toBe("BACKSTORY_UNAVAILABLE");
    expect((await s.access("player")).available).toBe(false);
  });

  it("allows one reply in flight per person and campaign; another player is not held up", async () => {
    const s = await setup();
    const { conversationId } = await s.start();
    expect(await code(s.ask(conversationId))).toBe("BACKSTORY_BUSY");
    expect(await code(s.start())).toBe("BACKSTORY_BUSY");
    expect(await code(s.as("player").mutation(api.backstory.removeConversation, { campaignId: s.campaignId, conversationId }))).toBe("BACKSTORY_BUSY");
    expect(await code(s.start("otherPlayer"))).toBe("ok");
    expect((await s.usage()).map((u) => u.messages)).toEqual([1, 1]);
    await s.finish();
    expect(await code(s.ask(conversationId))).toBe("ok");
    await s.finish();
  });

  it("Stop keeps the text so far, aborts the stream and frees the player", async () => {
    // Real timers: convex-test follows a run's context through real timers only, and the patches come from one.
    vi.useRealTimers();
    const wait = (ok: () => Promise<boolean>) => vi.waitFor(async () => expect(await ok()).toBe(true), { timeout: 15_000, interval: 20 });
    const s = await setup();
    model.answer("talker", (init) => hangingResponse(textReply("Where was your home, and who waits there?"), init?.signal));
    const { conversationId, answerId } = await s.start();
    await wait(async () => (await s.row(answerId))!.text !== "");
    const stop = (who: Role) => s.as(who).mutation(api.backstory.stop, { campaignId: s.campaignId, answerId });
    expect(await code(stop("otherPlayer"))).toBe("BACKSTORY_NOT_FOUND");
    expect(await code(stop("gm"))).toBe("BACKSTORY_NOT_FOUND");
    await stop("player");
    await wait(async () => (await s.row(answerId))!.usage !== undefined);
    const stopped = (await s.row(answerId))!;
    expect(stopped).toMatchObject({ status: "stopped", text: "Where was your home, and who waits there?", reserved: { micros: 0 } });
    expect(stopped.errorCode).toBeUndefined();
    // Only the real usage stays booked: the checker's whole call and what the talker had streamed.
    const month = (await s.lorekeeperRows()).find((r) => r.kind === "deployment")!;
    expect(month.costMicros).toBe(stopped.usage!.costMicros);
    await stop("player");
    model.says("talker", "And then?");
    const next = await s.ask(conversationId);
    await wait(async () => (await s.row(next.answerId))!.status === "done");
  });

  it("stopped before the run starts: no model call, nothing booked", async () => {
    const s = await setup();
    const { answerId } = await s.start();
    await s.as("player").mutation(api.backstory.stop, { campaignId: s.campaignId, answerId });
    await s.finish();
    expect(model.calls).toEqual([]);
    expect(await s.row(answerId)).toMatchObject({ status: "stopped", text: "" });
    expect((await s.lorekeeperRows()).map((r) => r.costMicros)).toEqual([0]);
  });

  it("a failed, unreadable or slow checker changes nothing for the player", async () => {
    const s = await setup();
    const checkers = [
      () => new Response("down", { status: 500 }),
      () => sseResponse(textReply("I think the king is the traitor.")),
      () => sseResponse(textReply('{"steer":"loss"', "max_tokens")),
      (init: RequestInit | undefined) => hangingResponse(textReply('{"steer":"loss","flag":null}'), init?.signal),
    ];
    for (const checker of checkers) {
      model.answer("checker", checker);
      const { answerId } = await s.start();
      await s.finish();
      expect(await s.row(answerId)).toMatchObject({ status: "done", text: "Who raised them?" });
    }
    expect(JSON.stringify(model.of("talker").map((c) => c.body.messages))).not.toContain("next_direction>");
    expect(await s.t.run((ctx) => ctx.db.query("backstoryFlags").collect())).toEqual([]);
  });

  it("a failed talker ends the reply with a code; one cut at the token limit keeps its text", async () => {
    const s = await setup();
    const end = async () => {
      const { answerId } = await s.start();
      await s.finish();
      return s.row(answerId);
    };
    model.answer("talker", () => new Response("down", { status: 500 }));
    expect(await end()).toMatchObject({ status: "error", errorCode: "BACKSTORY_FAILED", text: "" });
    model.answer("talker", () => sseResponse(textReply("", "refusal")));
    expect(await end()).toMatchObject({ status: "error", errorCode: "BACKSTORY_REFUSED", text: "" });
    model.answer("talker", () => sseResponse(textReply("  ")));
    expect(await end()).toMatchObject({ status: "error", errorCode: "BACKSTORY_FAILED" });
    model.answer("talker", () => sseResponse(textReply("Who taught", "max_tokens")));
    expect(await end()).toMatchObject({ status: "done", text: "Who taught" });
  });

  it("deleting takes the messages; the GM's flags stay", async () => {
    const s = await setup();
    model.says("checker", '{"steer":"none","flag":"Knows the harbour."}');
    const { conversationId } = await s.start();
    await s.finish();
    await s.as("player").mutation(api.backstory.removeConversation, { campaignId: s.campaignId, conversationId });
    await s.finish();
    expect(await code(s.read(conversationId, "player"))).toBe("BACKSTORY_NOT_FOUND");
    expect(await s.t.run((ctx) => ctx.db.query("backstoryMessages").collect())).toEqual([]);
    expect(await s.t.run((ctx) => ctx.db.query("backstoryFlags").collect())).toMatchObject([{ text: "Knows the harbour.", conversationId }]);
  });
});

describe("who reads a conversation", () => {
  it("private: only its player; shared: the GM and co-GMs too, never another player; and back", async () => {
    const s = await setup();
    const { conversationId } = await s.start();
    await s.finish();
    const others = ["otherPlayer", "grantee", "coGm", "gm", "appOwner"] as const;
    const outcomes = async () =>
      Object.fromEntries(await Promise.all(others.map(async (who) => [who, [await code(s.get(conversationId, who)), await code(s.read(conversationId, who))]] as const)));
    const no = ["BACKSTORY_NOT_FOUND", "BACKSTORY_NOT_FOUND"];
    const yes = ["ok", "ok"];
    const listed = async (who: Role) => (await s.as(who).query(api.backstory.listConversations, { campaignId: s.campaignId })).shared.map((c) => c.playerName);
    const share = (sharedWithGm: boolean, who: Role = "player") => s.as(who).mutation(api.backstory.setSharedWithGm, { campaignId: s.campaignId, conversationId, sharedWithGm });

    expect(await outcomes()).toEqual({ otherPlayer: no, grantee: no, coGm: no, gm: no, appOwner: no });
    expect(await listed("gm")).toEqual([]);
    expect(await code(share(true, "gm"))).toBe("BACKSTORY_NOT_FOUND");

    await share(true);
    expect(await outcomes()).toEqual({ otherPlayer: no, grantee: no, coGm: yes, gm: yes, appOwner: yes });
    expect(await listed("gm")).toEqual(["player-a"]);
    expect(await listed("coGm")).toEqual(["player-a"]);
    expect(await listed("otherPlayer")).toEqual([]);
    expect(await listed("player")).toEqual([]);
    // Reading is not writing.
    expect(await code(s.ask(conversationId, "Hi", "gm"))).toBe("BACKSTORY_NOT_FOUND");

    await share(false);
    expect(await outcomes()).toEqual({ otherPlayer: no, grantee: no, coGm: no, gm: no, appOwner: no });
  });

  it("another campaign's id is not found", async () => {
    const s = await setup();
    const { conversationId } = await s.start("gm", { message: "My NPC." });
    await s.finish();
    const { campaignId } = await s.as("gm").mutation(api.campaigns.create, { frameId: "witherwild", name: "Second", idempotencyKey: "second" });
    expect(await code(s.as("gm").query(api.backstory.getConversation, { campaignId, conversationId }))).toBe("BACKSTORY_NOT_FOUND");
  });
});

describe("limits", () => {
  it("refuses the message past the daily limit, over all campaigns, and starts again the next day", async () => {
    const s = await setup();
    await s.t.run(async (ctx) => {
      const elsewhere = await ctx.db.insert("campaigns", { ...(await stripped(ctx, s.campaignId)), name: "Elsewhere", nameKey: "elsewhere" });
      await ctx.db.insert("backstoryUsage", { userId: s.users.player, campaignId: elsewhere, day: usageDay(NOW), messages: DEFAULT_BACKSTORY_DAILY - 1, costMicros: 0, updatedAt: NOW });
    });
    expect(await s.access("player")).toEqual({ available: true, canAsk: true, remaining: 1, budgetReached: false });
    await s.start();
    await s.finish();
    expect(await s.access("player")).toEqual({ available: true, canAsk: false, remaining: 0, budgetReached: false });
    expect(await code(s.start())).toBe("BACKSTORY_DAILY_LIMIT");
    expect((await s.access("otherPlayer")).remaining).toBe(DEFAULT_BACKSTORY_DAILY);
    vi.setSystemTime(NOW + 24 * 60 * 60 * 1000);
    expect(await code(s.start())).toBe("ok");
    await s.finish();
  });

  it("books the worst case on the app's monthly counter, then the real cost, and touches no other Lorekeeper counter", async () => {
    const s = await setup();
    await s.start();
    expect(await s.lorekeeperRows()).toMatchObject([{ kind: "deployment", period: usageMonth(NOW), questions: 0, costMicros: messageReserveMicros() }]);
    await s.finish();
    expect(await s.lorekeeperRows()).toMatchObject([{ kind: "deployment", questions: 0, costMicros: 2 * CALL_COST }]);
    expect(await s.usage()).toMatchObject([{ userId: s.users.player, campaignId: s.campaignId, day: usageDay(NOW), messages: 1, costMicros: 2 * CALL_COST }]);
  });

  it("refuses at the monthly budget with the Lorekeeper's code; the app owner is counted but not capped", async () => {
    const s = await setup();
    await s.setBudget(0.01);
    expect(await code(s.start())).toBe("LOREKEEPER_CAP_DEPLOYMENT");
    expect(await s.access("player")).toMatchObject({ canAsk: false, budgetReached: true });
    expect(await s.usage()).toEqual([]);

    await s.t.run((ctx) => ctx.db.insert("campaignMembers", { campaignId: s.campaignId, userId: s.users.appOwner, role: "coGm", joinedAt: 1, lastOpenedAt: 1 }));
    await s.t.run((ctx) => ctx.db.insert("backstoryUsage", { userId: s.users.appOwner, campaignId: s.campaignId, day: usageDay(NOW), messages: 500, costMicros: 0, updatedAt: NOW }));
    expect(await s.access("appOwner")).toEqual({ available: true, canAsk: true, remaining: UNCAPPED_LEFT, budgetReached: false });
    expect(await code(s.start("appOwner"))).toBe("ok");
    expect((await s.usage())[0]!.messages).toBe(501);
    await s.finish();
  });

  it("marks the month's 80% email once", async () => {
    const s = await setup();
    await s.setBudget(0.5);
    await s.t.run((ctx) => ctx.db.insert("lorekeeperUsage", { kind: "deployment", period: usageMonth(NOW), questions: 3, costMicros: 300_000, updatedAt: NOW }));
    await s.start();
    await s.finish();
    const mark = () => s.t.run(async (ctx) => (await ctx.db.query("appConfig").first())!.spendAlertMonth);
    expect(await mark()).toBeNull();
    await s.setBudget(0.36);
    expect(await code(s.start())).toBe("LOREKEEPER_CAP_DEPLOYMENT");
    await s.setBudget(0.5);
    await s.t.run(async (ctx) => {
      const month = (await ctx.db.query("lorekeeperUsage").first())!;
      await ctx.db.patch("lorekeeperUsage", month._id, { costMicros: 399_000 });
    });
    // The settled cost crosses 80%; too close to the limit for another reservation, so the row is settled directly.
    const answerId = await s.t.run(async (ctx) => {
      const last = (await ctx.db.query("backstoryMessages").order("desc").first())!;
      await ctx.db.patch("backstoryMessages", last._id, { status: "streaming", reserved: { micros: 0, day: usageDay(NOW), month: usageMonth(NOW) } });
      return last._id;
    });
    await s.t.mutation(internal.backstoryRun.finalize, { answerId, text: "x", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, costMicros: 2000 });
    expect(await mark()).toBe(usageMonth(NOW));
  });

  it("the feature switch off: available says no, everything else FEATURE_OFF", async () => {
    const s = await setup();
    const { conversationId } = await s.start();
    await s.finish();
    await s.as("appOwner").mutation(api.features.setMode, { key: "backstory", mode: "off" });
    expect(await s.as("player").query(api.backstory.available, { campaignId: s.campaignId })).toBe(false);
    expect(await s.access("player")).toMatchObject({ available: false, canAsk: false });
    expect(await code(s.start())).toBe("FEATURE_OFF");
    expect(await code(s.read(conversationId, "player"))).toBe("FEATURE_OFF");
  });
});

describe("stuck replies and old usage", () => {
  it("the watchdog and the hourly sweep end a dead reply and release its booking", async () => {
    const s = await setup();
    const stuck = async () => {
      const { answerId } = await s.start();
      // Its run never starts: only the job under test runs.
      return answerId;
    };
    const answerId = await stuck();
    await s.t.mutation(internal.backstoryRun.watchdog, { answerId });
    expect((await s.row(answerId))!.status).toBe("pending");
    vi.setSystemTime(NOW + WATCHDOG_MS);
    await s.t.mutation(internal.backstoryRun.watchdog, { answerId });
    expect(await s.row(answerId)).toMatchObject({ status: "error", errorCode: "BACKSTORY_TIMEOUT", reserved: { micros: 0 } });

    const second = await stuck();
    await s.t.mutation(internal.backstoryRetention.expireStaleRuns, {});
    expect((await s.row(second))!.status).toBe("pending");
    vi.setSystemTime(NOW + WATCHDOG_MS + STALE_RUN_MS + 1);
    await s.t.mutation(internal.backstoryRetention.expireStaleRuns, {});
    expect(await s.row(second)).toMatchObject({ status: "error", errorCode: "BACKSTORY_TIMEOUT" });
    expect((await s.lorekeeperRows()).map((r) => r.costMicros)).toEqual([0]);
    await s.finish();
  });

  it("usage rows go after 13 months", async () => {
    const s = await setup();
    const row = { userId: s.users.player, campaignId: s.campaignId, day: "2025-01-01", messages: 1, costMicros: 1 };
    await s.t.run(async (ctx) => {
      await ctx.db.insert("backstoryUsage", { ...row, updatedAt: NOW - USAGE_TTL_MS - 1 });
      await ctx.db.insert("backstoryUsage", { ...row, day: "2025-12-01", updatedAt: NOW - USAGE_TTL_MS + 1000 });
    });
    await s.t.mutation(internal.backstoryRetention.expireUsage, {});
    expect((await s.usage()).map((u) => u.day)).toEqual(["2025-12-01"]);
  });
});

describe("the e2e fake model", () => {
  const safe = { frame: { name: "F", tagline: "", pitch: [], overview: [] }, pages: [], codex: [], character: null, party: [] };
  const secret = { incident: ["x"], mechanics: [], figures: [], pages: [], codex: [] };
  const text = (events: ReturnType<typeof fakeEvents>) =>
    events.map((e) => (e.type === "content_block_delta" ? ((e.delta as { text?: string }).text ?? "") : "")).join("");
  const turn = (message: string) => [{ role: "player" as const, text: message }];

  it("answers the talker with a question, and the checker with a flag only for FLAGME in the newest message", () => {
    expect(text(fakeEvents(talkerRequest(safe, turn("FLAGME"), "none", SONNET)))).toMatch(/\?$/);
    const check = (history: Parameters<typeof checkerRequest>[2]) => JSON.parse(text(fakeEvents(checkerRequest(secret, safe, history, SONNET)))) as unknown;
    expect(check(turn("hello"))).toEqual({ steer: "none", flag: null });
    expect(check(turn("FLAGME"))).toEqual({ steer: "none", flag: expect.any(String) });
    expect(check([...turn("FLAGME"), { role: "assistant", text: "Who?" }, ...turn("hello")])).toEqual({ steer: "none", flag: null });
  });
});

type RunCtx = Parameters<Parameters<Awaited<ReturnType<typeof buildWorld>>["t"]["run"]>[0]>[0];
async function stripped(ctx: RunCtx, id: Id<"campaigns">) {
  const { _id, _creationTime, ...rest } = (await ctx.db.get("campaigns", id))!;
  void _id;
  void _creationTime;
  return rest;
}
