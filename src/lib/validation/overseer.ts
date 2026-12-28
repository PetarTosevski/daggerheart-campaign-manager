import * as z from "../zod";

/**
 * The notetaker's HTTP push v1 body (plan `.omc/plans/overseer.yaml`; the contract is owned by the notetaker app,
 * packages/protocol 'HTTP push v1'). Only the fields the Overseer stores are read; unknown fields are dropped, so a
 * newer notetaker that adds fields still delivers. Text that is longer than the Overseer keeps is cut, not refused
 * (a refused delivery is never retried, and Claude's notes have no length limit on the notetaker side) (O-D5).
 */

export const OVERSEER_LIMITS = {
  TITLE_MAX: 200,
  PROFILE_MAX: 64,
  SEGMENT_TEXT_MAX: 2000,
  SPEAKER_MAX: 100,
  /** Segments per delivery: the notetaker sends batches of at most 20. */
  BATCH_MAX: 200,
  SEGMENTS_PER_SESSION: 20000,
  SECTIONS_MAX: 20,
  ITEMS_MAX: 50,
  ITEM_TEXT_MAX: 1000,
  SECTION_TITLE_MAX: 120,
  OVERVIEW_MAX: 4000,
  /** Request body, bytes. */
  BODY_MAX: 1_000_000,
  /** Live connections per campaign (O-D3). */
  CONNECTIONS_MAX: 5,
  CONNECTION_LABEL_MAX: 80,
} as const;

const L = OVERSEER_LIMITS;
const cut = (max: number) => z.string().transform((s) => s.slice(0, max));
const id = z.string().min(1).max(128);
const ms = z.number().int().nonnegative();

export const overseerSessionSchema = z.object({
  id,
  title: cut(L.TITLE_MAX),
  profile: cut(L.PROFILE_MAX),
  status: z.string().max(32),
  createdAt: ms,
  startedAt: ms.optional(),
  endedAt: ms.optional(),
});

export const overseerSegmentSchema = z.object({
  seq: z.number().int().nonnegative(),
  channel: z.enum(["mic", "system"]),
  speaker: cut(L.SPEAKER_MAX).optional(),
  text: cut(L.SEGMENT_TEXT_MAX),
  startMs: ms,
  endMs: ms,
});

const itemSchema = z.object({ text: cut(L.ITEM_TEXT_MAX) });
const sectionSchema = z.object({
  key: cut(64),
  title: cut(L.SECTION_TITLE_MAX),
  items: z.array(itemSchema).transform((items) => items.slice(0, L.ITEMS_MAX)),
});
const sectionsSchema = z.array(sectionSchema).transform((s) => s.slice(0, L.SECTIONS_MAX));

/** Stored as `ot:<key>` in `operations` (keys there are at most 100 characters). */
const key = z.string().min(1).max(96);

export const overseerDeliverySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("session.start"), idempotencyKey: key, session: overseerSessionSchema }),
  z.object({
    kind: z.literal("segments"),
    idempotencyKey: key,
    session: overseerSessionSchema,
    segments: z.array(overseerSegmentSchema).min(1).max(L.BATCH_MAX),
    /**
     * Set on every batch of a whole transcript sent at once (a recording, or a session sent again): the time of that
     * sending. The lines of the highest version replace the session's other lines (O-D8). Absent on live batches.
     */
    transcriptVersion: z.number().int().positive().optional(),
  }),
  z.object({
    kind: z.literal("notes"),
    idempotencyKey: key,
    session: overseerSessionSchema,
    notes: z.object({ version: z.number().int().positive(), coversThroughSeq: ms, sections: sectionsSchema, createdAt: ms }),
  }),
  z.object({
    kind: z.literal("summary"),
    idempotencyKey: key,
    session: overseerSessionSchema,
    summary: z.object({ overview: cut(L.OVERVIEW_MAX), sections: sectionsSchema, createdAt: ms }),
  }),
  z.object({ kind: z.literal("session.end"), idempotencyKey: key, session: overseerSessionSchema }),
]);
export type OverseerDelivery = z.infer<typeof overseerDeliverySchema>;

export const overseerPushRequestSchema = z.object({ schemaVersion: z.literal(1), delivery: overseerDeliverySchema });

/** `dh1.` + base64url(JSON {url, token}): what the GM pastes into the notetaker (its parseConnectionCode reads it). */
export const CONNECTION_CODE_PREFIX = "dh1.";

export function connectionCode(url: string, token: string): string {
  const bytes = new TextEncoder().encode(JSON.stringify({ url: url.replace(/\/+$/, ""), token }));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return CONNECTION_CODE_PREFIX + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
