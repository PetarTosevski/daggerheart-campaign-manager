import { expect, test } from "@playwright/test";
import type { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";
import type { FeatureMode } from "../../src/lib/admin/config";
import { expectNoSeriousA11yViolations } from "./a11y";
import { signInAsTestGm } from "./fixtures";
import { gmAndPlayer } from "./live";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { convexAs } from "./visual/helpers";

// Plan homebrew HB13 (docs/tasks/TASK-HB13.md): the GM copies Gambeson Armor in the Homebrew library (replacing the
// book's), raises its base Armor Score from 3 to 5 and saves; the player equips it on the sheet, where it is marked
// Homebrew and shows the campaign's score; archiving the copy gives the book's armor back while the character keeps
// it equipped. A copied LT1 consumable is prefilled with its name and text. Axe at 1024x768 and 768x1024. The
// `homebrew` switch starts at Only me: the shared e2e owner turns it on for everyone and puts it back in `finally`.

test.use({ actionTimeout: 30_000 });

test("the GM copies and edits an armor; the player equips it; an archive gives the book back", async ({ browser }) => {
  test.setTimeout(240_000);
  const ownerContext = await browser.newContext();
  let ownerClient: ConvexHttpClient | null = null;
  let before: FeatureMode = "owner";
  const table = await gmAndPlayer(browser);
  try {
    const owner = await ownerContext.newPage();
    await signInAsTestGm(owner, E2E_OWNER_EMAIL);
    setAppOwner();
    ownerClient = await convexAs(owner);
    before = (await ownerClient.query(api.features.list, {})).find((f) => f.key === "homebrew")!.mode;
    await ownerClient.mutation(api.features.setMode, { key: "homebrew", mode: "everyone" });

    const { gm, player, campaignId, characterId } = table;
    await gm.setViewportSize({ width: 1024, height: 768 });
    await gm.goto(`/campaigns/${campaignId}/homebrew`);
    await gm.getByRole("group", { name: "Homebrew types" }).getByRole("button", { name: /^Items/ }).click();

    // Copy Gambeson Armor, replacing the book's.
    const copy = gm.locator("section", { has: gm.getByRole("heading", { name: "Copy an item" }) });
    await copy.getByRole("group", { name: "Kind of item to copy" }).getByRole("button", { name: "Armor" }).click();
    await copy.getByLabel("Find an item").fill("gambeson");
    await copy.getByRole("button", { name: "Copy Gambeson Armor" }).click();
    const editor = gm.getByTestId("homebrew-item-editor");
    await expect(editor.getByRole("heading", { name: "Gambeson Armor" })).toBeVisible();
    await expect(editor).toContainText("Replaces the original · Version 1");

    // Base Armor Score 3 → 5.
    const details = editor.getByRole("group", { name: "Item details" });
    await expect(details.getByLabel("Base Armor Score")).toHaveValue("3");
    await details.getByLabel("Base Armor Score").fill("5");
    await editor.getByRole("button", { name: "Save item details" }).click();
    await expect(editor).toContainText("Version 2");
    await expect(editor.getByRole("alert")).toHaveCount(0);
    await expectNoSeriousA11yViolations(gm);

    // The player equips it: marked Homebrew, the campaign's score.
    await player.goto(`/campaigns/${campaignId}/party/${characterId}`);
    const armorPick = player.getByLabel("Active armor", { exact: true });
    await armorPick.selectOption({ label: "Gambeson Armor (Tier 1) · Homebrew" });
    const armorBox = player.getByRole("region", { name: "Active Armor" });
    await expect(armorBox.getByText("Base score").locator("..")).toContainText("5");
    await expect(editor.getByTestId("homebrew-item-holders")).toContainText("Held by");

    // Archived: the book's Gambeson Armor comes back (score 3), still worn.
    await editor.getByRole("button", { name: "Archive" }).click();
    await expect(editor).toContainText("Archived");
    await expect(armorBox.getByText("Base score").locator("..")).toContainText("3");
    await expect(armorPick).toHaveValue("gambeson-armor");

    // A consumable from the LT1 list is prefilled.
    await copy.getByRole("group", { name: "Kind of item to copy" }).getByRole("button", { name: "Loot and consumables" }).click();
    await copy.getByLabel("Find an item").fill("minor health potion");
    await copy.getByRole("button", { name: "Copy Minor Health Potion", exact: true }).click();
    await expect(editor.getByRole("heading", { name: "Minor Health Potion" })).toBeVisible();
    await expect(editor.getByRole("group", { name: "Item details" }).getByLabel("Kind")).toHaveValue("consumable");
    await expect(editor.getByRole("group", { name: "Item details" }).getByLabel("Text")).not.toHaveValue("");
    await gm.setViewportSize({ width: 768, height: 1024 });
    await expectNoSeriousA11yViolations(gm);
  } finally {
    if (ownerClient) await ownerClient.mutation(api.features.setMode, { key: "homebrew", mode: before });
    await ownerContext.close();
    await table.close();
  }
});
