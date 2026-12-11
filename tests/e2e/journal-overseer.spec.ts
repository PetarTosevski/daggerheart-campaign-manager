import { expect as baseExpect, test, type Page } from "@playwright/test";

import { gmAndPlayer, type LiveTable } from "./live";

// Overseer e2e (plan .omc/plans/ready-batch-1211.yaml, RD3; bead dcm-comj.1): the Journal's Overseer sub-tab
// (src/components/journal/overseer/) is the GM's only; 'Connect notetaker' shows the dh1. code once; a delivery the
// desktop notetaker POSTs to /notetaker/v1/deliveries (convex/http.ts, convex/overseerHttp.ts) shows up in the open
// tab without a reload. The notetaker is played by fetch() from the test with the token inside the code.

test.describe.configure({ mode: "serial", timeout: 180_000 });
// The machine runs many tracers at once; live data can take longer than the default 5 s to arrive.
const expect = baseExpect.configure({ timeout: 15_000 });

/** Screenshots for the visual pass against reference/designs/journal/journal_views.jpg (docs/tasks/TASK-RD3.md). */
const SHOTS = "test-results/visual/RD3";

let table: LiveTable;
/** The code the GM got from Connect (test 2), used by the delivery tests. */
let code = "";

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  table = await gmAndPlayer(browser);
});

test.afterAll(async () => {
  await table?.close();
});

const journal = (query = "") => `/campaigns/${table.campaignId}/journal${query}`;
const tabs = (page: Page) => page.getByRole("tablist", { name: "Journal" });
const connectCard = (page: Page) => page.getByRole("complementary", { name: "Notetaker sessions" });

async function openOverseer(page: Page) {
  await page.goto(journal("?tab=overseer"));
  await expect(page.getByRole("heading", { level: 1, name: "Journal" })).toBeVisible();
  await expect(tabs(page).getByRole("tab", { name: "Overseer" })).toHaveAttribute("aria-selected", "true");
}

/** The token inside a dh1. code (base64url JSON { url, token }; src/lib/validation/overseer.ts connectionCode). */
function decodeCode(value: string): { url: string; token: string } {
  expect(value.startsWith("dh1.")).toBe(true);
  return JSON.parse(Buffer.from(value.slice(4), "base64url").toString("utf8")) as { url: string; token: string };
}

/** The local backend's HTTP-actions origin: the Convex port plus one (as tests/e2e/fixtures.ts readEmailedCode). */
function siteUrl(path: string): string {
  const url = new URL(process.env.E2E_CONVEX_URL!);
  url.port = String(Number(url.port) + 1);
  url.pathname = path;
  return url.toString();
}

const SESSION = { id: `e2e-${crypto.randomUUID().slice(0, 8)}`, title: "Ambush at the Forest Camp", profile: "ttrpg-session", status: "recording", createdAt: Date.now() - 60_000 };

/** POSTs one HTTP push v1 delivery as the notetaker does. */
async function deliver(delivery: Record<string, unknown>, token = decodeCode(code).token) {
  return fetch(siteUrl("/notetaker/v1/deliveries"), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ schemaVersion: 1, delivery: { idempotencyKey: crypto.randomUUID(), session: SESSION, ...delivery } }),
  });
}

test("the GM sees the Overseer sub-tab with its empty state", async () => {
  const { gm } = table;
  await openOverseer(gm);
  await expect(gm.getByRole("heading", { name: "No notetaker sessions yet" })).toBeVisible();
  await expect(connectCard(gm).getByRole("button", { name: "Connect notetaker" })).toBeVisible();
});

test("a player has no Overseer sub-tab, and ?tab=overseer opens Sessions", async () => {
  const { player } = table;
  await player.goto(journal("?tab=overseer"));
  await expect(player.getByRole("heading", { level: 1, name: "Journal" })).toBeVisible();
  await expect(tabs(player).getByRole("tab", { name: /^Sessions/ })).toHaveAttribute("aria-selected", "true");
  await expect(tabs(player).getByRole("tab", { name: "Overseer" })).toHaveCount(0);
  await expect(player.getByRole("complementary", { name: "Notetaker sessions" })).toHaveCount(0);
});

test("Connect shows the code once: Done or a reload hides it, the connection stays listed", async () => {
  const { gm } = table;
  await openOverseer(gm);
  await connectCard(gm).getByRole("button", { name: "Connect notetaker" }).click();
  const field = connectCard(gm).getByRole("textbox", { name: /It is shown only once/ });
  await expect(field).toHaveValue(/^dh1\./);
  code = await field.inputValue();
  expect(decodeCode(code).token).toMatch(/^dhn_/);
  const connections = connectCard(gm).getByRole("list", { name: "Notetaker connections" });
  await expect(connections.getByRole("listitem")).toHaveCount(1);
  await expect(connections).toContainText("not used yet");

  await connectCard(gm).getByRole("button", { name: "Done" }).click();
  await expect(field).toHaveCount(0);
  await expect(connectCard(gm).getByRole("button", { name: "Connect another" })).toBeVisible();

  await gm.reload();
  await expect(connectCard(gm).getByRole("list", { name: "Notetaker connections" }).getByRole("listitem")).toHaveCount(1);
  await expect(connectCard(gm).getByRole("textbox")).toHaveCount(0);
  await expect(gm.getByText(code)).toHaveCount(0);
});

