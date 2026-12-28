import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { errorCode, setupWithCampaign } from "./helpers";

/**
 * The Overseer (plan `.omc/plans/overseer.yaml`, O1): connections and the notetaker's HTTP push v1, end to end through
 * the real HTTP routes. Authorization of the public functions is in authz/overseer.entries.ts.
 */

const SITE = "https://happy-otter-123.convex.site";

beforeEach(() => {
  vi.stubEnv("CONVEX_SITE_URL", SITE);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** What the notetaker's parseConnectionCode reads from a dh1. code. */
function decode(code: string): { url: string; token: string } {
  expect(code.startsWith("dh1.")).toBe(true);
  const b64 = code.slice(4).replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(atob(b64)) as { url: string; token: string };
}

const session = (extra: Record<string, unknown> = {}) => ({
  id: "ses_6d1c0c1e-6a0f-4a5e-9b67-1f3f1c1a2b3c",
  title: "Session at the forest camp",
  profile: "ttrpg-session",
  status: "recording",
  channels: ["mic"],
  sttEngine: "whisper",
  languages: [],
  createdAt: 1_000,
  startedAt: 1_000,
  shareWith: ["dualityheart"],
  ...extra,
});
const seg = (seq: number, text = `Line ${seq}`) => ({
  id: `seg_${seq}`,
  sessionId: session().id,
  seq,
  channel: seq % 2 === 0 ? "mic" : "system",
  text,
  startMs: seq * 1000,
  endMs: seq * 1000 + 800,
});
const sections = [{ key: "npcs", title: "NPCs met", items: [{ text: "The Lieutenant", sourceSegmentIds: ["seg_0"] }] }];
const S = session().id;
const deliveries = {
  start: { kind: "session.start", idempotencyKey: `${S}:start`, session: session() },
  seg0: { kind: "segments", idempotencyKey: `${S}:segments:0-1`, session: session(), segments: [seg(0), seg(1)] },
  seg2: { kind: "segments", idempotencyKey: `${S}:segments:2-2`, session: session(), segments: [seg(2)] },
  notes: { kind: "notes", idempotencyKey: `${S}:notes:1`, session: session(), notes: { sessionId: S, version: 1, coversThroughSeq: 2, sections, createdAt: 5 } },
  end: { kind: "session.end", idempotencyKey: `${S}:end`, session: session({ status: "done", endedAt: 9_000 }) },
  summary: {
    kind: "summary",
    idempotencyKey: `${S}:summary`,
    session: session({ status: "done", endedAt: 9_000 }),
    summary: { sessionId: S, overview: "The party took the camp.", sections, createdAt: 10 },
  },
} as const;

async function setup() {
  const base = await setupWithCampaign();
  const { code } = await base.gm.mutation(api.overseer.createConnection, { campaignId: base.campaignId, label: "Laptop" });
  const { token, url } = decode(code);
  const post = (delivery: unknown, init: { token?: string; key?: string; body?: string } = {}) =>
    base.t.fetch("/notetaker/v1/deliveries", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${init.token ?? token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": init.key ?? (delivery as { idempotencyKey: string }).idempotencyKey,
      },
      body: init.body ?? JSON.stringify({ schemaVersion: 1, delivery }),
    });
  const sessionsOf = () => base.gm.query(api.overseer.sessions, { campaignId: base.campaignId });
  return { ...base, token, url, post, sessionsOf };
}

describe("Overseer connections", () => {
  it("returns a dh1. code with the site url and a token; stores only the token's hash", async () => {
    const { t, gm, campaignId, token, url } = await setup();
    expect(url).toBe(SITE);
    expect(token).toMatch(/^dhn_[A-Za-z0-9_-]{43}$/);
    const rows = await t.run((ctx) => ctx.db.query("overseerConnections").collect());
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
    const listed = await gm.query(api.overseer.connections, { campaignId });
    expect(listed).toEqual([{ _id: rows[0]!._id, label: "Laptop", createdAt: expect.any(Number) }]);
  });

  it("GET /notetaker/v1/connection names the campaign for a live token and 401s otherwise", async () => {
    const { t, gm, campaignId, token } = await setup();
    const get = (auth?: string) => t.fetch("/notetaker/v1/connection", { method: "GET", headers: auth ? { Authorization: auth } : {} });
    const ok = await get(`Bearer ${token}`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ schemaVersion: 1, target: { kind: "campaign", name: "Test" } });
    expect((await get()).status).toBe(401);
    expect((await get("Bearer dhn_not_a_real_token_000000000")).status).toBe(401);

    const [conn] = await gm.query(api.overseer.connections, { campaignId });
    await gm.mutation(api.overseer.revokeConnection, { campaignId, connectionId: conn!._id });
    expect((await get(`Bearer ${token}`)).status).toBe(401);
    expect(await gm.query(api.overseer.connections, { campaignId })).toEqual([expect.objectContaining({ revokedAt: expect.any(Number) })]);
  });

  it("caps live connections per campaign", async () => {
    const { gm, campaignId } = await setup();
    for (let i = 0; i < 4; i++) await gm.mutation(api.overseer.createConnection, { campaignId });
    const sixth = gm.mutation(api.overseer.createConnection, { campaignId });
    await expect(sixth).rejects.toSatisfy((e) => errorCode(e) === "OVERSEER_CONNECTION_LIMIT");
  });

  it("refuses a connection id of another table or campaign", async () => {
    const { gm, campaignId } = await setup();
    await expect(gm.mutation(api.overseer.revokeConnection, { campaignId, connectionId: "nope" })).rejects.toSatisfy(
      (e) => errorCode(e) === "OVERSEER_CONNECTION_NOT_FOUND",
    );
  });
});

