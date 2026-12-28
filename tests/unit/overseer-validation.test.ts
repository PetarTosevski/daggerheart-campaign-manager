import { describe, expect, it } from "vitest";

import { connectionCode, OVERSEER_LIMITS, overseerPushRequestSchema } from "@/lib/validation/overseer";

/** Plan .omc/plans/overseer.yaml (O-D5): the notetaker's HTTP push v1 body, as the Overseer reads it. */
const session = { id: "ses_1", title: "S", profile: "ttrpg-session", status: "recording", createdAt: 1, channels: ["mic"], extra: true };
const body = (delivery: object) => ({ schemaVersion: 1, delivery });

describe("overseerPushRequestSchema", () => {
  it("drops fields it does not store and cuts long text", () => {
    const parsed = overseerPushRequestSchema.parse(
      body({
        kind: "segments",
        idempotencyKey: "ses_1:segments:0-0",
        session,
        segments: [{ id: "seg_0", sessionId: "ses_1", seq: 0, channel: "mic", text: "y".repeat(3000), startMs: 0, endMs: 5, confidence: 0.9 }],
      }),
    );
    expect(parsed.delivery).not.toHaveProperty("session.extra");
    if (parsed.delivery.kind !== "segments") throw new Error("kind");
    expect(parsed.delivery.segments[0]!.text).toHaveLength(OVERSEER_LIMITS.SEGMENT_TEXT_MAX);
    expect(parsed.delivery.segments[0]).not.toHaveProperty("confidence");
  });

  it("reads transcriptVersion on a whole transcript's batch, and only a positive whole number", () => {
    const segments = [{ id: "seg_0", sessionId: "ses_1", seq: 0, channel: "mic", text: "y", startMs: 0, endMs: 5 }];
    const batch = (transcriptVersion?: unknown) => body({ kind: "segments", idempotencyKey: "k", session, segments, ...(transcriptVersion === undefined ? {} : { transcriptVersion }) });
    expect(overseerPushRequestSchema.parse(batch(1_766_000_000_000)).delivery).toMatchObject({ transcriptVersion: 1_766_000_000_000 });
    expect(overseerPushRequestSchema.parse(batch()).delivery).not.toHaveProperty("transcriptVersion");
    for (const bad of [0, -1, 1.5, "2"]) expect(overseerPushRequestSchema.safeParse(batch(bad)).success).toBe(false);
  });

  it("keeps at most 20 sections of 50 items", () => {
    const sections = Array.from({ length: 30 }, (_, i) => ({ key: `k${i}`, title: `T${i}`, items: Array.from({ length: 80 }, () => ({ text: "x" })) }));
    const parsed = overseerPushRequestSchema.parse(body({ kind: "summary", idempotencyKey: "k", session, summary: { sessionId: "ses_1", overview: "o", sections, createdAt: 1 } }));
    if (parsed.delivery.kind !== "summary") throw new Error("kind");
    expect(parsed.delivery.summary.sections).toHaveLength(20);
    expect(parsed.delivery.summary.sections[0]!.items).toHaveLength(50);
  });

  it.each([
    ["another schemaVersion", { schemaVersion: 2, delivery: { kind: "session.start", idempotencyKey: "k", session } }],
    ["an unknown kind", body({ kind: "audio", idempotencyKey: "k", session })],
    ["an empty segment batch", body({ kind: "segments", idempotencyKey: "k", session, segments: [] })],
    ["an unknown channel", body({ kind: "segments", idempotencyKey: "k", session, segments: [{ seq: 0, channel: "radio", text: "", startMs: 0, endMs: 0 }] })],
    ["a key over 96 characters", body({ kind: "session.start", idempotencyKey: "k".repeat(97), session })],
  ])("refuses %s", (_label, value) => {
    expect(overseerPushRequestSchema.safeParse(value).success).toBe(false);
  });
});

describe("connectionCode", () => {
  it("is dh1. + base64url JSON of the url (no trailing slash) and token", () => {
    const code = connectionCode("https://x.convex.site/", "dhn_abc");
    expect(code).toMatch(/^dh1\.[A-Za-z0-9_-]+$/);
    expect(JSON.parse(atob(code.slice(4).replace(/-/g, "+").replace(/_/g, "/")))).toEqual({ url: "https://x.convex.site", token: "dhn_abc" });
  });
});
