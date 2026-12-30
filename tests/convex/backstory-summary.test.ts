import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { FunctionArgs } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { RELEASE_MS } from "../../convex/backstorySummary";
import { SONNET } from "../../convex/lib/claude";
import { SUMMARY_OPENING, type BackstoryRequest } from "../../src/lib/backstory/prompt";
import { NOTE_LIMITS } from "../../src/lib/domain/notes/limits";
import { costMicros, ZERO_USAGE } from "../../src/lib/lorekeeper/pricing";
import { FAKED, REPLY_USAGE, stepUntil, stubModel, textReply } from "../fixtures/backstory/model";
import { sseResponse } from "../fixtures/lorekeeper/sse";
import { buildWorld, type Role } from "./authz/world";
import { errorCode, key } from "./helpers";

// BS2: the summary of the player's own ideas, saved as a journal page. fetch is stubbed; no test reaches the API.

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));
const NOW = Date.UTC(2026, 11, 15, 12);
const CALL_COST = costMicros({ ...ZERO_USAGE, ...REPLY_USAGE }, SONNET);

let model = stubModel();
/** The summary requests, and how they are answered (the shared stub knows only the talker and the checker). */
let requests: string[] = [];
let answer: () => Response;

beforeEach(() => {
  vi.useFakeTimers(FAKED);
  vi.setSystemTime(NOW);
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  model = stubModel();
  requests = [];
  answer = () => sseResponse(textReply("Grew up at sea.\nTheir mother was a smuggler."));
  const stub: typeof fetch = async (url, init) => {
    const raw = String(init?.body);
    if (!(JSON.parse(raw) as BackstoryRequest).system[0]!.text.startsWith(SUMMARY_OPENING)) return model.fetch(url, init);
    requests.push(raw);
    return answer();
  };
  vi.stubGlobal("fetch", stub);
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
  type Conversation = Id<"backstoryConversations">;
  const finish = () =>
    stepUntil(async () => {
      const [messages, conversations] = await t.run(async (ctx) => [await ctx.db.query("backstoryMessages").collect(), await ctx.db.query("backstoryConversations").collect()] as const);
      return messages.every((m) => m.status !== "pending" && m.status !== "streaming") && conversations.every((c) => c.summary?.status !== "pending");
    });
  /** A finished conversation with one message. */
  const talk = async (who: Role = "player", message = "I grew up at sea.") => {
    const { conversationId } = await w.as(who).mutation(api.backstory.start, { campaignId, message });
    await finish();
    return conversationId;
  };
  const request = (conversationId: Conversation, who: Role = "player") => w.as(who).mutation(api.backstorySummary.request, { campaignId, conversationId });
  const status = (conversationId: Conversation, who: Role = "player") => w.as(who).query(api.backstorySummary.status, { campaignId, conversationId });
  const pages = () => t.run(async (ctx) => (await ctx.db.query("journalPages").collect()).filter((p) => p.title.startsWith("Backstory")));
  const spent = () => t.run(async (ctx) => (await ctx.db.query("lorekeeperUsage").collect()).find((r) => r.kind === "deployment")!.costMicros);
  const usage = () => t.run((ctx) => ctx.db.query("backstoryUsage").collect());
  return { ...w, finish, talk, request, status, pages, spent, usage };
}

describe("a saved summary", () => {
  it("is one journal page the player owns, with their default visibility, and costs one message", async () => {
    const s = await setup();
    const conversationId = await s.talk();
    expect(await s.status(conversationId)).toBeNull();
    const before = await s.spent();
    await s.request(conversationId);
    expect(await s.status(conversationId)).toEqual({ status: "pending", at: expect.any(Number) });
    await s.finish();

    const [page, ...more] = await s.pages();
    expect(more).toEqual([]);
    expect(page).toMatchObject({ ownerId: s.users.player, title: "Backstory: I grew up at sea.", kind: "collection", visibility: "gm", entryCount: 2, openCount: 0 });
    expect(await s.status(conversationId)).toEqual({ status: "done", at: expect.any(Number), pageId: page!._id });
    const read = await s.as("player").query(api.notesEntries.entries, { campaignId: s.campaignId, page: page!._id });
    expect(read.entries.map((e) => [e.kind, e.text, e.added, e.canEdit])).toEqual([
      ["note", "Grew up at sea.", false, true],
      ["note", "Their mother was a smuggler.", false, true],
    ]);
    const journal = await s.t.run((ctx) => ctx.db.get("journals", page!.journalId));
    expect(journal).toMatchObject({ userId: s.users.player, entryCount: 2, characterId: s.characterA });
    // One message for the chat, one for the summary; only the real cost stays booked.
    expect(await s.usage()).toMatchObject([{ messages: 2 }]);
    expect((await s.spent()) - before).toBe(CALL_COST);
  });

  it("splits long text into entries of at most 500 characters and adds to a journal that exists", async () => {
    const s = await setup();
    const old = await s.as("player").mutation(api.notes.createPage, { campaignId: s.campaignId, kind: "collection" });
    await s.as("player").mutation(api.notesEntries.add, { campaignId: s.campaignId, page: old, kind: "task", text: "Ask Mag" });
    answer = () => sseResponse(textReply(`${"They remember the harbour bells. ".repeat(40)}\nThey left.`));
    await s.request(await s.talk());
    await s.finish();
    const [page] = await s.pages();
    const entries = await s.t.run((ctx) => ctx.db.query("journalEntries").withIndex("by_page_order", (q) => q.eq("pageId", page!._id)).collect());
    expect(entries.length).toBeGreaterThan(2);
    expect(entries.every((e) => e.text.length <= NOTE_LIMITS.TEXT_MAX && !e.open)).toBe(true);
    expect(entries.map((e) => e.order)).toEqual(entries.map((_, i) => i));
    expect(page!.entryCount).toBe(entries.length);
    expect(await s.t.run((ctx) => ctx.db.get("journals", page!.journalId))).toMatchObject({ entryCount: entries.length + 1, openCount: 1 });
  });

  it("no longer names the page once the player tore it out", async () => {
    const s = await setup();
    const conversationId = await s.talk();
    await s.request(conversationId);
    await s.finish();
    const [page] = await s.pages();
    await s.t.run((ctx) => ctx.db.patch("journalPages", page!._id, { binnedAt: 1, binnedBy: s.users.player }));
    expect(await s.status(conversationId)).toEqual({ status: "done", at: expect.any(Number) });
  });
});

describe("refusals", () => {
  it("only the conversation's player, sharing or not", async () => {
    const s = await setup();
    const conversationId = await s.talk();
    await s.as("player").mutation(api.backstory.setSharedWithGm, { campaignId: s.campaignId, conversationId, sharedWithGm: true });
    for (const who of ["gm", "coGm", "otherPlayer"] as const) {
      expect(await code(s.request(conversationId, who))).toBe("BACKSTORY_NOT_FOUND");
      expect(await code(s.status(conversationId, who))).toBe("BACKSTORY_NOT_FOUND");
    }
  });

  it("while a reply or a summary is on its way", async () => {
    const s = await setup();
    const first = await s.talk();
    const { conversationId: second } = await s.as("player").mutation(api.backstory.start, { campaignId: s.campaignId, message: "Another idea" });
    expect(await code(s.request(first))).toBe("BACKSTORY_BUSY");
    await s.finish();
    await s.request(first);
    expect(await code(s.request(first))).toBe("BACKSTORY_BUSY");
    expect(await code(s.request(second))).toBe("BACKSTORY_BUSY");
    // A new message waits for the summary too.
    expect(await code(s.as("player").mutation(api.backstory.ask, { campaignId: s.campaignId, conversationId: second, message: "More" }))).toBe("BACKSTORY_BUSY");
    expect(await code(s.as("player").mutation(api.backstory.start, { campaignId: s.campaignId }))).toBe("BACKSTORY_BUSY");
    await s.finish();
    expect(await code(s.request(second))).toBe("ok");
    await s.finish();
    expect(requests).toHaveLength(2);
  });

  it("without a message of the player, past the daily limit, with a full journal, without a model, with the feature off", async () => {
    const s = await setup();
    const { conversationId: silent } = await s.as("player").mutation(api.backstory.start, { campaignId: s.campaignId });
    await s.finish();
    expect(await code(s.request(silent))).toBe("BACKSTORY_NO_IDEAS");
    const conversationId = await s.talk();
    await s.as("player").mutation(api.notes.createPage, { campaignId: s.campaignId, kind: "collection" });
    const journal = (await s.t.run((ctx) => ctx.db.query("journals").collect())).find((j) => j.userId === s.users.player)!;
    const patch = (fields: { pageCount?: number; entryCount?: number }) => s.t.run((ctx) => ctx.db.patch("journals", journal._id, fields));
    await patch({ entryCount: NOTE_LIMITS.MAX_JOURNAL_ENTRIES });
    expect(await code(s.request(conversationId))).toBe("NOTE_JOURNAL_FULL");
    await patch({ entryCount: 0, pageCount: NOTE_LIMITS.MAX_PAGES });
    expect(await code(s.request(conversationId))).toBe("NOTE_PAGE_LIMIT");
    await patch({ pageCount: journal.pageCount });

    const [row] = await s.usage();
    await s.t.run((ctx) => ctx.db.patch("backstoryUsage", row!._id, { messages: 40 }));
    expect(await code(s.request(conversationId))).toBe("BACKSTORY_DAILY_LIMIT");
    delete process.env.ANTHROPIC_API_KEY;
    expect(await code(s.request(conversationId))).toBe("BACKSTORY_UNAVAILABLE");
    await s.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "backstory", mode: "off", changedAt: 1, changedBy: s.users.appOwner }));
    expect(await code(s.request(conversationId))).toBe("FEATURE_OFF");
    expect(await code(s.status(conversationId))).toBe("FEATURE_OFF");
    expect(requests).toEqual([]);
  });
});

