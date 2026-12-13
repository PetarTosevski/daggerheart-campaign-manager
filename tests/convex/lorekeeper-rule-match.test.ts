import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { usageDay, usageMonth } from "../../convex/lib/lorekeeper/caps";
import { costMicros, reserveMicros } from "../../src/lib/lorekeeper/pricing";
import { sseResponse } from "../fixtures/lorekeeper/sse";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { errorCode, key } from "./helpers";

/**
 * CF2 (dcm-jh6d.74): after a ruling is pinned or its text changes, the Lorekeeper (a stubbed Messages API, as in
 * lorekeeper-chat.test.ts) is asked for a matching rule switch. The ask counts like a question, is skipped without a
 * key or past a cap, never fails the save, and only the GM and co-GMs see the result.
 */

allowWorldEmails();

const MODEL = "claude-sonnet-5-5";
const USAGE = { input: 900, output: 60, cacheRead: 0, cacheWrite: 0, webSearches: 0 };
const COST = costMicros(USAGE, MODEL);
const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));
const fetchMock = vi.fn<typeof fetch>();

function reply(ruleId: string, value: string, number: number | null = null): Response {
  const events = [
    { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: MODEL, content: [], usage: { input_tokens: USAGE.input, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: JSON.stringify({ ruleId, value, number }) } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: USAGE.output } },
    { type: "message_stop" },
  ];
  return sseResponse(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-key-123";
  delete process.env.LOREKEEPER_MODEL;
  delete process.env.ANTHROPIC_MODEL;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.LOREKEEPER_DAILY_QUESTIONS;
  delete process.env.LOREKEEPER_MONTHLY_USD;
  delete process.env.LOREKEEPER_CAMPAIGN_MONTHLY_USD;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const TEXT = "A hit of twice your Severe threshold marks 4 HP.";
const settled = (w: World) => w.t.finishAllScheduledFunctions(vi.runAllTimers);
const pin = (w: World, text = TEXT, who: "gm" | "coGm" = "gm") => w.as(who).mutation(api.lorekeeperRulings.pin, { campaignId: w.campaignId, title: "Big hits", text });
const suggestions = (w: World, who: "gm" | "coGm" | "player" = "gm") => w.as(who).query(api.lorekeeperRulings.suggestions, { campaignId: w.campaignId });
const row = (w: World, id: Id<"lorekeeperRulings">) => w.t.run((ctx) => ctx.db.get("lorekeeperRulings", id));
const usage = (w: World, who: "gm" | "coGm" = "gm") =>
  w.t.run(async (ctx) => {
    const now = Date.now();
    const user = await ctx.db
      .query("lorekeeperUsage")
      .withIndex("by_user_period", (q) => q.eq("userId", w.users[who]).eq("period", usageDay(now)))
      .first();
    const campaign = await ctx.db
      .query("lorekeeperUsage")
      .withIndex("by_campaign_period", (q) => q.eq("campaignId", w.campaignId).eq("period", usageMonth(now)))
      .first();
    return { questions: user?.questions ?? 0, micros: user?.costMicros ?? 0, campaignMicros: campaign?.costMicros ?? 0 };
  });

describe("the suggestion", () => {
  test("a pinned ruling gets its matching switch, booked as one question at its real cost, with the Lorekeeper's model", async () => {
    const w = await buildWorld();
    fetchMock.mockImplementation(async () => reply("massiveDamage", "on"));
    const rulingId = await pin(w);
    expect(await suggestions(w)).toEqual([]);
    await settled(w);
    expect(await suggestions(w)).toEqual([{ rulingId, match: { ruleId: "massiveDamage", value: true } }]);
    expect(await usage(w)).toEqual({ questions: 1, micros: COST, campaignMicros: COST });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as { model: string; output_config: { format: { type: string } }; messages: { content: string }[] };
    expect(body.model).toBe(MODEL);
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.messages[0]!.content).toContain(TEXT);
  });

  test.each([
    ["no match", "none", "", null],
    ["an unknown rule", "flanking", "on", null],
    ["an unknown mode", "tagTeam", "gmPicks", null],
    ["a number out of range", "spotlightTracker", "on", 9],
  ] as const)("%s stores nothing; the question still counts", async (_name, ruleId, value, number) => {
    const w = await buildWorld();
    fetchMock.mockImplementation(async () => reply(ruleId, value, number));
    const rulingId = await pin(w);
    await settled(w);
    expect((await row(w, rulingId))?.ruleSuggestion).toBeUndefined();
    expect(await usage(w)).toEqual({ questions: 1, micros: COST, campaignMicros: COST });
  });

  test("only a changed text asks again, and it clears the old suggestion and its dismissal", async () => {
    const w = await buildWorld();
    const campaignId = w.campaignId;
    fetchMock.mockImplementation(async () => reply("massiveDamage", "on"));
    const rulingId = await pin(w);
    await settled(w);
    const update = (change: { title?: string; text?: string }) => w.as("gm").mutation(api.lorekeeperRulings.update, { campaignId, rulingId, ...change });
    await w.as("gm").mutation(api.lorekeeperRulings.dismissSuggestion, { campaignId, rulingId });
    expect(await suggestions(w)).toEqual([]);

    await update({ title: "Huge hits", text: ` ${TEXT} ` });
    await settled(w);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await suggestions(w)).toEqual([]);

    fetchMock.mockImplementation(async () => reply("tagTeam", "noSessionLimit"));
    await update({ text: "Tag Team as often as you like." });
    expect((await row(w, rulingId))?.ruleSuggestion).toBeUndefined();
    await settled(w);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await suggestions(w)).toEqual([{ rulingId, match: { ruleId: "tagTeam", value: "noSessionLimit" } }]);
  });

  test("a text edited before the run starts is asked about once, as it now is", async () => {
    const w = await buildWorld();
    fetchMock.mockImplementation(async () => reply("massiveDamage", "on"));
    const rulingId = await pin(w);
    await w.as("gm").mutation(api.lorekeeperRulings.update, { campaignId: w.campaignId, rulingId, text: "Newer text." });
    await settled(w);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![1]?.body)).toContain("Newer text.");
    expect((await usage(w)).questions).toBe(1);
  });
});

