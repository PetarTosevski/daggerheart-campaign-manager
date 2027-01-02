import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { usageDay } from "../../convex/lib/lorekeeper/caps";
import { FAKED, stepUntil, stubModel } from "../fixtures/backstory/model";
import { buildWorld } from "./authz/world";
import { errorCode, key } from "./helpers";

// Plan ai-switch (user 2027-01-02): `tableSettings.aiEnabled: false` refuses the Lorekeeper, The Weaver, the map
// generator and Furnish with AI_OFF, before the model is called or anything is counted. Photo import, ruling matching
// and the notetaker's deliveries ignore it, and nothing is deleted.

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers(FAKED);
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  vi.stubEnv("CONVEX_SITE_URL", "https://happy-otter-123.convex.site");
  fetchMock.mockReset();
  fetchMock.mockImplementation(stubModel().fetch as typeof fetch);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.ANTHROPIC_API_KEY;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup() {
  const w = await buildWorld();
  const { campaignId } = w;
  const gm = w.as("gm");
  const player = w.as("player");
  const setAi = (value: boolean) => gm.mutation(api.campaignSettings.set, { campaignId, change: { key: "aiEnabled", value } });
  return { ...w, gm, player, setAi };
}

describe("a campaign's AI switch", () => {
  it("is on by default, and only GMs change it", async () => {
    const { gm, player, campaignId, setAi } = await setup();
    expect((await player.query(api.campaigns.get, { campaignId }))?.settings.aiEnabled).toBe(true);
    expect(await code(player.mutation(api.campaignSettings.set, { campaignId, change: { key: "aiEnabled", value: false } }))).toBe("FORBIDDEN");
    await setAi(false);
    expect((await player.query(api.campaigns.get, { campaignId }))?.settings.aiEnabled).toBe(false);
    expect((await gm.query(api.campaigns.get, { campaignId }))?.settings.aiEnabled).toBe(false);
  });

  it("off: the Lorekeeper refuses everyone and counts nothing; on again it answers", async () => {
    const { t, gm, player, campaignId, setAi } = await setup();
    const ask = (c: typeof gm) => c.mutation(api.lorekeeper.ask, { campaignId, question: "How does Hope work?", webSearch: false });
    await setAi(false);
    const before = await t.run((ctx) => ctx.db.query("lorekeeperUsage").collect());
    expect(await code(ask(gm))).toBe("AI_OFF");
    expect(await code(ask(player))).toBe("AI_OFF");
    expect(await player.query(api.lorekeeper.available, { campaignId })).toBe(false);
    expect((await gm.query(api.lorekeeper.access, { campaignId })).available).toBe(false);
    expect(await t.run((ctx) => ctx.db.query("lorekeeperUsage").collect())).toEqual(before);
    expect(fetchMock).not.toHaveBeenCalled();
    await setAi(true);
    expect(await player.query(api.lorekeeper.available, { campaignId })).toBe(true);
  });

  it("off: The Weaver refuses, and its conversations come back when AI does", async () => {
    const { t, gm, player, campaignId, setAi } = await setup();
    const { conversationId } = await player.mutation(api.backstory.start, { campaignId, message: "A sailor." });
    await stepUntil(async () => (await t.run((ctx) => ctx.db.query("backstoryMessages").collect())).every((m) => m.status === "done"));
    await setAi(false);
    expect(await code(player.mutation(api.backstory.start, { campaignId, message: "Hello" }))).toBe("AI_OFF");
    expect(await code(player.mutation(api.backstory.ask, { campaignId, conversationId, message: "Hello" }))).toBe("AI_OFF");
    expect(await code(player.mutation(api.backstorySummary.request, { campaignId, conversationId }))).toBe("AI_OFF");
    expect(await code(player.query(api.backstory.listConversations, { campaignId }))).toBe("AI_OFF");
    expect(await player.query(api.backstory.access, { campaignId, day: usageDay(Date.now()) })).toMatchObject({ available: false, canAsk: false });
    expect(await gm.query(api.backstoryFlags.count, { campaignId })).toBe(0);
    await setAi(true);
    expect((await player.query(api.backstory.listConversations, { campaignId })).mine.map((c) => c._id)).toContain(conversationId);
  });

  it("off: no map is generated and no room furnished, not even from keywords", async () => {
    const { gm, campaignId, setAi } = await setup();
    const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "small", idempotencyKey: key() });
    await setAi(false);
    const generate = () => gm.action(api.combatMapGenerate.generate, { campaignId, mapId, prompt: "A forest", size: "small" });
    const furnish = () => gm.action(api.combatMapFurnish.furnish, { campaignId, mapId, room: [[2, 2], [8, 2], [8, 8], [2, 8]], theme: "tavern" });
    expect(await code(generate())).toBe("AI_OFF");
    expect(await code(furnish())).toBe("AI_OFF");
    delete process.env.ANTHROPIC_API_KEY;
    expect(await code(generate())).toBe("AI_OFF");
    expect(await code(furnish())).toBe("AI_OFF");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("off: the notetaker's sessions are still stored, and photo import stays available", async () => {
    const { t, gm, campaignId, setAi } = await setup();
    const { code: connection } = await gm.mutation(api.overseer.createConnection, { campaignId, label: "Laptop" });
    const { token } = JSON.parse(atob(connection.slice(4).replace(/-/g, "+").replace(/_/g, "/"))) as { token: string };
    await setAi(false);
    const id = "ses_6d1c0c1e-6a0f-4a5e-9b67-1f3f1c1a2b3c";
    const session = { id, title: "Session at the forest camp", profile: "ttrpg-session", status: "recording", channels: ["mic"], sttEngine: "whisper", languages: [], createdAt: 1_000, startedAt: 1_000, shareWith: ["dualityheart"] };
    const delivery = { kind: "session.start", idempotencyKey: `${id}:start`, session };
    const response = await t.fetch("/notetaker/v1/deliveries", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": delivery.idempotencyKey },
      body: JSON.stringify({ schemaVersion: 1, delivery }),
    });
    expect(response.status).toBe(200);
    expect((await gm.query(api.overseer.sessions, { campaignId })).map((s) => s.title)).toContain("Session at the forest camp");
    expect(await gm.query(api.photoImport.available, { campaignId })).toBe(true);
  });

  it("off: a new ruling is still matched to the House rules", async () => {
    const { t, gm, campaignId, setAi } = await setup();
    await setAi(false);
    await gm.mutation(api.lorekeeperRulings.pin, { campaignId, title: "Lava", text: "Falling into lava kills." });
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.some((job) => job.name.includes("lorekeeperRuleMatch") && job.name.includes("run"))).toBe(true);
  });
});

