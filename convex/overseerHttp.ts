import { OVERSEER_LIMITS } from "../src/lib/validation/overseer";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { sha256Hex } from "./lib/overseer";

/**
 * HTTP push v1 for the desktop notetaker (plan `.omc/plans/overseer.yaml`; contract: notetaker-app packages/protocol).
 * The caller is the notetaker's Electron main process, not a browser, so there is no CORS. The bearer token is a
 * connection token (convex/overseer.ts createConnection), looked up by its SHA-256; it is never logged.
 *   GET  /notetaker/v1/connection  -> 200 { schemaVersion: 1, target: { kind: 'campaign', name } } | 401
 *   POST /notetaker/v1/deliveries  -> 200 { ok: true, duplicate } | 400 | 401 | 409 | 413 | 429
 */

const HEADERS = { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

const fail = (status: number, code: string) => json(status, { ok: false, code });

/** The SHA-256 of the bearer token, or null when the header is missing or malformed. */
async function bearerHash(request: Request): Promise<string | null> {
  const match = /^Bearer ([\x21-\x7e]{16,512})$/.exec(request.headers.get("Authorization") ?? "");
  return match ? sha256Hex(match[1]!) : null;
}

export const connection = httpAction(async (ctx, request) => {
  const tokenHash = await bearerHash(request);
  if (tokenHash === null) return fail(401, "UNAUTHENTICATED");
  const found = await ctx.runQuery(internal.overseer.connectionByToken, { tokenHash });
  if (found === null) return fail(401, "UNAUTHENTICATED");
  return json(200, { schemaVersion: 1, target: { kind: "campaign", name: found.campaignName } });
});

export const deliveries = httpAction(async (ctx, request) => {
  const tokenHash = await bearerHash(request);
  if (tokenHash === null) return fail(401, "UNAUTHENTICATED");
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > OVERSEER_LIMITS.BODY_MAX) return fail(413, "TOO_LARGE");
  const body = await request.text();
  if (body.length > OVERSEER_LIMITS.BODY_MAX) return fail(413, "TOO_LARGE");
  const result = await ctx.runMutation(internal.overseer.ingest, { tokenHash, body });
  switch (result.status) {
    case "ok":
      return json(200, { ok: true, duplicate: result.duplicate });
    case "unauthorized":
      return fail(401, "UNAUTHENTICATED");
    case "invalid":
      return fail(400, "INVALID");
    case "conflict":
      return fail(409, "IDEMPOTENCY_MISMATCH");
    case "rate_limited":
      return fail(429, "RATE_LIMITED");
  }
});