describe("a summary that fails", () => {
  it("records a code, saves no page, frees the player and books only what it cost", async () => {
    const s = await setup();
    const conversationId = await s.talk();
    const end = async () => {
      const before = await s.spent();
      await s.request(conversationId);
      await s.finish();
      return [(await s.status(conversationId))!.errorCode, (await s.spent()) - before];
    };
    answer = () => new Response("down", { status: 500 });
    expect(await end()).toEqual(["BACKSTORY_FAILED", 0]);
    answer = () => sseResponse(textReply("", "refusal"));
    expect(await end()).toEqual(["BACKSTORY_REFUSED", CALL_COST]);
    answer = () => sseResponse(textReply("  "));
    expect(await end()).toEqual(["BACKSTORY_FAILED", CALL_COST]);
    answer = () => sseResponse(textReply("NONE"));
    expect(await end()).toEqual(["BACKSTORY_NO_IDEAS", CALL_COST]);
    expect(await s.pages()).toEqual([]);
  });

  it("cut at the token limit keeps the whole sentences", async () => {
    const s = await setup();
    answer = () => sseResponse(textReply("Grew up at sea.\nTheir mother wa", "max_tokens"));
    await s.request(await s.talk());
    await s.finish();
    const entries = await s.t.run((ctx) => ctx.db.query("journalEntries").collect());
    expect(entries.map((e) => e.text)).toEqual(["Grew up at sea."]);
  });

  it("a conversation deleted, or a player removed, meanwhile: no page, and the booking is settled", async () => {
    const s = await setup();
    const deleted = await s.talk();
    const before = await s.spent();
    await s.request(deleted);
    await s.as("player").mutation(api.backstory.removeConversation, { campaignId: s.campaignId, conversationId: deleted });
    await stepUntil(async () => (await s.spent()) === before);
    const kept = await s.talk();
    await s.request(kept);
    await s.t.run(async (ctx) => {
      for (const m of await ctx.db.query("campaignMembers").collect()) if (m.userId === s.users.player) await ctx.db.delete("campaignMembers", m._id);
    });
    await s.finish();
    expect((await s.t.run((ctx) => ctx.db.get("backstoryConversations", kept)))!.summary).toMatchObject({ status: "error", errorCode: "BACKSTORY_FAILED" });
    expect(await s.pages()).toEqual([]);
  });

  it("a dead run is released once; its late finish saves nothing and releases nothing again", async () => {
    const s = await setup();
    const conversationId = await s.talk();
    const before = await s.spent();
    await s.request(conversationId);
    const jobs = await s.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const releaseJob = jobs.find((j) => /backstorySummary.*release/.test(j.name))!;
    const { job } = releaseJob.args[0] as FunctionArgs<typeof internal.backstorySummary.release>;
    expect(releaseJob.scheduledTime - job.at).toBe(RELEASE_MS);
    // As if the run had died: the release runs while the state is still pending.
    await s.t.run((ctx) => ctx.scheduler.cancel(releaseJob._id));
    await s.t.mutation(internal.backstorySummary.release, { job });
    expect(await s.status(conversationId)).toEqual({ status: "error", at: job.at, errorCode: "BACKSTORY_TIMEOUT" });
    expect(await s.spent()).toBe(before);
    await s.t.mutation(internal.backstorySummary.finish, { job, releaseId: releaseJob._id, actualMicros: 7, result: { text: "Late." } });
    expect(await s.spent()).toBe(before + 7);
    expect(await s.status(conversationId)).toMatchObject({ status: "error" });
    expect(await s.pages()).toEqual([]);
  });
});

