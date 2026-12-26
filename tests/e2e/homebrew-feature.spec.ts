import { expect, test } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { expectNoSeriousA11yViolations } from "./a11y";
import { signInAsTestGm } from "./fixtures";
import { gmAndPlayer } from "./live";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { bardDraft, convexAs } from "./visual/helpers";

// Plan homebrew HB12, HB12b (docs/tasks/TASK-HB12.md, TASK-HB12b.md): the player's Simiah sheet is open; in the
// Homebrew library the GM copies Nimble (replacing the book's) and rewrites its text; with a +2 Evasion bonus the open
// sheet's Evasion follows without a reload, and its Heritage card shows the campaign's text marked Homebrew. A copied
// Hope feature's new name shows in the sheet's Hope box. The GM makes a new feature in the library and gives it to the
// player's character from that sheet in place of Nimble: it appears on that sheet and in that character's drawer only
// (the GM's own character has none), Nimble's bonus is gone, and both change back when the GM takes it back. Axe on the
// open feature editor at 1024x768 and 768x1024 and on the GM's sheet. The effect's number is changed through the GM's
// client (homebrew-effect-editor.spec.ts covers the forms). The `homebrew` switch starts at Only me: the shared e2e
// owner turns it on for everyone and leaves it on for the other homebrew specs.

test.use({ actionTimeout: 30_000 });

const NIMBLE = "ancestry:simiah:nimble";
const HOPE = "hope:bard";
const NEW_TEXT = "Homebrew: gain a permanent +2 bonus to your Evasion.";

