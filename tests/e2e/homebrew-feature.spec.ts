import { expect, test } from "@playwright/test";
import type { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";
import type { FeatureMode } from "../../src/lib/admin/config";
import { expectNoSeriousA11yViolations } from "./a11y";
import { signInAsTestGm } from "./fixtures";
import { gmAndPlayer } from "./live";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { bardDraft, convexAs } from "./visual/helpers";

// Plan homebrew HB12 (docs/tasks/TASK-HB12.md): the player's Simiah sheet is open; the GM's replacing copy of Nimble
// with a +2 Evasion bonus changes the sheet's Evasion without a reload, and its Heritage card shows the campaign's text
// marked Homebrew. The GM makes a new feature and gives it to the player's character from that sheet: it appears on
// that sheet and in that character's drawer only (the GM's own character has none), and the GM takes it back. The
// Homebrew page's library is not this tracer's (it opens the feature editor once its owner adds the line, Open
// questions 1), so the copy, the edit and the new feature are made through the GM's client. The `homebrew` switch starts
// at Only me: the shared e2e owner turns it on for everyone and puts it back in `finally` (tests/e2e/owner.ts).

test.use({ actionTimeout: 30_000 });

const NIMBLE = "ancestry:simiah:nimble";
const NEW_TEXT = "Homebrew: gain a permanent +2 bonus to your Evasion.";

test("an edited ancestry feature changes Evasion on an open sheet; a given feature shows on one sheet and drawer and is taken back", async ({ browser }) => {
  test.setTimeout(240_000);
  const ownerContext = await browser.newContext();
  let ownerClient: ConvexHttpClient | null = null;
  let before: FeatureMode = "owner";
  const table = await gmAndPlayer(browser, { draft: { ancestry: { kind: "single", id: "simiah" } } });
  try {
    const owner = await ownerContext.newPage();
    await signInAsTestGm(owner, E2E_OWNER_EMAIL);
    setAppOwner();
    ownerClient = await convexAs(owner);
    before = (await ownerClient.query(api.features.list, {})).find((f) => f.key === "homebrew")!.mode;
    await ownerClient.mutation(api.features.setMode, { key: "homebrew", mode: "everyone" });

    const { gm, player, campaignId, characterId, characterName, client, playerClient } = table;
    // The player's sheet is open before the GM changes anything.
    await player.goto(`/campaigns/${campaignId}/party/${characterId}`);
    const evasion = player.getByTestId("evasion");
    await expect(evasion).toBeVisible();
    const start = Number(await evasion.textContent());

    // The GM replaces Nimble in the campaign and raises its bonus to +2; the open sheet follows.
    const { entryId } = await client.mutation(api.homebrewFeatures.create, { campaignId, basedOn: NIMBLE, mode: "replace", idempotencyKey: crypto.randomUUID() });
    const copy = (await client.query(api.homebrewFeatures.list, { campaignId })).features.find((f) => f._id === entryId)!;
    const effect = JSON.parse(copy.effects!) as { uses: { mods: { delta: { value: number } }[] }[] };
    effect.uses[0]!.mods[0]!.delta.value = 2;
    await client.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 1, change: { field: "effects", value: JSON.stringify(effect) } });
    await client.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 2, change: { field: "text", value: NEW_TEXT } });
    await expect(evasion).toHaveText(String(start + 1));

    await player.getByRole("tab", { name: "Domains", exact: true }).click();
    await player.getByRole("tab", { name: /Heritage/ }).click();
    const ancestryCard = player.getByRole("article", { name: "Ancestry: Simiah" });
    await expect(ancestryCard).toContainText("Nimble · Homebrew");
    await expect(ancestryCard).toContainText(NEW_TEXT);

    // A new feature, given to the player's character from the GM's view of that sheet.
    const { characterId: other } = await client.mutation(api.characters.create, {
      campaignId,
      draft: { ...bardDraft("Wren") },
      idempotencyKey: crypto.randomUUID(),
    });
    await client.mutation(api.homebrewFeatures.createNew, {
      campaignId,
      source: "community",
      name: "Tide Reader",
      text: "You always know when the tide turns.",
      idempotencyKey: crypto.randomUUID(),
    });
    await player.getByRole("tab", { name: "Character Sheet", exact: true }).click();
    await gm.setViewportSize({ width: 1024, height: 768 });
    await gm.goto(`/campaigns/${campaignId}/party/${characterId}`);
    const gmBox = gm.getByTestId("sheet-homebrew-features");
    await gmBox.getByLabel("Give a homebrew feature").selectOption({ label: "Tide Reader" });
    await gmBox.getByRole("button", { name: "Give", exact: true }).click();
    await expect(gmBox.getByText("Tide Reader")).toBeVisible();
    await expectNoSeriousA11yViolations(gm);

    // The player's open sheet and drawer hold it; the other character holds nothing.
    const playerBox = player.getByTestId("sheet-homebrew-features");
    await expect(playerBox).toContainText("Tide Reader · Homebrew");
    await expect(playerBox.getByRole("button", { name: /Take back/ })).toHaveCount(0);
    const drawer = await playerClient.query(api.combatFeaturesReads.drawer, { campaignId, characterId });
    expect(drawer.features.some((f) => f.name === "Tide Reader" && f.homebrew === true)).toBe(true);
    const otherDrawer = await client.query(api.combatFeaturesReads.drawer, { campaignId, characterId: other });
    expect(otherDrawer.features.some((f) => f.name === "Tide Reader")).toBe(false);
    const feed = await client.query(api.feed.list, { campaignId, paginationOpts: { numItems: 20, cursor: null } });
    expect(feed.page.some((r) => r.summary === `${characterName} is given the homebrew feature Tide Reader`)).toBe(true);

    // Taken back: gone from the player's open sheet.
    await gmBox.getByRole("button", { name: "Take back Tide Reader" }).click();
    await expect(playerBox).toHaveCount(0);
  } finally {
    if (ownerClient) await ownerClient.mutation(api.features.setMode, { key: "homebrew", mode: before });
    await ownerContext.close();
    await table.close();
  }
});
