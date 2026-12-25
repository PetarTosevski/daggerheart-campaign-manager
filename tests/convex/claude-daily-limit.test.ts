// The app-wide daily cap on Claude calls, shared by map generation and photo import (plan solid-website, SW7). `fetch`
// is stubbed: no test reaches the Messages API.
import { RateLimiter } from "@convex-dev/rate-limiter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, components } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CLAUDE_CALLS_PER_DAY, CLAUDE_DAILY_LIMITS } from "../../convex/lib/claudeDailyLimit";
import { errorCode, imageBlob, key, setupWithCampaign, useAllowlist } from "./helpers";

type Setup = Awaited<ReturnType<typeof setupWithCampaign>>;
const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

/** Spends all but `left` of today's shared calls, as other users' generations would. */
async function leave(s: Setup, left: number) {
  const limiter = new RateLimiter(components.rateLimiter, CLAUDE_DAILY_LIMITS);
  type Ctx = Parameters<typeof limiter.limit>[0];
  const spent = await s.t.run((ctx) => limiter.limit(ctx as unknown as Ctx, "claudeCallsDaily", { count: CLAUDE_CALLS_PER_DAY - left }));
  expect(spent.ok).toBe(true);
}

async function setup() {
  const s = await setupWithCampaign();
  const { mapId } = await s.gm.mutation(api.combatMaps.create, { campaignId: s.campaignId, size: "medium", idempotencyKey: key() });
  const generate = (client = s.gm, prompt = "A bandit camp in a clearing") =>
    code(client.action(api.combatMapGenerate.generate, { campaignId: s.campaignId, mapId, prompt, size: "medium" }));
  const read = () => code(s.gm.action(api.photoImport.read, { campaignId: s.campaignId }));
  const uploadPhoto = async () => {
    const storageId = await s.t.run(async (ctx) => {
      const id = await ctx.storage.store(imageBlob("image/jpeg", 64));
      await (ctx.db as unknown as { patch: (id: Id<"_storage">, value: { contentType: string }) => Promise<void> }).patch(id, { contentType: "image/jpeg" });
      return id;
    });
    expect(await s.gm.mutation(api.photoImport.claim, { campaignId: s.campaignId, storageId })).toEqual({ ok: true });
  };
  return { ...s, mapId, generate, read, uploadPhoto };
}

describe("the shared daily cap on Claude calls", () => {
  useAllowlist();
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-25T18:00:00Z"));
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    fetchMock.mockReset();
    // An unusable reply: the map falls back to the keyword layout and the import to a blank form, so both calls succeed.
    fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: "{}" }] }), { status: 200 })));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("is 200 calls a day", () => {
    expect(CLAUDE_CALLS_PER_DAY).toBe(200);
  });

  it("the last call of the day goes through, then maps and imports are both refused before the API is called", async () => {
    const s = await setup();
    await leave(s, 1);
    expect(await s.generate()).toBe("ok");
    fetchMock.mockClear();
    expect(await s.generate()).toBe("CLAUDE_DAILY_LIMIT");
    await s.uploadPhoto();
    expect(await s.read()).toBe("CLAUDE_DAILY_LIMIT");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a photo import spends the same budget as a map", async () => {
    const s = await setup();
    await leave(s, 1);
    await s.uploadPhoto();
    expect(await s.read()).toBe("ok");
    expect(await s.generate()).toBe("CLAUDE_DAILY_LIMIT");
  });

  it("starts again at midnight UTC", async () => {
    const s = await setup();
    await leave(s, 0);
    vi.setSystemTime(new Date("2026-12-25T23:59:00Z"));
    expect(await s.generate()).toBe("CLAUDE_DAILY_LIMIT");
    vi.setSystemTime(new Date("2026-12-26T00:00:01Z"));
    expect(await s.generate()).toBe("ok");
  });

  it("calls that never reach Claude spend nothing: no access, a bad request, no photos, no API key", async () => {
    const s = await setup();
    await leave(s, 1);
    expect(await s.generate(s.other)).toBe("NOT_FOUND");
    expect(await s.generate(s.gm, "  ")).toBe("INVALID");
    expect(await s.read()).toBe("PHOTO_IMPORT_RULE");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await s.generate()).toBe("ok");
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    expect(await s.generate()).toBe("ok");
    expect(await s.generate()).toBe("CLAUDE_DAILY_LIMIT");
  });

  it("without an API key the keyword layout is still drawn past the cap", async () => {
    const s = await setup();
    await leave(s, 0);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await s.generate()).toBe("ok");
  });

  it("the local e2e backend is not capped", async () => {
    const s = await setup();
    await leave(s, 0);
    vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3210");
    vi.stubEnv("E2E_AUTH_ENABLED", "true");
    expect(await s.generate()).toBe("ok");
  });
});
