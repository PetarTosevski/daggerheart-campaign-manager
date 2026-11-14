import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { FullConfig } from "@playwright/test";

/** Runs the Convex CLI against the local e2e backend (scripts/convex-e2e.mjs) and returns its output. */
function convexE2E(args: string[]): string {
  const env = { ...process.env, E2E_CONVEX_PORT: process.env.E2E_CONVEX_PORT ?? "3212" };
  return execFileSync(process.execPath, ["scripts/convex-e2e.mjs", ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * Points the backend's SITE_URL at this run's Next origin. `pnpm e2e:setup` sets it once for the E2E_PORT it saw, but a
 * later run may use another port; the export download (`convex/adminExport.ts`) allows only SITE_URL in its CORS
 * headers, so a stale value made the browser's fetch fail (read-only-mode.spec). Playwright starts the web servers
 * before global setup, so the backend is up here.
 */
function syncSiteUrl(baseURL: string) {
  const siteUrl = baseURL.replace(/\/+$/, "");
  const current = convexE2E(["env", "get", "SITE_URL"]).trim();
  if (current !== siteUrl) convexE2E(["env", "set", "SITE_URL", siteUrl]);
}

/**
 * Turns read-only mode off before any spec runs. Its one `appStatus` row lives in the shared e2e backend, so a run that
 * stopped inside read-only-mode.spec (killed, crashed) left every later run refusing writes with READ_ONLY_MODE and
 * refusing sign-ups. No row means read-only is off, so the table is replaced by an empty one.
 */
function resetReadOnly() {
  const dir = mkdtempSync(path.join(tmpdir(), "e2e-app-status-"));
  try {
    const file = path.join(dir, "appStatus.jsonl");
    writeFileSync(file, "");
    convexE2E(["import", "--table", "appStatus", "--replace", "-y", file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Deletes the campaigns earlier runs left behind (older than an hour; `convex/e2e.ts` `pruneCampaigns`, dcm-j91a). The
 * e2e backend lifts the campaign caps, so every `campaigns.create` read every live campaign: with thousands kept from
 * earlier runs, creating one through the UI took over 5 s. The first run deletes 500 and the rest follow in the
 * background, oldest first.
 */
function pruneCampaigns() {
  convexE2E(["run", "e2e:pruneCampaigns"]);
}

// Refuses to run e2e against anything but the local test backend.
export default function globalSetup(config: FullConfig) {
  const url = process.env.E2E_CONVEX_URL ?? "";
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) {
    throw new Error(
      `E2E needs the local Convex backend; got "${url}". Run \`pnpm e2e:setup\` first.`,
    );
  }
  if (!process.env.E2E_AUTH_SECRET) {
    throw new Error("E2E_AUTH_SECRET is missing. Run `pnpm e2e:setup` first.");
  }
  const baseURL = config.projects[0]?.use.baseURL;
  if (baseURL) syncSiteUrl(baseURL);
  resetReadOnly();
  pruneCampaigns();
}
