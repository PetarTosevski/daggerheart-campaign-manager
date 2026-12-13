import { expect, test } from "@playwright/test";
import type { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";
import type { FeatureMode } from "../../src/lib/admin/config";
import { expectNoSeriousA11yViolations } from "./a11y";
import { signInAsTestGm } from "./fixtures";
import { gmAndPlayer } from "./live";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { convexAs } from "./visual/helpers";

// Plan homebrew HB6 (docs/tasks/TASK-HB6.md): the GM opens Homebrew from Campaign settings, makes a Grace card from
// scratch, changes its level and brings the first version back; the library lists it with a search; the player's
// Domain Deck shows it marked Homebrew and takes it, and the card lists the player's character as a holder. Axe at
// 768x1024 and 1024x768. The `homebrew` switch starts at Only me: the shared e2e owner turns it on for everyone and puts
// it back in `finally` (tests/e2e/owner.ts).

test.use({ actionTimeout: 30_000 });

const NAME = "Songweaver's Gift";

test("the GM makes a card from scratch in the library, edits and restores it; the player's deck takes it", async ({ browser }) => {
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

    const { gm, player, campaignId, characterId, characterName, client } = table;
    // Level 2: one pick left in the Domain Deck.
    await client.mutation(api.levelUp.correctLevel, { characterId, level: 2, idempotencyKey: crypto.randomUUID() });

    // Campaign settings → Homebrew.
    await gm.setViewportSize({ width: 1024, height: 768 });
    await gm.goto(`/campaigns/${campaignId}?settings=table`);
    await gm.getByTestId("campaign-settings").getByRole("link", { name: "Homebrew" }).click();
    await expect(gm).toHaveURL(`/campaigns/${campaignId}/homebrew`);
    await expect(gm.getByRole("heading", { level: 1, name: "Homebrew" })).toBeVisible();
    await expect(gm.getByText("No homebrew cards yet. Copy one or make a new one to start.")).toBeVisible();
    await expectNoSeriousA11yViolations(gm);

    // A card from scratch: every printed field.
    const form = gm.locator("section", { has: gm.getByRole("heading", { name: "New domain card" }) });
    await form.getByLabel("Name").fill(NAME);
    await form.getByLabel("Domain").selectOption("grace");
    await form.getByLabel("Type").selectOption("spell");
    await form.getByLabel("Level").fill("1");
    await form.getByLabel("Recall Cost").fill("1");
    await form.getByLabel("Text").fill("Sing a verse: an ally within Close range clears a Stress.");
    await form.getByRole("button", { name: "Create card" }).click();
    const editor = gm.getByTestId("homebrew-card-editor");
    await expect(editor.getByRole("heading", { name: NAME })).toBeVisible();
    await expect(editor).toContainText("New card, beside the book · Version 1");
    await expect(editor.getByTestId("homebrew-card-holders")).toHaveText("No character holds this card.");

    // Level 1 → 2, then back to version 1.
    const details = editor.getByRole("group", { name: "Card details" });
    await details.getByLabel("Level").fill("2");
    await editor.getByRole("button", { name: "Save card details" }).click();
    await expect(editor).toContainText("Version 2");
    await expect(details.getByLabel("Level")).toHaveValue("2");
    await editor.getByRole("button", { name: "Restore version 1" }).click();
    await expect(editor).toContainText("Version 3");
    await expect(details.getByLabel("Level")).toHaveValue("1");
    await expect(editor.getByRole("alert")).toHaveCount(0);

    // The library's search.
    const list = gm.getByRole("list", { name: "Homebrew domain cards" });
    await gm.getByLabel("Search domain cards").fill("song");
    await expect(list.getByRole("button")).toHaveCount(1);
    await gm.getByLabel("Search domain cards").fill("nothing like it");
    await expect(gm.getByText("Nothing matches “nothing like it”.")).toBeVisible();
    await gm.getByLabel("Search domain cards").fill("");
    await gm.setViewportSize({ width: 768, height: 1024 });
    await expectNoSeriousA11yViolations(gm);

    // The player's Domain Deck shows it marked Homebrew and takes it.
    await player.goto(`/campaigns/${campaignId}/party/${characterId}`);
    await player.getByRole("tab", { name: "Domains", exact: true }).click();
    const deck = player.getByRole("list", { name: "Domain Deck cards" });
    const card = deck.getByRole("article", { name: NAME });
    await expect(card).toContainText("Homebrew");
    await expect(card).toHaveAttribute("data-homebrew", "true");
    await card.getByRole("button", { name: `Take ${NAME}` }).click();
    await expect(player.getByRole("list", { name: "Loadout cards" }).getByRole("article", { name: NAME })).toBeVisible();

    // The editor names the holder.
    await expect(editor.getByTestId("homebrew-card-holders")).toHaveText(`Held by ${characterName}.`);
  } finally {
    if (ownerClient) await ownerClient.mutation(api.features.setMode, { key: "homebrew", mode: before });
    await ownerContext.close();
    await table.close();
  }
});