describe("POST /notetaker/v1/deliveries", () => {
  it("applies a whole session: start, lines, notes, end, summary", async () => {
    const { gm, campaignId, post, sessionsOf } = await setup();
    for (const d of Object.values(deliveries)) {
      const res = await post(d);
      expect(res.status, d.kind).toBe(200);
      expect(await res.json()).toEqual({ ok: true, duplicate: false });
    }
    const [listed] = await sessionsOf();
    expect(listed).toMatchObject({ title: "Session at the forest camp", profile: "ttrpg-session", status: "ended", startedAt: 1_000, endedAt: 9_000, linked: null });

    const detail = await gm.query(api.overseer.session, { campaignId, overseerSessionId: listed!._id });
    expect(detail.notes).toMatchObject({ version: 1, sections: [{ key: "npcs", title: "NPCs met", items: [{ text: "The Lieutenant" }] }] });
    expect(detail.summary).toMatchObject({ overview: "The party took the camp." });

    const lines = await gm.query(api.overseer.transcript, { campaignId, overseerSessionId: listed!._id, paginationOpts: { numItems: 10, cursor: null } });
    expect(lines.page.map((l) => [l.seq, l.channel, l.text])).toEqual([
      [0, "mic", "Line 0"],
      [1, "system", "Line 1"],
      [2, "mic", "Line 2"],
    ]);
  });

  it("answers a repeated key as a duplicate and changes nothing; the same key with another body is a conflict", async () => {
    const { t, post } = await setup();
    await post(deliveries.start);
    await post(deliveries.seg0);
    const again = await post(deliveries.seg0);
    expect(await again.json()).toEqual({ ok: true, duplicate: true });
    expect(await t.run((ctx) => ctx.db.query("overseerSegments").collect())).toHaveLength(2);

    const changed = { ...deliveries.seg0, segments: [seg(0, "Edited"), seg(1)] };
    expect((await post(changed)).status).toBe(409);
    const texts = (await t.run((ctx) => ctx.db.query("overseerSegments").collect())).map((s) => s.text);
    expect(texts).toEqual(["Line 0", "Line 1"]);
  });

  it("creates the session from any delivery (a lost start) and keeps lines unique per seq", async () => {
    const { t, post, sessionsOf } = await setup();
    await post(deliveries.seg0);
    await post({ ...deliveries.seg0, idempotencyKey: `${S}:segments:0-1:retry` });
    expect(await sessionsOf()).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query("overseerSegments").collect())).toHaveLength(2);
  });

  it("keeps the newest notes when an older version arrives late", async () => {
    const { gm, campaignId, post, sessionsOf } = await setup();
    const v2 = { ...deliveries.notes, idempotencyKey: `${S}:notes:2`, notes: { ...deliveries.notes.notes, version: 2, sections: [] } };
    await post(v2);
    await post(deliveries.notes);
    const [s] = await sessionsOf();
    expect((await gm.query(api.overseer.session, { campaignId, overseerSessionId: s!._id })).notes).toMatchObject({ version: 2, sections: [] });
  });

  it("cuts over-long text instead of refusing it", async () => {
    const { t, post } = await setup();
    await post({ ...deliveries.seg2, segments: [seg(2, "x".repeat(5000))] });
    const [row] = await t.run((ctx) => ctx.db.query("overseerSegments").collect());
    expect(row!.text).toHaveLength(2000);
  });

  it("links the session to the D10 session that is live when it starts", async () => {
    const { t, campaignId, post, sessionsOf } = await setup();
    const sessionId = await t.run(async (ctx) => {
      const id: Id<"sessions"> = await ctx.db.insert("sessions", { campaignId, n: 6, status: "live", title: "Ambush", startedAt: 500, createdAt: 1, updatedAt: 1 });
      return id;
    });
    await post(deliveries.start);
    expect((await sessionsOf())[0]!.linked).toEqual({ sessionId, n: 6, title: "Ambush" });
  });

  it("links a recording sent later to the D10 session it was recorded during, not to the one live when it arrives", async () => {
    const { t, campaignId, post, sessionsOf } = await setup();
    const played = await t.run(async (ctx) => {
      const id: Id<"sessions"> = await ctx.db.insert("sessions", { campaignId, n: 6, status: "played", title: "Ambush", startedAt: 500, endedAt: 8_000, createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("sessions", { campaignId, n: 7, status: "live", startedAt: 50_000, createdAt: 2, updatedAt: 2 });
      await ctx.db.insert("sessions", { campaignId, n: 8, status: "planned", createdAt: 3, updatedAt: 3 });
      return id;
    });
    // A lost start: the first delivery is the recording's lines, long after it ended.
    await post({ ...deliveries.seg0, session: session({ status: "done", endedAt: 9_000 }), transcriptVersion: 60_000 });
    expect((await sessionsOf())[0]!.linked).toEqual({ sessionId: played, n: 6, title: "Ambush" });
  });

  it("links nothing when no D10 session ran during the recording", async () => {
    const { t, campaignId, post, sessionsOf } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.insert("sessions", { campaignId, n: 5, status: "played", startedAt: 100, endedAt: 900, createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("sessions", { campaignId, n: 6, status: "live", startedAt: 50_000, createdAt: 2, updatedAt: 2 });
      await ctx.db.insert("sessions", { campaignId, n: 7, status: "planned", createdAt: 3, updatedAt: 3 });
    });
    await post({ ...deliveries.seg0, session: session({ status: "done", endedAt: 9_000 }) });
    expect((await sessionsOf())[0]!.linked).toBeNull();
  });

  it("replaces the lines when the whole transcript is sent again, and drops what is older (O-D8)", async () => {
    vi.useFakeTimers();
    try {
      const { t, gm, campaignId, post, sessionsOf } = await setup();
      const shown = async () => {
        const [s] = await sessionsOf();
        const lines = await gm.query(api.overseer.transcript, { campaignId, overseerSessionId: s!._id, paginationOpts: { numItems: 50, cursor: null } });
        return lines.page.map((l) => `${l.seq} ${l.speaker ?? "-"} ${l.text}`);
      };
      const stored = () => t.run(async (ctx) => (await ctx.db.query("overseerSegments").collect()).length);
      const whole = (version: number, texts: string[], speaker: string, title = "Session at the forest camp") => ({
        kind: "segments",
        idempotencyKey: `${S}:${version}:segments:0-${texts.length - 1}`,
        session: session({ status: "done", endedAt: 9_000, title }),
        segments: texts.map((text, i) => ({ ...seg(i, text), speaker })),
        transcriptVersion: version,
      });

      // Live lines first, then the recording's transcript with names.
      await post(deliveries.seg0);
      await post(deliveries.seg2);
      expect(await shown()).toEqual(["0 - Line 0", "1 - Line 1", "2 - Line 2"]);
      expect(await (await post(whole(100, ["First a", "First b"], "Speaker 1"))).json()).toEqual({ ok: true, duplicate: false });
      expect(await shown()).toEqual(["0 Speaker 1 First a", "1 Speaker 1 First b"]);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await stored()).toBe(2);

      // Sent again after naming the speaker and transcribing again: fewer lines, a new title.
      await post(whole(200, ["Second a"], "Ана", "The forest camp"));
      expect(await shown()).toEqual(["0 Ана Second a"]);
      expect((await sessionsOf())[0]!.title).toBe("The forest camp");
      // A second batch of the same sending adds to it; a repeated line is not stored twice.
      await post({ ...whole(200, ["Second a"], "Ана"), idempotencyKey: `${S}:200:segments:1-1`, segments: [{ ...seg(0, "Second a"), speaker: "Ана" }, { ...seg(1, "Second b"), speaker: "Ана" }] });
      expect(await shown()).toEqual(["0 Ана Second a", "1 Ана Second b"]);

      // An older sending arriving late, and a live batch, are acknowledged and change nothing.
      expect((await post({ ...whole(150, ["Late a", "Late b", "Late c"], "Speaker 1"), idempotencyKey: `${S}:150:late` })).status).toBe(200);
      expect((await post({ ...deliveries.seg2, idempotencyKey: `${S}:segments:late` })).status).toBe(200);
      expect(await shown()).toEqual(["0 Ана Second a", "1 Ана Second b"]);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await stored()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("deletes a replaced transcript of more than one batch", async () => {
    vi.useFakeTimers();
    try {
      const { t, campaignId, post } = await setup();
      await post({ ...deliveries.seg0, transcriptVersion: 100 });
      await t.run(async (ctx) => {
        const s = (await ctx.db.query("overseerSessions").first())!;
        for (let seq = 2; seq < 1100; seq++) {
          await ctx.db.insert("overseerSegments", { campaignId, overseerSessionId: s._id, seq, channel: "mic", text: "x", startMs: seq, endMs: seq, transcriptVersion: 100 });
        }
      });
      await post({ ...deliveries.seg2, idempotencyKey: `${S}:200:segments`, transcriptVersion: 200 });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const left = await t.run(async (ctx) => (await ctx.db.query("overseerSegments").collect()).map((r) => r.transcriptVersion));
      expect(left).toEqual([200]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["no bearer", { token: "" }, 401],
    ["unknown token", { token: "dhn_unknown_token_0000000000000" }, 401],
    ["not JSON", { body: "{" }, 400],
    ["wrong schemaVersion", { body: JSON.stringify({ schemaVersion: 2, delivery: deliveries.start }) }, 400],
    ["unknown kind", { body: JSON.stringify({ schemaVersion: 1, delivery: { ...deliveries.start, kind: "audio" } }) }, 400],
  ])("answers %s with %i", async (_label, init, status) => {
    const { post } = await setup();
    expect((await post(deliveries.start, init)).status).toBe(status);
  });

  it("refuses a body over 1 MB", async () => {
    const { post } = await setup();
    expect((await post(deliveries.start, { body: "x".repeat(1_000_001) })).status).toBe(413);
  });

  it("stops accepting a revoked token", async () => {
    const { gm, campaignId, post } = await setup();
    const [conn] = await gm.query(api.overseer.connections, { campaignId });
    await gm.mutation(api.overseer.revokeConnection, { campaignId, connectionId: conn!._id });
    expect((await post(deliveries.start)).status).toBe(401);
  });

  it("keeps one campaign's token out of another campaign", async () => {
    const a = await setup();
    const b = await setup();
    await a.post(deliveries.start);
    expect(await b.sessionsOf()).toEqual([]);
    expect(await a.sessionsOf()).toHaveLength(1);
  });
});

describe("deleteSession", () => {
  it("hides the session at once and removes its rows in batches", async () => {
    vi.useFakeTimers();
    try {
      const { t, gm, campaignId, post, sessionsOf } = await setup();
      for (const d of Object.values(deliveries)) await post(d);
      const [s] = await sessionsOf();
      await gm.mutation(api.overseer.deleteSession, { campaignId, overseerSessionId: s!._id });
      expect(await sessionsOf()).toEqual([]);
      await expect(gm.query(api.overseer.session, { campaignId, overseerSessionId: s!._id })).rejects.toSatisfy(
        (e) => errorCode(e) === "OVERSEER_SESSION_NOT_FOUND",
      );
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const left = await t.run(async (ctx) => ({
        sessions: (await ctx.db.query("overseerSessions").collect()).length,
        segments: (await ctx.db.query("overseerSegments").collect()).length,
        notes: (await ctx.db.query("overseerNotes").collect()).length,
      }));
      expect(left).toEqual({ sessions: 0, segments: 0, notes: 0 });
      // A late delivery for the deleted session starts a new one rather than failing.
      expect((await post({ ...deliveries.start, idempotencyKey: `${S}:start:late` })).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});

