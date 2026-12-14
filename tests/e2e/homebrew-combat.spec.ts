import { expect, test, type Page } from "@playwright/test";
import type { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";
import type { FeatureMode } from "../../src/lib/admin/config";
import { cardEffect } from "../../src/lib/srd/card-effects";
import { expectNoSeriousA11yViolations } from "./a11y";
import { signInAsTestGm } from "./fixtures";
import { hudScene } from "./hud/helpers";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { convexAs } from "./visual/helpers";

// Plan homebrew HB15 (docs/tasks/TASK-HB15.md): the player's Combat Map is open with Vicious Entangle in the hand. The GM
// copies the card (replacing the original), changes its text and gives its use a choice before it runs. Without a reload
// the hand's face shows the campaign's text and the Homebrew mark, and Use asks the new choice in the picking panel.
// The `homebrew` switch starts at Only me: the shared e2e owner turns it on for everyone and puts it back in `finally`.

test.use({ actionTimeout: 30_000 });

const CARD = "Vicious Entangle";
const NEW_TEXT = "Homebrew: the vines ask which thorns to grow before they lash a target within Far range.";
const CHOICE = "Pick the thorns";

const hand = (page: Page) => page.getByTestId("hud-hand");
const fanCard = (page: Page) => hand(page).getByTestId("hud-hand-card").filter({ has: page.getByRole("heading", { name: CARD, exact: true }) });

test("a copied card with an added choice: the open hand changes live, marked Homebrew, and Use asks the choice", async ({ browser }) => {
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  let ownerClient: ConvexHttpClient | null = null;
  let before: FeatureMode = "owner";
  const s = await hudScene(browser);
  try {
    const owner = await ownerContext.newPage();
    await signInAsTestGm(owner, E2E_OWNER_EMAIL);
    setAppOwner();
    ownerClient = await convexAs(owner);
    before = (await ownerClient.query(api.features.list, {})).find((f) => f.key === "homebrew")!.mode;
    await ownerClient.mutation(api.features.setMode, { key: "homebrew", mode: "everyone" });

    const { player, campaignId, client } = s;
    await player.setViewportSize({ width: 1440, height: 900 });
    await player.goto(s.url);
    await expect(player.getByTestId("combat-hud")).toBeVisible();
    await expect(hand(player)).toHaveAttribute("data-mode", "own", { timeout: 30_000 });
    const face = fanCard(player).getByTestId("combat-hand-card");
    await expect(face).toBeVisible();
    await expect(face).not.toHaveAttribute("data-homebrew", "true");

    // The GM copies the card, then edits its text and its effect (a choice before the roll).
    const { entryId } = await client.mutation(api.homebrewCards.create, { campaignId, basedOn: "vicious-entangle", mode: "replace", idempotencyKey: crypto.randomUUID() });
    const v2 = await client.mutation(api.homebrewCards.update, { campaignId, entryId, version: 1, change: { field: "text", value: NEW_TEXT } });
    const entry = cardEffect("vicious-entangle")!;
    const [main] = entry.uses;
    const choose = { kind: "choose", id: "thorns", label: CHOICE, timing: "beforeRoll", options: [{ id: "red", label: "Red thorns", steps: [] }, { id: "black", label: "Black thorns", steps: [] }] };
    const effects = JSON.stringify({ ...entry, uses: [{ ...main, steps: [choose, ...main!.steps] }] });
    await client.mutation(api.homebrewCards.update, { campaignId, entryId, version: v2.version, change: { field: "effects", value: effects } });

    // The open hand: the campaign's text and the Homebrew mark, no reload.
    await expect(face).toHaveAttribute("data-homebrew", "true", { timeout: 30_000 });
    await expect(face).toContainText(NEW_TEXT);
    await expect(face).toContainText("Homebrew");
    // A copy keeps its original's art.
    await expect(face.locator(".cmh-art img")).toHaveCount(1);

    // Use asks the GM's new choice before it runs.
    await fanCard(player).hover();
    await fanCard(player).getByRole("button", { name: `Use ${CARD}` }).click();
    const panel = player.getByTestId("hud-pick");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(CHOICE);
    await expect(panel.getByRole("radio", { name: "Red thorns" })).toBeVisible();
    await expectNoSeriousA11yViolations(player);
    await player.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  } finally {
    if (ownerClient) await ownerClient.mutation(api.features.setMode, { key: "homebrew", mode: before });
    await ownerContext.close();
    await s.close();
  }
});