describe("limits and failures never touch the ruling", () => {
  test("no key: nothing is scheduled", async () => {
    const w = await buildWorld();
    delete process.env.ANTHROPIC_API_KEY;
    const rulingId = await pin(w);
    await settled(w);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await usage(w)).toEqual({ questions: 0, micros: 0, campaignMicros: 0 });
    expect((await row(w, rulingId))?.text).toBe(TEXT);
  });

  test.each(["LOREKEEPER_DAILY_QUESTIONS", "LOREKEEPER_CAMPAIGN_MONTHLY_USD", "LOREKEEPER_MONTHLY_USD"])("%s reached: skipped silently", async (name) => {
    const w = await buildWorld();
    process.env[name] = "0";
    const rulingId = await pin(w);
    await settled(w);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await usage(w)).toEqual({ questions: 0, micros: 0, campaignMicros: 0 });
    expect((await row(w, rulingId))?.text).toBe(TEXT);
  });

  test("a failed call stores nothing and gives the reservation back", async () => {
    const w = await buildWorld();
    fetchMock.mockImplementation(async () => new Response("{}", { status: 500 }));
    const rulingId = await pin(w);
    await settled(w);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await row(w, rulingId))?.ruleSuggestion).toBeUndefined();
    expect(await usage(w)).toEqual({ questions: 1, micros: 0, campaignMicros: 0 });
  });

  test("a run that dies after booking is released, and a late finish adds only its real cost", async () => {
    const w = await buildWorld();
    delete process.env.ANTHROPIC_API_KEY;
    const rulingId = await pin(w);
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-key-123";
    const started = await w.t.mutation(internal.lorekeeperRuleMatch.start, { rulingId, userId: w.users.gm, text: TEXT });
    expect((await usage(w)).micros).toBe(reserveMicros(MODEL));
    await settled(w);
    expect(await usage(w)).toEqual({ questions: 1, micros: 0, campaignMicros: 0 });
    await w.t.mutation(internal.lorekeeperRuleMatch.finish, { rulingId, text: TEXT, booking: started!.booking, releaseId: started!.releaseId, actualMicros: 500, match: null });
    expect((await usage(w)).micros).toBe(500);
  });

  test("a ruling unpinned or edited during the call takes no suggestion", async () => {
    const w = await buildWorld();
    let during: () => Promise<unknown> = async () => null;
    fetchMock.mockImplementation(async () => {
      await during();
      return reply("massiveDamage", "on");
    });
    const campaignId = w.campaignId;
    const gone = await pin(w);
    during = () => w.as("gm").mutation(api.lorekeeperRulings.unpin, { campaignId, rulingId: gone });
    await settled(w);
    expect(await row(w, gone)).toBeNull();
    expect((await usage(w)).micros).toBe(COST);

    const edited = await pin(w);
    during = async () => {
      during = async () => null;
      fetchMock.mockImplementation(async () => reply("none", ""));
      await w.as("gm").mutation(api.lorekeeperRulings.update, { campaignId, rulingId: edited, text: "Something else." });
    };
    await settled(w);
    expect((await row(w, edited))?.ruleSuggestion).toBeUndefined();
  });
});

describe("who sees and acts", () => {
  test("GM and co-GM see, apply and dismiss; players get FORBIDDEN and no trace in the rulings list", async () => {
    const w = await buildWorld();
    const campaignId = w.campaignId;
    fetchMock.mockImplementation(async () => reply("massiveDamage", "on"));
    const rulingId = await pin(w, TEXT, "coGm");
    await settled(w);
    expect((await usage(w, "coGm")).questions).toBe(1);
    expect(await suggestions(w, "coGm")).toHaveLength(1);
    expect(await code(suggestions(w, "player"))).toBe("FORBIDDEN");
    expect(await code(w.as("player").mutation(api.lorekeeperRulings.dismissSuggestion, { campaignId, rulingId }))).toBe("FORBIDDEN");
    expect(JSON.stringify(await w.as("player").query(api.lorekeeperRulings.list, { campaignId }))).not.toContain("massiveDamage");

    const apply = (who: "gm" | "coGm" | "player", value: boolean) => w.as(who).mutation(api.ruleSettings.set, { campaignId, change: { key: "massiveDamage", value } });
    expect(await code(apply("player", true))).toBe("FORBIDDEN");
    expect(await code(apply("coGm", true))).toBe("ok");
    expect(await code(apply("gm", false))).toBe("ok");
    expect(await code(w.as("coGm").mutation(api.lorekeeperRulings.dismissSuggestion, { campaignId, rulingId }))).toBe("ok");
    expect(await suggestions(w)).toEqual([]);
    expect((await row(w, rulingId))?.text).toBe(TEXT);
  });

  test("another campaign's ruling is LOREKEEPER_RULING_NOT_FOUND", async () => {
    const w = await buildWorld();
    delete process.env.ANTHROPIC_API_KEY;
    const other = await w.as("gm").mutation(api.campaigns.create, { frameId: "witherwild", name: "Other", idempotencyKey: key() });
    const rulingId = await pin(w);
    expect(await code(w.as("gm").mutation(api.lorekeeperRulings.dismissSuggestion, { campaignId: other.campaignId, rulingId }))).toBe("LOREKEEPER_RULING_NOT_FOUND");
  });
});
