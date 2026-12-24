import { expect, test } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { expectNoSeriousA11yViolations } from "./a11y";
import { gmAndPlayer } from "./live";
import { convexAs } from "./visual/helpers";

// Plan homebrew LT2 (docs/tasks/TASK-LT2.md): on the sheet the player opens the loot list, searches, filters to
// consumables and adds two Minor Health Potions (CB p.132: "Clear 1d4 HP."); the line shows its count and text; Use
// leaves one. The GM gives a Premium Bedroll (CB p.129) from the sheet and the player's sheet shows it live. Axe on the
// open picker at 1024x768.

test.use({ actionTimeout: 30_000 });

test("the player adds and uses a consumable from the loot list; the GM gives an item", async ({ browser }) => {
  test.setTimeout(180_000);
  const { gm, player, campaignId, characterId, close } = await gmAndPlayer(browser);
  try {
    const url = `/campaigns/${campaignId}/party/${characterId}`;
    await player.setViewportSize({ width: 1024, height: 768 });
    await player.goto(url);
    await player.getByRole("tab", { name: "Story & Advancement" }).click();
    await player.getByRole("button", { name: "Add from the loot list" }).click();

    const picker = player.getByRole("dialog", { name: "Loot list" });
    await picker.getByLabel("Search loot by name").fill("minor health");
    await picker.getByLabel("Kind").selectOption("consumable");
    await picker.getByLabel("How many").selectOption("2");
    await expectNoSeriousA11yViolations(player);
    await picker.getByRole("button", { name: "Add Minor Health Potion" }).click();
    await expect(picker.getByRole("status")).toHaveText("Added 2 × Minor Health Potion.");
    await picker.getByRole("button", { name: "Close loot list" }).click();

    const inventory = player.getByRole("list", { name: "Inventory" });
    // The starting inventory may hold a plain "Minor Health Potion" line; the list's line has Use.
    const potion = inventory.getByRole("listitem").filter({ has: player.getByRole("button", { name: "Use Minor Health Potion" }) });
    await expect(potion).toContainText("×2");
    await expect(potion).toContainText("Clear 1d4 HP.");
    await potion.getByRole("button", { name: "Use Minor Health Potion" }).click();
    await expect(potion).not.toContainText("×2");
    const client = await convexAs(player);
    await expect
      .poll(async () => (await client.query(api.charactersReads.get, { characterId }))?.sheet.inventory.find((l) => l.ref === "minor-health-potion")?.count)
      .toBe(1);

    // The GM gives a Premium Bedroll from the sheet; the player's sheet shows it without a reload.
    await gm.goto(url);
    await gm.getByRole("tab", { name: "Story & Advancement" }).click();
    await gm.getByRole("button", { name: "Give from the loot list" }).click();
    const gmPicker = gm.getByRole("dialog", { name: "Loot list" });
    await gmPicker.getByLabel("Search loot by name").fill("premium bedroll");
    await gmPicker.getByRole("button", { name: "Give Premium Bedroll" }).click();
    await expect(gmPicker.getByRole("status")).toHaveText("Gave Premium Bedroll.");
    await expect(inventory.getByRole("listitem").filter({ hasText: "Premium Bedroll" })).toContainText("During downtime, you automatically clear a Stress.");
  } finally {
    await close();
  }
});