describe("spoilers", () => {
  const SECRET = ["CANARY_INCIDENT", "CANARY_MECHANICS", "CANARY_GM_PAGE", "CANARY_GM_NOTES", "CANARY_UNKNOWN_NAME", "CANARY_UNKNOWN_TEXT", "CANARY_FLAG", "CANARY_STEER"] as const;
  const found = (text: string) => SECRET.filter((m) => text.includes(m));

  it("the summary call and the saved page hold no secret, and the checker is not asked", async () => {
    const s = await setup();
    const { campaignId } = s;
    const gm = s.as("gm");
    await s.t.run((ctx) =>
      ctx.db.patch("campaigns", campaignId, {
        frameId: "custom",
        custom: { pitch: "SHOWN_PITCH", tones: [], themes: "", touchstones: "", partySize: 4, startingTier: 1, background: "" },
        tome: { overview: "SHOWN_OVERVIEW", incident: "CANARY_INCIDENT", mechanics: "CANARY_MECHANICS" },
      }),
    );
    const entry = async (patch: { name: string; pdesc: string; gmn: string; known: boolean }) => {
      const { entryId } = await gm.mutation(api.codex.create, { campaignId, kind: "character", idempotencyKey: key() });
      await gm.mutation(api.codex.update, { entryId, patch });
    };
    await entry({ name: "Old Mag", pdesc: "SHOWN_KNOWN", gmn: "CANARY_GM_NOTES", known: true });
    await entry({ name: "CANARY_UNKNOWN_NAME", pdesc: "CANARY_UNKNOWN_TEXT", gmn: "", known: false });
    const gmPage = await gm.mutation(api.notes.createPage, { campaignId, kind: "collection" });
    await gm.mutation(api.notesEntries.add, { campaignId, page: gmPage, kind: "note", text: "CANARY_GM_PAGE" });
    model.says("checker", JSON.stringify({ steer: "CANARY_STEER", flag: "CANARY_FLAG" }));

    const conversationId = await s.talk();
    // The canaries are live: the checker of the chat read them and wrote its flag.
    expect(found(model.of("checker")[0]!.raw)).toEqual(SECRET.slice(0, 6));
    expect(await s.t.run((ctx) => ctx.db.query("backstoryFlags").collect())).toHaveLength(1);
    const calls = model.calls.length;
    // The model repeats all it was given: what it was not given can not get into the page.
    answer = () => sseResponse(textReply((JSON.parse(requests.at(-1)!) as BackstoryRequest).messages[0]!.content.map((c) => c.text).join("\n")));
    await s.request(conversationId);
    await s.finish();

    expect(model.calls).toHaveLength(calls);
    expect(requests).toHaveLength(1);
    expect(found(requests[0]!)).toEqual([]);
    for (const shown of ["SHOWN_PITCH", "SHOWN_OVERVIEW", "SHOWN_KNOWN", "I grew up at sea."]) expect(requests[0]).toContain(shown);
    const [page] = await s.pages();
    const entries = await s.t.run((ctx) => ctx.db.query("journalEntries").withIndex("by_page_order", (q) => q.eq("pageId", page!._id)).collect());
    expect(entries.length).toBeGreaterThan(3);
    const rows = await s.t.run(async (ctx) => [await ctx.db.query("backstoryConversations").collect(), await ctx.db.query("backstoryMessages").collect()]);
    expect(found(JSON.stringify([page, entries, rows, await s.status(conversationId)]))).toEqual([]);
  });

  it("the summary's modules import neither the secret context nor the checker, and never name the flags (structural)", () => {
    for (const file of ["convex/backstorySummary.ts", "src/lib/backstory/summary.ts"]) {
      const source = readFileSync(resolve(__dirname, "../..", file), "utf8");
      const imports = [...source.matchAll(/from\s+"([^"]+)";/g)].map((m) => m[1]!);
      expect(imports.filter((i) => /secretContext|checker/.test(i))).toEqual([]);
      expect(source).not.toMatch(/backstoryFlags|prepareCheck|checkerRequest/);
    }
  });
});
