# TASK-OVERSEER-O1: Overseer data, connections and the HTTP push v1 receiver

Plan `.omc/plans/overseer.yaml`, tracer O1 (wave 1). Bead dcm-comj. Status: Review (built and tested with convex-test;
not yet run against the real notetaker).

## Goal

The desktop notetaker (`/home/petar/notetaker-app`) can deliver a live session's transcript, rolling notes and final
summary to a campaign, and the GM's functions to connect it and read the result exist. No UI (O2).

## Rules implemented (from the plan)

- User decisions 2026-11-30: the transcript lives in the notes area, shown in a Journal tab named 'Overseer' that links
  the summaries. Defaults O-D1..O-D7 (GM-only; own segments table because journalEntries caps a page at 300 entries of
  500 characters; hashed revocable tokens; link to the live D10 session; limits; idempotency through `operations`;
  batched delete).
- Wire contract (the notetaker owns it): `GET /notetaker/v1/connection`, `POST /notetaker/v1/deliveries` with
  `Authorization: Bearer`, `Idempotency-Key`, body `{ schemaVersion: 1, delivery }`; answers `{ ok: true, duplicate }`,
  400 / 401 / 409 / 413 / 429. The notetaker retries 408 / 429 / 5xx and gives up on other 4xx, so over-long text is
  cut, not refused.

## What landed

### Data (convex/tables/overseer.ts, composed in convex/schema.ts)

| Table | Indexes |
|---|---|
| `overseerConnections` | `by_tokenHash`, `by_campaign` |
| `overseerSessions` | `by_campaign_started`, `by_campaign_external` |
| `overseerSegments` | `by_session_seq`, `by_campaign` |
| `overseerNotes` | `by_session_kind`, `by_campaign` |

All four are purged with the campaign (convex/cleanup.ts, children first); `overseerConnections` is excluded from the
owner's export (token hashes), the rest are exported.

### Functions (convex/overseer.ts)

| Function | Wrapper | Notes |
|---|---|---|
| `connections` | gmQuery | label, created, last used, revoked; never a token or hash |
| `createConnection` | gmMutation | returns `{ connectionId, code }` once; `dh1.` + base64url `{ url: CONVEX_SITE_URL, token }`; ≤ 5 live; 10/min per GM |
| `revokeConnection` | gmMutation | the token stops working at once |
| `sessions` | gmQuery | newest first (≤ 100), with the linked D10 session |
| `session` | gmQuery | one session, its notes and summary |
| `transcript` | gmQuery | lines in order, paginated |
| `deleteSession` | gmMutation | hidden at once, rows deleted in batches (`deleteBatch`) |
| `connectionByToken`, `ingest`, `deleteBatch` | internal | the HTTP routes (convex/overseerHttp.ts) and the batched delete |

Errors: `src/lib/errors/overseer.ts` (`OVERSEER_CONNECTION_NOT_FOUND`, `OVERSEER_CONNECTION_LIMIT`,
`OVERSEER_SESSION_NOT_FOUND`). Body validation: `src/lib/validation/overseer.ts` (unknown fields dropped, text cut).
Rate limits: `convex/lib/overseer.ts` (600 deliveries per minute per connection).

## Tests

- `tests/convex/overseer.test.ts`: the whole session through the real routes, duplicates and conflicts, a lost
  start, notes versions, cut text, the D10 link, bad tokens / bodies / sizes, revoke, campaign isolation, delete.
- `tests/convex/authz/overseer.entries.ts`: every public function, access gm.
- `tests/unit/overseer-validation.test.ts`, `tests/convex/cleanup.test.ts` (seeded), `tests/convex/schema-guard.test.ts`.
