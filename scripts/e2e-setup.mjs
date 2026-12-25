// One-time setup of the local Convex backend used by the e2e tests.
// Idempotent: re-running keeps the existing keys and secret.
//
//   pnpm e2e:setup
//
// The e2e backend is the project's local, account-free Convex deployment
// (CONVEX_AGENT_MODE=anonymous). It never touches a cloud deployment.
// Respects E2E_PORT / E2E_CONVEX_PORT (see docs/testing.md).
//
// The Lorekeeper (D13 L9): turns on its fake model (LOREKEEPER_FAKE_MODEL, which
// convex/lib/claude.ts honours only on this local e2e deployment, so no test
// ever calls the real API) and ingests the invented mini-book
// (tests/fixtures/lorekeeper/mini-book.txt, no rulebook text) as the core book.
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { e2ePorts } from "./e2e-ports.mjs";

const ENV_FILE = ".env.e2e.local";
const E2E_GM_EMAIL = "e2e-gm@example.test";
// One email per sign-in method: an email first used by the test sign-in cannot
// sign up with a password (docs/testing.md). Sign-up is open, so accounts need
// no listing; this documents who uses which method. Test sign-in: the GM
// (e2e-gm@) and two players (e2e-player@, and e2e-player2@, the second player /
// outsider). Email + password: specs that sign up (signup.spec.ts, players.spec.ts,
// auth-session-ended.spec.ts, auth.spec.ts) make a fresh random @example.test
// address per run, so no run depends on another's password.

function readEnvFile() {
  if (!existsSync(ENV_FILE)) return {};
  return Object.fromEntries(
    readFileSync(ENV_FILE, "utf8")
      .split("\n")
      .filter((line) => line.includes("=") && !line.startsWith("#"))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
}

// Runs through scripts/convex-e2e.mjs, which targets the e2e backend and
// protects .env.local.
function convex(args, positional = []) {
  const argv = ["scripts/convex-e2e.mjs", ...args];
  if (positional.length > 0) argv.push("--", ...positional);
  return execFileSync("node", argv, { encoding: "utf8" });
}

const file = readEnvFile();
const secret = file.E2E_AUTH_SECRET || randomBytes(16).toString("hex");
writeFileSync(
  ENV_FILE,
  [
    "# Local e2e Convex backend (written by scripts/e2e-setup.mjs; git-ignored).",
    "CONVEX_DEPLOYMENT=anonymous:anonymous-agent",
    `E2E_AUTH_SECRET=${secret}`,
    "",
  ].join("\n"),
);

// Push functions once so the deployment exists and the URL is known. The first push looks up the latest local backend
// version online, which fails now and then when several setups start together (CI's shard jobs, worktrees): try again.
for (let attempt = 1; ; attempt++) {
  try {
    convex(["dev", "--once", "--typecheck=disable", "--tail-logs", "disable"]);
    break;
  } catch (error) {
    const network = /Failed to fetch latest backend version|Failed to download|fetch failed|ETIMEDOUT|ECONNRESET/.test(String(error.stderr ?? error));
    if (!network || attempt === 4) throw error;
    console.warn(`e2e-setup: the Convex CLI could not reach its download server; attempt ${attempt + 1} of 4 in ${attempt * 10} s.`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 10_000);
  }
}

// `--include-values`: since convex 1.48 the CLI lists names only for agents, and this script always runs as one.
const existing = convex(["env", "list", "--include-values"]);
const vars = {
  // Only OAuth redirects use it; the e2e tests sign in with the test form.
  SITE_URL: `http://localhost:${e2ePorts().next}`,
  E2E_AUTH_ENABLED: "true",
  E2E_AUTH_SECRET: secret,
  // Canned answers instead of the Messages API (honoured only on this deployment).
  LOREKEEPER_FAKE_MODEL: "true",
  // The test accounts ask far more than 40 questions a day across repeated runs;
  // the cap itself is tested with a lowered campaign budget (lorekeeper-flow).
  LOREKEEPER_DAILY_QUESTIONS: "1000",
};
if (!/^JWT_PRIVATE_KEY=/m.test(existing) || !/^JWKS=/m.test(existing)) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  vars.JWT_PRIVATE_KEY = privateKey
    .export({ type: "pkcs8", format: "pem" })
    .trimEnd()
    .replace(/\n/g, " ");
  vars.JWKS = JSON.stringify({
    keys: [{ use: "sig", alg: "RS256", ...publicKey.export({ format: "jwk" }) }],
  });
}
for (const [name, value] of Object.entries(vars)) {
  convex(["env", "set"], [name, value]);
}
// The shared test GM keeps every campaign each run creates: lift the campaign caps (AD5a) on this backend only.
convex(["run"], ["e2e:raiseCampaignCaps"]);
// The mini-book as the core book (re-running replaces its chunks).
execFileSync(
  process.execPath,
  ["scripts/lorekeeper-ingest.mjs", "core", "tests/fixtures/lorekeeper/mini-book.txt", "--e2e"],
  { stdio: "inherit" },
);
console.log(`e2e backend ready; test GM is ${E2E_GM_EMAIL}; Lorekeeper fake model on, mini-book ingested`);
