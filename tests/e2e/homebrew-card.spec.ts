import { expect, test } from "@playwright/test";
import type { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";
import type { FeatureMode } from "../../src/lib/admin/config";
import { expectNoSeriousA11yViolations } from "./a11y";
import { signInAsTestGm } from "./fixtures";
import { hudScene } from "./hud/helpers";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { convexAs } from "./visual/helpers";

// Plan homebrew HB3 (docs/tasks/TASK-HB3.md): the GM opens Homebrew, copies Vicious Entangle (1d8+1 physical, Far)
// replacing the original, changes its text and its damage die to a d12 and saves; the player's open sheet shows the new
// text without a reload, and a use from the Hand rolls the d12. The `homebrew` switch starts at Only me: the shared e2e
// owner turns it on for everyone and puts it back in `finally` (tests/e2e/owner.ts).

test.use({ actionTimeout: 30_000 });

const CARD = "Vicious Entangle";
const NEW_TEXT = "Homebrew: thorned vines lash a target within Far range for 1d12+1 physical damage.";

test("the GM copies a card and changes its dice; the player's open sheet changes live and the use rolls the new dice", async ({ browser }) => {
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

    const { gm, player, campaignId, characterId, playerClient } = s;
    // The player's sheet is open on the Domains tab before the GM changes anything.
    await player.goto(`/campaigns/${campaignId}/party/${characterId}`);
    await player.getByRole("tab", { name: "Domains", exact: true }).click();
    const face = player.getByRole("list", { name: "Loadout cards" }).getByRole("article", { name: CARD });
    await expect(face).toBeVisible();
    await expect(face).not.toContainText("Homebrew");

    // The GM copies the card on the Homebrew page.
    await gm.setViewportSize({ width: 1280, height: 900 });
    await gm.goto(`/campaigns/${campaignId}/homebrew`);
    await expect(gm.getByRole("heading", { level: 1, name: "Homebrew" })).toBeVisible();
    await gm.getByLabel("Find a card").fill("Vicious");
    await expect(gm.getByRole("button", { name: "Replaces the original" })).toHaveAttribute("aria-pressed", "true");
    await gm.getByRole("button", { name: `Copy ${CARD}` }).click();
    const editor = gm.getByTestId("homebrew-card-editor");
    await expect(editor.getByRole("heading", { name: CARD })).toBeVisible();
    await expect(editor).toContainText("Version 1");
    await expectNoSeriousA11yViolations(gm);

    // Its text, then one number of its effect: the damage die.
    await editor.getByLabel("Card text").fill(NEW_TEXT);
    await editor.getByRole("button", { name: "Save text" }).click();
    await expect(editor).toContainText("Version 2");
    // The effect editor (HB11) replaced the JSON textarea: the first step's die.
    const step1 = editor.getByTestId("hb-fx-item-uses[0].steps[0]");
    await step1.getByRole("combobox", { name: "Die" }).selectOption({ label: "d12" });
    await editor.getByRole("button", { name: "Save effects" }).click();
    await expect(editor).toContainText("Version 3");
    await expect(editor.getByRole("alert")).toHaveCount(0);

    // The player's open sheet changed without a reload, marked Homebrew.
    await expect(face).toContainText(NEW_TEXT);
    await expect(face).toContainText("Homebrew");
    await expect(face).toHaveAttribute("data-homebrew", "true");

    // A use from the Hand rolls the campaign's d12 (a miss rolls no damage: the card has no limit, so try again).
    const lieutenant = s.enemies.lieutenant.tokenId;
    let sides: number[] = [];
    for (let i = 0; i < 12 && sides.length === 0; i++) {
      await s.client.mutation(api.combatSpotlight.handToParty, { campaignId, idempotencyKey: crypto.randomUUID() });
      const used = await playerClient.mutation(api.combatCards.useCard, {
        campaignId,
        characterId,
        mapId: s.mapId,
        cardId: "vicious-entangle",
        targetTokenIds: [lieutenant],
        choices: [],
        idempotencyKey: crypto.randomUUID(),
      });
      if (used.status === "resolved") sides = used.damage.flatMap((r) => r.dice.map((d) => d.sides));
    }
    expect(sides).toEqual([12]);
    const feed = await s.client.query(api.feed.list, { campaignId, paginationOpts: { numItems: 30, cursor: null } });
    expect(feed.page.some((r) => r.summary.startsWith(`Moss uses ${CARD}`))).toBe(true);
  } finally {
    if (ownerClient) await ownerClient.mutation(api.features.setMode, { key: "homebrew", mode: before });
    await ownerContext.close();
    await s.close();
  }
});