test("the code connects: GET /notetaker/v1/connection names the campaign", async () => {
  const res = await fetch(siteUrl("/notetaker/v1/connection"), { headers: { Authorization: `Bearer ${decodeCode(code).token}` } });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ schemaVersion: 1, target: { kind: "campaign", name: table.campaignName } });
});

test("a session the notetaker starts appears live in the open tab, with the transcript as it arrives", async () => {
  const { gm } = table;
  await openOverseer(gm);
  await expect(gm.getByRole("heading", { name: "No notetaker sessions yet" })).toBeVisible();

  expect((await deliver({ kind: "session.start" })).status).toBe(200);
  const list = connectCard(gm).getByRole("list", { name: "Notetaker sessions" });
  await expect(list.getByRole("button", { name: /Ambush at the Forest Camp/ })).toContainText("Live");
  await expect(gm.getByRole("heading", { level: 2, name: /Ambush at the Forest Camp/ })).toContainText("Recording");

  const segments = [
    { seq: 0, channel: "mic", speaker: "GM", text: "The cart tracks lead off the road.", startMs: 5_000, endMs: 8_000 },
    { seq: 1, channel: "system", text: "I follow them into the wood.", startMs: 65_000, endMs: 67_000 },
  ];
  expect((await deliver({ kind: "segments", segments })).status).toBe(200);
  const transcript = gm.getByRole("list", { name: "Transcript" });
  await expect(transcript.getByRole("listitem")).toHaveCount(2);
  await expect(transcript.getByRole("listitem").first()).toContainText("0:05");
  await expect(transcript.getByRole("listitem").first()).toContainText("Room");
  await expect(transcript.getByRole("listitem").first()).toContainText("GM: The cart tracks lead off the road.");
  await expect(transcript.getByRole("listitem").nth(1)).toContainText("Call");
  await expect(transcript.getByRole("listitem").nth(1)).toContainText("I follow them into the wood.");
  await gm.setViewportSize({ width: 1440, height: 900 });
  await gm.screenshot({ path: `${SHOTS}/overseer-live-1440x900.png`, fullPage: true });
});

test("a repeated delivery is applied once", async () => {
  const { gm } = table;
  const key = crypto.randomUUID();
  const segments = [{ seq: 2, channel: "mic", text: "Roll with Hope.", startMs: 70_000, endMs: 71_000 }];
  const first = await deliver({ kind: "segments", idempotencyKey: key, segments });
  expect(await first.json()).toEqual({ ok: true, duplicate: false });
  const again = await deliver({ kind: "segments", idempotencyKey: key, segments });
  expect(await again.json()).toEqual({ ok: true, duplicate: true });
  await expect(gm.getByRole("list", { name: "Transcript" }).getByRole("listitem")).toHaveCount(3);
});

test("live notes, then the summary and the end arrive in the open tab", async () => {
  const { gm } = table;
  const notesCard = gm.getByRole("region", { name: "Live notes" });
  await expect(notesCard).toContainText("Notes appear every few minutes");
  const notes = { version: 1, coversThroughSeq: 2, createdAt: Date.now(), sections: [{ key: "threads", title: "Threads", items: [{ text: "Tamsin wants her axe back." }] }] };
  expect((await deliver({ kind: "notes", notes })).status).toBe(200);
  await expect(notesCard).toContainText("Tamsin wants her axe back.");

  const summary = { overview: "The party found the bandit camp.", createdAt: Date.now(), sections: [{ key: "loot", title: "Loot", items: [{ text: "Tamsin's axe" }] }] };
  expect((await deliver({ kind: "summary", summary })).status).toBe(200);
  expect((await deliver({ kind: "session.end", session: { ...SESSION, status: "ended", endedAt: Date.now() } })).status).toBe(200);
  const summaryCard = gm.getByRole("region", { name: "Summary" });
  await expect(summaryCard).toContainText("The party found the bandit camp.");
  await expect(summaryCard).toContainText("Tamsin's axe");
  await expect(gm.getByRole("region", { name: "Notes during play" })).toContainText("Tamsin wants her axe back.");
  await expect(gm.getByRole("heading", { level: 2, name: /Ambush at the Forest Camp/ })).toContainText("Ended");
  await gm.screenshot({ path: `${SHOTS}/overseer-ended-1440x900.png`, fullPage: true });
});

test("a revoked code gets 401", async () => {
  const { gm } = table;
  const connections = connectCard(gm).getByRole("list", { name: "Notetaker connections" });
  await connections.getByRole("button", { name: "Revoke" }).click();
  await expect(connections).toContainText("revoked");
  const res = await deliver({ kind: "session.start" });
  expect(res.status).toBe(401);
});
