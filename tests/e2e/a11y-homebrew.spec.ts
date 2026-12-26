// Plan homebrew HB21 (docs/tasks/TASK-HB21.md): accessibility and tablet pass for homebrew. The GM's Homebrew library with
// each of its four editors open, the player's sheet that holds a homebrew card, feature and armor, and the page a player
// gets at its URL. The bar is docs/testing.md's (D12): zero serious or critical axe findings, and on touch tablets at
// 768x1024 and 1024x768 no sideways scroll and 44 px controls. The `homebrew` switch is turned on for everyone and left
// on for the other homebrew specs.

import { expect as baseExpect, test } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { fromSrd } from "../../src/lib/adversaries/custom";
import { homebrewFeatureId } from "../../src/lib/homebrew/ids";
import { ADVERSARIES } from "../../src/lib/srd/adversaries";
import { expectFitsViewport, expectNoSeriousA11yViolations, expectTouchTargets, TABLET_VIEWPORTS } from "./a11y";
import { signInAsTestGm } from "./fixtures";
import { gmAndPlayer, type LiveTable } from "./live";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { convexAs } from "./visual/helpers";
import { touchTwin } from "./zoom";

test.describe.configure({ timeout: 240_000 });
test.use({ actionTimeout: 30_000 });
const expect = baseExpect.configure({ timeout: 30_000 });

const key = () => crypto.randomUUID();

/** The library's types: its button, the entry's name and the editor that opens. */
const EDITORS = [
  { type: /^Domain cards/, list: "Homebrew domain cards", name: "Ember Hymn", editor: "homebrew-card-editor" },
  { type: /^Features/, list: "Homebrew features", name: "River Stance", editor: "homebrew-feature-editor" },
  { type: /^Items/, list: "Homebrew items", name: "Gambeson Armor", editor: "homebrew-item-editor" },
  { type: /^Adversaries/, list: "Homebrew adversaries", name: "Dire Bear", editor: "homebrew-adversary-editor" },
] as const;

let table: LiveTable;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signInAsTestGm(owner, E2E_OWNER_EMAIL);
  setAppOwner();
  // On for everyone and left on: the other homebrew specs may be running and need it (choosing it again changes nothing).
  await (await convexAs(owner)).mutation(api.features.setMode, { key: "homebrew", mode: "everyone" });
  await ownerContext.close();

  table = await gmAndPlayer(browser);
  const { client, campaignId, characterId } = table;
  // Level 2: one pick left in the Domain Deck, for the homebrew card.
  await client.mutation(api.levelUp.correctLevel, { characterId, level: 2, idempotencyKey: key() });
  const card = await client.mutation(api.homebrewCards.createNew, { campaignId, name: "Ember Hymn", domain: "grace", level: 1, type: "spell", recallCost: 1, text: "An ally within Close range clears a Stress.", idempotencyKey: key() });
  await client.mutation(api.characters.takeCard, { characterId, cardId: `hb-${card.key}` });
  const feature = await client.mutation(api.homebrewFeatures.createNew, { campaignId, source: "community", name: "River Stance", text: "You move with the current.", idempotencyKey: key() });
  await client.mutation(api.homebrewFeatures.give, { campaignId, featureId: homebrewFeatureId("community", feature.key), characterId, idempotencyKey: key() });
  await client.mutation(api.homebrewItems.create, { campaignId, kind: "armor", basedOn: "gambeson-armor", mode: "replace", idempotencyKey: key() });
  const { basedOn, ...bear } = fromSrd(ADVERSARIES.find((a) => a.id === "bear")!);
  await client.mutation(api.customAdversaries.create, { campaignId, adversary: { ...bear, name: "Dire Bear" }, basedOn, mode: "replace", idempotencyKey: key() });
});

test.afterAll(async () => {
  await table?.close();
});

for (const viewport of TABLET_VIEWPORTS) {
  test(`the library's four editors at ${viewport.width}x${viewport.height}: axe, no sideways scroll, 44 px controls`, async () => {
    const gm = await touchTwin(table.gm, viewport);
    try {
      await gm.goto(`/campaigns/${table.campaignId}/homebrew`);
      const types = gm.getByRole("group", { name: "Homebrew types" });
      await expect(types).toBeVisible();
      await expectTouchTargets(types.getByRole("button"));
      for (const { type, list, name, editor } of EDITORS) {
        await types.getByRole("button", { name: type }).click();
        await gm.getByRole("list", { name: list, exact: true }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
        const open = gm.getByTestId(editor);
        await expect(open).toContainText(name);
        await expect(open.getByText(/^Loading/)).toHaveCount(0);
        await expectNoSeriousA11yViolations(gm);
        await expectFitsViewport(gm);
        await expectTouchTargets(open.getByRole("button", { name: /^(Save|Archive|Replace|Sit)/ }));
      }
    } finally {
      await gm.context().close();
    }
  });

  test(`a sheet that holds homebrew at ${viewport.width}x${viewport.height}: axe, no sideways scroll`, async () => {
    const player = await touchTwin(table.player, viewport);
    try {
      await player.goto(`/campaigns/${table.campaignId}/party/${table.characterId}`);
      await expect(player.getByTestId("sheet-homebrew-features")).toContainText("River Stance · Homebrew");
      await expectNoSeriousA11yViolations(player);
      await expectFitsViewport(player);
      await player.getByRole("tab", { name: "Domains", exact: true }).click();
      await expect(player.getByRole("list", { name: "Loadout cards" }).getByRole("article", { name: "Ember Hymn" })).toHaveAttribute("data-homebrew", "true");
      await expectNoSeriousA11yViolations(player);
      await expectFitsViewport(player);
      // The page is the GM's: a player who follows its address reads so, and none of the entries.
      await player.goto(`/campaigns/${table.campaignId}/homebrew`);
      await expect(player.getByRole("heading", { level: 1, name: "Homebrew" })).toBeVisible();
      await expect(player.getByRole("main")).not.toContainText("Dire Bear");
      await expectNoSeriousA11yViolations(player);
    } finally {
      await player.context().close();
    }
  });
}