describe("The Weaver's own settings", () => {
  async function weaver() {
    const s = await setup();
    const { t, gm, player, campaignId } = s;
    const day = () => usageDay(Date.now());
    return {
      ...s,
      setOn: (value: boolean) => gm.mutation(api.campaignSettings.set, { campaignId, change: { key: "backstoryEnabled", value } }),
      setDaily: (value: number | null) => gm.mutation(api.campaignSettings.set, { campaignId, change: { key: "backstoryDaily", value } }),
      setApp: (dailyMessages: number) => s.as("appOwner").mutation(api.adminBackstory.setDailyLimit, { dailyMessages }),
      start: async () => {
        const result = await code(player.mutation(api.backstory.start, { campaignId, message: "Hello" }));
        await stepUntil(async () => (await t.run((ctx) => ctx.db.query("backstoryMessages").collect())).every((m) => m.status === "done"));
        return result;
      },
      remaining: async () => (await player.query(api.backstory.access, { campaignId, day: day() })).remaining,
    };
  }

  it("turned off: The Weaver alone refuses; the Lorekeeper stays", async () => {
    const { gm, player, campaignId, setOn, start } = await weaver();
    await setOn(false);
    expect(await start()).toBe("BACKSTORY_OFF");
    expect(await code(player.query(api.backstory.listConversations, { campaignId }))).toBe("BACKSTORY_OFF");
    expect(await player.query(api.backstory.available, { campaignId })).toBe(false);
    expect(await gm.query(api.backstoryFlags.count, { campaignId })).toBe(0);
    expect(await player.query(api.lorekeeper.available, { campaignId })).toBe(true);
    await setOn(true);
    expect(await start()).toBe("ok");
  });

  it("the campaign's daily limit holds, and null is the app's limit again", async () => {
    const { setDaily, start, remaining } = await weaver();
    await setDaily(1);
    expect(await remaining()).toBe(1);
    expect(await start()).toBe("ok");
    expect(await remaining()).toBe(0);
    expect(await start()).toBe("BACKSTORY_DAILY_LIMIT");
    await setDaily(null);
    expect(await remaining()).toBe(39);
  });

  it("the lower of the two limits wins, and messages in another campaign count only against the app's", async () => {
    const { t, campaignId, users, setDaily, setApp, remaining } = await weaver();
    const other = await t.run(async (ctx) => {
      const campaign = (await ctx.db.get("campaigns", campaignId))!;
      const copy = Object.fromEntries(Object.entries(campaign).filter(([field]) => !field.startsWith("_"))) as Omit<typeof campaign, "_id" | "_creationTime">;
      const otherId = await ctx.db.insert("campaigns", { ...copy, name: "Another", nameKey: "another" });
      await ctx.db.insert("backstoryUsage", { userId: users.player, campaignId: otherId, day: usageDay(Date.now()), messages: 6, costMicros: 0, updatedAt: 1 });
      return otherId;
    });
    expect(other).not.toBe(campaignId);
    await setDaily(5);
    expect(await remaining()).toBe(5);
    await setApp(8);
    expect(await remaining()).toBe(2);
  });

  it("takes a whole number from 1 to the app's limit", async () => {
    const { gm, player, campaignId, setDaily, setApp } = await weaver();
    await setApp(10);
    expect(await gm.query(api.backstory.appDailyLimit, { campaignId })).toBe(10);
    for (const bad of [0, -1, 2.5, 11, Number.NaN]) expect(await code(setDaily(bad))).toBe("SETTING_INVALID");
    expect(await code(setDaily(10))).toBe("ok");
    expect(await code(player.mutation(api.campaignSettings.set, { campaignId, change: { key: "backstoryDaily", value: 1 } }))).toBe("FORBIDDEN");
  });
});
