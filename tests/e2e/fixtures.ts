import { expect, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionArgs } from "convex/server";

import { api } from "../../convex/_generated/api";
import { PREFERENCE_DEFAULTS, UI_STATE_DEFAULTS, UI_STATE_KEYS } from "../../src/lib/config/preferences";

export const E2E_GM_EMAIL = "e2e-gm@example.test";

/**
 * The code the e2e backend "sent" to an email (it sends no email and every code is random). Read through
 * `GET /e2e/code`, gated by the e2e secret (convex/e2e.ts); the HTTP-actions port is the Convex port plus one.
 */
export async function readEmailedCode(email: string): Promise<string> {
  const url = new URL(process.env.E2E_CONVEX_URL!);
  url.port = String(Number(url.port) + 1);
  url.pathname = "/e2e/code";
  url.searchParams.set("email", email);
  url.searchParams.set("secret", process.env.E2E_AUTH_SECRET ?? "");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No e2e code for ${email}: HTTP ${res.status}`);
  return ((await res.json()) as { code: string }).code;
}

/** The signed-in user's Convex Auth token, or null before sign-in completes. */
const readToken = () => {
  const key = Object.keys(localStorage).find((k) => k.startsWith("__convexAuthJWT"));
  return key ? localStorage.getItem(key) : null;
};

/**
 * Signs in through the test form. Once signed in, the account's "Style of new maps" is set to Classic: since
 * dcm-bxp.135 a GM who never chose gets Sprites, and the specs were written for Classic maps. Specs about Sprites
 * switch their maps (or the setting) themselves. A refused sign-in (the form's alert) skips this.
 */
export async function signInAsTestGm(page: Page, email = E2E_GM_EMAIL) {
  await page.goto("/signin");
  const form = page.getByRole("form", { name: "Test sign-in" });
  // The password form focuses its first field as the page hydrates; in the middle of a `fill` that sends the text to
  // the wrong form. Fill again until both fields hold what they should.
  await expect(async () => {
    await form.getByLabel("Email").fill(email);
    await form.getByLabel("Secret").fill(process.env.E2E_AUTH_SECRET ?? "");
    await expect(form.getByLabel("Email")).toHaveValue(email, { timeout: 500 });
    await expect(form.getByLabel("Secret")).toHaveValue(process.env.E2E_AUTH_SECRET ?? "", { timeout: 500 });
  }).toPass({ timeout: 30_000 });
  await form.getByRole("button", { name: "Test sign-in" }).click();
  const token = await Promise.race([
    page.waitForFunction(readToken, null, { timeout: 30_000 }).then((handle) => handle.jsonValue()),
    form.getByRole("alert").waitFor({ timeout: 30_000 }).then(() => null),
  ]).catch(() => {
    throw new Error(`Test sign-in as ${email}: neither a token nor an error within 30 s.`);
  });
  if (!token) return;
  const client = new ConvexHttpClient(process.env.E2E_CONVEX_URL!);
  client.setAuth(token);
  // The test accounts are shared and specs sign in in parallel: each write below touches the account's one settings /
  // preferences row (or a UI-state row), so concurrent sign-ins and parallel writes of the same row ran into Convex
  // write conflicts. Read first, then write only what differs, one mutation at a time.
  const [settings, preferences, uiState] = await Promise.all([
    client.query(api.settings.get, {}),
    client.query(api.preferences.get, {}),
    client.query(api.uiState.get, {}),
  ]);
  if (settings.defaultMapStyle !== "classic") await client.mutation(api.settings.update, { defaultMapStyle: "classic" });
  // Preferences live on the account (config U6a): start every spec from the defaults so one spec's dice or text-size
  // choice never leaks into the next.
  const d = PREFERENCE_DEFAULTS;
  const defaults: FunctionArgs<typeof api.preferences.set>["change"][] = [
    { key: "dice3d", value: d.dice3d },
    { key: "diceSound", value: d.diceSound },
    { key: "diceVolume", value: d.diceVolume },
    { key: "reduceMotion", value: d.reduceMotion },
    { key: "textSize", value: d.textSize },
    { key: "spotlightPing", value: d.spotlightPing },
  ];
  for (const change of defaults) {
    if (preferences[change.key] !== change.value) await client.mutation(api.preferences.set, { change });
  }
  // UI state too (config U6e): Names, range circles, catalogue sorts and roll-panel folds live on the account now.
  const uiDefaults = UI_STATE_KEYS.map((key) => ({ key, value: UI_STATE_DEFAULTS[key] }) as FunctionArgs<typeof api.uiState.set>["change"]);
  for (const change of uiDefaults) {
    if (JSON.stringify(uiState[change.key]) !== JSON.stringify(change.value)) await client.mutation(api.uiState.set, { change });
  }
  // Leaving the sign-in page is a navigation of its own and can take longer than an assertion's 5 s on a busy machine.
  // Specs assert where they land themselves, so a page that stays here fails there.
  await page.waitForURL((url) => url.pathname !== "/signin", { timeout: 30_000 }).catch(() => undefined);
}

/** Signed-in home is the title menu; the account lives in its Settings dialog. */
export async function expectSignedInAs(page: Page, email = E2E_GM_EMAIL) {
  await expect(page).toHaveURL("/");
  await openSettings(page);
  await expect(page.getByTestId("viewer-email")).toHaveText(email);
}

export async function openSettings(page: Page) {
  await page.getByRole("navigation", { name: "Main menu" }).getByRole("button", { name: /Settings/ }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
}

/**
 * Map editor ME5: GM map edits (`combatMapEdit`, `combatMapWalls`, `combatMapAreaEdit`, `combatVision.setObjectLight`)
 * land in the map's draft; Play, the players and the HUD read the published map. Specs that seed a map through those
 * mutations call this once the seeding is done, before any page reads Play. Without a draft it does nothing.
 */
export async function publishMapDraft(client: ConvexHttpClient, args: FunctionArgs<typeof api.combatMapDraft.publish>) {
  await client.mutation(api.combatMapDraft.publish, args);
}