test("features edited in the library change an open sheet; a given feature takes the place of one and is taken back", async ({ browser }) => {
  test.setTimeout(240_000);
  const ownerContext = await browser.newContext();
  const table = await gmAndPlayer(browser, { draft: { ancestry: { kind: "single", id: "simiah" } } });
  try {
    const owner = await ownerContext.newPage();
    await signInAsTestGm(owner, E2E_OWNER_EMAIL);
    setAppOwner();
    // On for everyone and left on: the other homebrew specs may be running and need it (choosing it again changes nothing).
    await (await convexAs(owner)).mutation(api.features.setMode, { key: "homebrew", mode: "everyone" });

    const { gm, player, campaignId, characterId, characterName, client, playerClient } = table;
    // The player's sheet is open before the GM changes anything.
    await player.goto(`/campaigns/${campaignId}/party/${characterId}`);
    const evasion = player.getByTestId("evasion");
    await expect(evasion).toBeVisible();
    const start = Number(await evasion.textContent());

    // The library: the GM copies Nimble, replacing it in the campaign, and rewrites its text.
    await gm.setViewportSize({ width: 1024, height: 768 });
    await gm.goto(`/campaigns/${campaignId}/homebrew`);
    await gm.getByRole("group", { name: "Homebrew types" }).getByRole("button", { name: /^Features/ }).click();
    const copyForm = gm.locator("section", { has: gm.getByRole("heading", { name: "Copy a feature" }) });
    await copyForm.getByLabel("Find a feature").fill("nimble");
    await copyForm.getByRole("button", { name: "Copy Nimble (Simiah)" }).click();
    const editor = gm.getByTestId("homebrew-feature-editor");
    await expect(editor.getByRole("heading", { name: "Nimble" })).toBeVisible();
    await expect(editor).toContainText("Replaces the original (Nimble, Simiah) · Version 1");
    await expect(editor.getByTestId("homebrew-feature-holders")).toHaveText(`Held by ${characterName}.`);
    await editor.getByLabel("Feature text").fill(NEW_TEXT);
    await editor.getByRole("button", { name: "Save text" }).click();
    await expect(editor).toContainText("Version 2");
    // The effects panel has loaded before the scan.
    await expect(editor.getByTestId("homebrew-feature-effects").getByRole("button", { name: "Save effects" })).toBeVisible();
    await expectNoSeriousA11yViolations(gm);
    await gm.setViewportSize({ width: 768, height: 1024 });
    await expectNoSeriousA11yViolations(gm);

    // Its bonus becomes +2; the open sheet follows.
    const copy = (await client.query(api.homebrewFeatures.list, { campaignId })).features.find((f) => f.basedOn === NIMBLE)!;
    const effect = JSON.parse(copy.effects!) as { uses: { mods: { delta: { value: number } }[] }[] };
    effect.uses[0]!.mods[0]!.delta.value = 2;
    await client.mutation(api.homebrewFeatures.update, { campaignId, entryId: copy._id, version: 2, change: { field: "effects", value: JSON.stringify(effect) } });
    await expect(evasion).toHaveText(String(start + 1));

    await player.getByRole("tab", { name: "Domains", exact: true }).click();
    await player.getByRole("tab", { name: /Heritage/ }).click();
    const ancestryCard = player.getByRole("article", { name: "Ancestry: Simiah" });
    await expect(ancestryCard).toContainText("Nimble · Homebrew");
    await expect(ancestryCard).toContainText(NEW_TEXT);

    // The sheet's Hope box shows the campaign's Hope feature.
    const { entryId: hopeId } = await client.mutation(api.homebrewFeatures.create, { campaignId, basedOn: HOPE, mode: "replace", idempotencyKey: crypto.randomUUID() });
    await client.mutation(api.homebrewFeatures.update, { campaignId, entryId: hopeId, version: 1, change: { field: "name", value: "Steal the Show" } });
    await player.getByRole("tab", { name: "Character Sheet", exact: true }).click();
    await expect(player.getByTestId("hope-feature")).toContainText("Steal the Show · Homebrew:");

    // A new feature, made in the library.
    const { characterId: other } = await client.mutation(api.characters.create, {
      campaignId,
      draft: { ...bardDraft("Wren") },
      idempotencyKey: crypto.randomUUID(),
    });
    const newForm = gm.locator("section", { has: gm.getByRole("heading", { name: "New feature" }) });
    await newForm.getByLabel("Kind").selectOption("community");
    await newForm.getByLabel("Name").fill("Tide Reader");
    await newForm.getByLabel("Text").fill("You always know when the tide turns.");
    await newForm.getByRole("button", { name: "Create feature" }).click();
    await expect(editor.getByRole("heading", { name: "Tide Reader" })).toBeVisible();
    await expect(gm.getByRole("list", { name: "Homebrew features" }).getByRole("button", { name: /^Tide Reader/ })).toHaveAttribute("aria-pressed", "true");

    // Given to the player's character from the GM's view of that sheet, in place of Nimble.
    await gm.setViewportSize({ width: 1024, height: 768 });
    await gm.goto(`/campaigns/${campaignId}/party/${characterId}`);
    const gmBox = gm.getByTestId("sheet-homebrew-features");
    await gmBox.getByLabel("Give a homebrew feature").selectOption({ label: "Tide Reader" });
    await gmBox.getByLabel("Takes the place of").selectOption({ label: "Nimble" });
    await gmBox.getByRole("button", { name: "Give", exact: true }).click();
    await expect(gmBox).toContainText("Tide Reader · Homebrew · in place of Nimble");
    await expectNoSeriousA11yViolations(gm);

    // The player's open sheet and drawer hold it; Nimble's bonus is gone; the other character holds nothing.
    const playerBox = player.getByTestId("sheet-homebrew-features");
    await expect(playerBox).toContainText("Tide Reader · Homebrew");
    await expect(playerBox.getByRole("button", { name: /Take back/ })).toHaveCount(0);
    await expect(evasion).toHaveText(String(start - 1));
    const drawer = await playerClient.query(api.combatFeaturesReads.drawer, { campaignId, characterId });
    expect(drawer.features.some((f) => f.name === "Tide Reader" && f.homebrew === true)).toBe(true);
    expect(drawer.features.some((f) => f.featureId === NIMBLE)).toBe(false);
    const otherDrawer = await client.query(api.combatFeaturesReads.drawer, { campaignId, characterId: other });
    expect(otherDrawer.features.some((f) => f.name === "Tide Reader")).toBe(false);
    const feed = await client.query(api.feed.list, { campaignId, paginationOpts: { numItems: 20, cursor: null } });
    expect(feed.page.some((r) => r.summary === `${characterName} is given the homebrew feature Tide Reader in place of Nimble`)).toBe(true);

    // Taken back: gone from the player's open sheet, and Nimble's +2 is back.
    await gmBox.getByRole("button", { name: "Take back Tide Reader" }).click();
    await expect(playerBox).toHaveCount(0);
    await expect(evasion).toHaveText(String(start + 1));
  } finally {
    await ownerContext.close();
    await table.close();
  }
});
