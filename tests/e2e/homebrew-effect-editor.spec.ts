import { expect, test } from "@playwright/test";
import type { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";
import type { FeatureMode } from "../../src/lib/admin/config";
import { expectNoSeriousA11yViolations } from "./a11y";
import { signInAsTestGm } from "./fixtures";
import { hudScene } from "./hud/helpers";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { convexAs } from "./visual/helpers";

// Plan homebrew HB11 (docs/tasks/TASK-HB11.md): the GM copies Vicious Entangle (1d8+1 physical, Far) on the Homebrew
// page; the effect editor loads with the card and shows its use and steps as forms with summaries (axe clean). The GM
// picks a d12 for the damage, moves a step with the keyboard and back, sees a refused value keep Save off with a
// message, then saves; a use from the Hand rolls the d12. The `homebrew` switch starts at Only me: the shared e2e owner
// turns it on for everyone and puts it back in `finally` (tests/e2e/owner.ts).

test.use({ actionTimeout: 30_000 });

const CARD = "Vicious Entangle";

test("the GM edits a card's effect in forms and the use rolls the new die", async ({ browser }) => {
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

    const { gm, campaignId, characterId, playerClient } = s;
    await gm.setViewportSize({ width: 1280, height: 900 });
    await gm.goto(`/campaigns/${campaignId}/homebrew`);
    await expect(gm.getByRole("heading", { level: 1, name: "Homebrew" })).toBeVisible();
    await gm.getByLabel("Find a card").fill("Vicious");
    await gm.getByRole("button", { name: `Copy ${CARD}` }).click();
    const card = gm.getByTestId("homebrew-card-editor");
    await expect(card).toContainText("Version 1");

    // The effect editor loads with the card: forms and summaries, no JSON.
    const editor = card.getByTestId("homebrew-effect-editor");
    await expect(editor).toContainText("Use 1: Vicious Entangle");
    const step1 = editor.getByTestId("hb-fx-item-uses[0].steps[0]");
    const step2 = editor.getByTestId("hb-fx-item-uses[0].steps[1]");
    await expect(step1).toContainText("Deal 1d8+1 physical damage to the targets, on a hit");
    await expect(editor).not.toContainText('"kind"');
    await expectNoSeriousA11yViolations(gm, { include: "[data-testid=homebrew-card-editor]" });

    // The damage die becomes a d12.
    await step1.getByRole("combobox", { name: "Die" }).selectOption({ label: "d12" });
    await expect(step1).toContainText("Deal 1d12+1 physical damage");

    // Reorder with the keyboard: Alt+ArrowUp on step 2's toolbar moves it first; focus follows it, Alt+ArrowDown puts it back.
    await editor.getByRole("button", { name: "Move Use 1, step 2 up" }).focus();
    await gm.keyboard.press("Alt+ArrowUp");
    await expect(step1).toContainText("Restrained temporarily");
    await expect(step2).toContainText("Deal 1d12+1");
    await gm.keyboard.press("Alt+ArrowDown");
    await expect(step1).toContainText("Deal 1d12+1");

    // A refused value: Save stays off and the message says what to fix.
    const save = editor.getByRole("button", { name: "Save effects" });
    const plus = step1.getByRole("spinbutton", { name: "Value" }).nth(1);
    await plus.fill("500");
    await expect(save).toBeDisabled();
    await expect(editor.getByTestId("homebrew-effect-issues")).toContainText("Must be a whole number from -100 to 100.");
    await plus.fill("1");
    await expect(editor.getByTestId("homebrew-effect-issues")).toHaveCount(0);

    await save.click();
    await expect(card).toContainText("Version 2");
    await expect(card.getByRole("alert")).toHaveCount(0);
    await expect(save).toBeDisabled();

    // The result runs at the table: a use from the Hand rolls the campaign's d12 (a miss rolls no damage, so try again).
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
  } finally {
    if (ownerClient) await ownerClient.mutation(api.features.setMode, { key: "homebrew", mode: before });
    await ownerContext.close();
    await s.close();
  }
});
