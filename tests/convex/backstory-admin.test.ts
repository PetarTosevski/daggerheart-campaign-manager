import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { usageDay } from "../../convex/lib/lorekeeper/caps";
import { DEFAULT_BACKSTORY_DAILY } from "../../src/lib/backstory/limits";
import { FAKED, stepUntil, stubModel } from "../fixtures/backstory/model";
import { buildWorld } from "./authz/world";
import { errorCode } from "./helpers";

// BS2: the app owner's daily limit of the backstory assistant.

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

beforeEach(() => {
  vi.useFakeTimers(FAKED);
  process.env.ANTHROPIC_API_KEY = "sk-ant-test";
  vi.stubGlobal("fetch", stubModel().fetch);
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.ANTHROPIC_API_KEY;
  vi.unstubAllGlobals();
});

async function setup() {
  const w = await buildWorld();
  const owner = w.as("appOwner");
  const set = (dailyMessages: number) => owner.mutation(api.adminBackstory.setDailyLimit, { dailyMessages });
  const settings = () => owner.query(api.adminBackstory.settings, {});
  const audit = () => w.t.run(async (ctx) => (await ctx.db.query("adminAudit").collect()).filter((r) => r.field === "backstoryDaily"));
  return { ...w, set, settings, audit };
}

describe("adminBackstory", () => {
  it("the next message obeys the new limit", async () => {
    const s = await setup();
    const { campaignId } = s;
    const player = s.as("player");
    const start = () => player.mutation(api.backstory.start, { campaignId, message: "Hello" });
    const remaining = async () => (await player.query(api.backstory.access, { campaignId, day: usageDay(Date.now()) })).remaining;
    expect(await s.settings()).toEqual({ dailyMessages: DEFAULT_BACKSTORY_DAILY, defaultDailyMessages: DEFAULT_BACKSTORY_DAILY });
    await start();
    await stepUntil(async () => (await s.t.run((ctx) => ctx.db.query("backstoryMessages").collect())).every((m) => m.status === "done"));
    await s.set(1);
    expect(await remaining()).toBe(0);
    expect(await code(start())).toBe("BACKSTORY_DAILY_LIMIT");
    await s.set(3);
    expect(await remaining()).toBe(2);
    expect(await code(start())).toBe("ok");
    await stepUntil(async () => (await s.t.run((ctx) => ctx.db.query("backstoryMessages").collect())).every((m) => m.status === "done"));
    expect(await s.settings()).toEqual({ dailyMessages: 3, defaultDailyMessages: DEFAULT_BACKSTORY_DAILY });
  });

  it("takes whole numbers from 1 to 500, logs each change and keeps the owner's other settings", async () => {
    const s = await setup();
    await s.as("appOwner").mutation(api.adminLorekeeper.setLimit, { change: { field: "monthlyUsd", value: 20 } });
    for (const bad of [0, -1, 501, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(await code(s.set(bad))).toBe("INVALID");
    await s.set(DEFAULT_BACKSTORY_DAILY);
    expect(await s.audit()).toEqual([]);
    await s.set(500);
    await s.set(1);
    expect(await s.audit()).toMatchObject([
      { action: "lorekeeper.set", actorId: s.users.appOwner, from: DEFAULT_BACKSTORY_DAILY, to: 500 },
      { action: "lorekeeper.set", from: 500, to: 1 },
    ]);
    const [config, ...more] = await s.t.run((ctx) => ctx.db.query("appConfig").collect());
    expect(more).toEqual([]);
    expect(config).toMatchObject({ ownerId: s.users.appOwner, lorekeeper: { monthlyUsd: 20 }, backstory: { dailyMessages: 1 } });
  });
});
