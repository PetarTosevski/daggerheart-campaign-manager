import { expect as baseExpect, test, type Page } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { AI_TEXT, WEAVER_TEXT } from "../../src/lib/config/ai-text";
import { expectNoSeriousA11yViolations } from "./a11y";
import { gmAndPlayer } from "./live";

// Plan ai-switch (user 2027-01-02): the GM turns AI off in Campaign settings and every AI feature leaves both screens
// without a reload, an open AI page included; turned on again, it is all back.

test.describe.configure({ timeout: 240_000 });
const expect = baseExpect.configure({ timeout: 20_000 });

const SHOTS = "test-results/visual/ai-switch";
const nav = (page: Page) => page.getByRole("navigation", { name: "Campaign sections" }).first();
const pill = (page: Page) => page.getByRole("button", { name: "Ask the Lorekeeper" });

test("the GM turns AI off for the whole table, and on again", async ({ browser }) => {
  const table = await gmAndPlayer(browser);
  try {
    const { gm, player, campaignId, client } = table;
    await client.mutation(api.combatMaps.create, { campaignId, size: "small", idempotencyKey: crypto.randomUUID() });

    // The player has the Lorekeeper open; the GM sees everything on the dashboard.
    await player.goto(`/campaigns/${campaignId}/lorekeeper`);
    await expect(player.getByRole("region", { name: "The Lorekeeper" })).toBeVisible();
    await expect(nav(gm).getByRole("link", { name: "The Weaver" })).toBeVisible();
    await expect(pill(gm)).toBeVisible();

    await gm.goto(`/campaigns/${campaignId}?settings=ai`);
    const settings = gm.getByTestId("campaign-settings");
    await expect(settings.getByText(AI_TEXT.question)).toBeVisible();
    const toggle = settings.getByRole("switch", { name: AI_TEXT.label });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(settings.getByRole("button", { name: "Lorekeeper", exact: true })).toHaveCount(0);
    await expectNoSeriousA11yViolations(gm);
    await gm.screenshot({ path: `${SHOTS}/settings-off.png` });
    await settings.getByRole("button", { name: /close/i }).first().click();

    // Both screens, no reload.
    await expect(player.getByText(AI_TEXT.offNotice)).toBeVisible();
    await expect(player.getByRole("button", { name: AI_TEXT.openSettings })).toHaveCount(0);
    await expect(player.getByRole("alert").filter({ hasText: /./ })).toHaveCount(0);
    for (const page of [gm, player]) {
      await expect(nav(page).getByRole("link", { name: "Journal" })).toBeVisible();
      await expect(nav(page).getByRole("link", { name: /^(Lorekeeper|The Weaver)/ })).toHaveCount(0);
      await expect(pill(page)).toHaveCount(0);
    }
    await player.screenshot({ path: `${SHOTS}/lorekeeper-off-player.png` });

    // The Scribe's tab and address, and The Weaver's address.
    await gm.goto(`/campaigns/${campaignId}/journal?tab=overseer`);
    await expect(gm.getByRole("tab", { name: /^Sessions/ })).toHaveAttribute("aria-selected", "true");
    await expect(gm.getByRole("tab", { name: "The Scribe" })).toHaveCount(0);
    await gm.goto(`/campaigns/${campaignId}/backstory`);
    await expect(gm.getByText(AI_TEXT.offNotice)).toBeVisible();

    // The map editor keeps hand editing and "Use my own map image".
    await gm.goto(`/campaigns/${campaignId}/combat-map`);
    await gm.getByRole("button", { name: "Map tools" }).click();
    await gm.getByRole("button", { name: /Edit map/ }).click();
    await expect(gm.getByRole("heading", { name: "Scene" })).toBeVisible();
    await expect(gm.getByRole("button", { name: /Use my own map image/ })).toBeVisible();
    await expect(gm.getByRole("button", { name: /Terrain/ }).first()).toBeVisible();
    await expect(gm.getByRole("button", { name: /Generate|Regenerate|Furnish/ })).toHaveCount(0);
    await expect(gm.getByLabel("Describe the battlefield")).toHaveCount(0);
    await gm.screenshot({ path: `${SHOTS}/map-editor-off.png` });

    // On again: the player's open page comes back by itself.
    await gm.goto(`/campaigns/${campaignId}?settings=lorekeeper`);
    const again = gm.getByRole("switch", { name: AI_TEXT.label });
    await expect(again).toHaveAttribute("aria-checked", "false");
    await again.click();
    await expect(player.getByRole("region", { name: "The Lorekeeper" })).toBeVisible();
    await expect(nav(player).getByRole("link", { name: "The Weaver" })).toBeVisible();
  } finally {
    await table.close();
  }
});

test("the GM limits The Weaver to one message a day, then turns it off alone", async ({ browser }) => {
  const table = await gmAndPlayer(browser);
  try {
    const { gm, player, campaignId } = table;
    const start = player.getByRole("complementary", { name: /^Conversations/ }).getByRole("button", { name: "New conversation" });
    await player.goto(`/campaigns/${campaignId}/backstory`);
    await expect(start).toBeEnabled();

    await gm.goto(`/campaigns/${campaignId}?settings=weaver`);
    const settings = gm.getByTestId("campaign-settings");
    await settings.getByLabel(WEAVER_TEXT.daily).fill("1");
    await settings.getByRole("button", { name: WEAVER_TEXT.save, exact: true }).click();
    await expect(settings.getByText(WEAVER_TEXT.saved)).toBeVisible();
    await expect(settings.getByRole("button", { name: WEAVER_TEXT.useApp })).toBeVisible();
    await expectNoSeriousA11yViolations(gm);
    await gm.screenshot({ path: `${SHOTS}/settings-weaver.png` });

    await start.click();
    await expect(player.getByText("You've used today's messages. The Weaver is back tomorrow.").first()).toBeVisible();

    await settings.getByRole("switch", { name: WEAVER_TEXT.enabled.label }).click();
    await expect(player.getByText(WEAVER_TEXT.offNotice)).toBeVisible();
    await expect(nav(player).getByRole("link", { name: "The Weaver" })).toHaveCount(0);
    await expect(nav(player).getByRole("link", { name: "Lorekeeper" })).toBeVisible();
    await expect(player.getByRole("alert").filter({ hasText: /./ })).toHaveCount(0);
  } finally {
    await table.close();
  }
});
