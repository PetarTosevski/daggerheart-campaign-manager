import { expect, test } from "@playwright/test";
import type { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";
import type { FeatureMode } from "../../src/lib/admin/config";
import { expectFitsViewport, expectNoSeriousA11yViolations, expectTouchTargets } from "./a11y";
import { signInAsTestGm } from "./fixtures";
import { gmAndPlayer } from "./live";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { convexAs } from "./visual/helpers";
import { emulateTouch } from "./zoom";

// Plan homebrew HB14 (docs/tasks/TASK-HB14.md): on a 768x1024 touch tablet the GM copies Vicious Entangle on the
// Homebrew page, adds a Reaction from the starting points, changes its trigger, gives the damage step a second "only
// when" condition and moves it first, test-runs the effect with sample dice (the words say what the engine does and
// what stays with the GM), and saves. Axe finds nothing serious, the page does not scroll sideways and the editor's
// controls are 44 px. The `homebrew` switch starts at Only me: the shared e2e owner turns it on for everyone and puts
// it back in `finally` (tests/e2e/owner.ts).

test.use({ actionTimeout: 30_000 });

const CARD = "Vicious Entangle";

test("the GM builds triggers and conditions, test-runs the effect and saves it on a tablet", async ({ browser }) => {
  test.setTimeout(300_000);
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

    const { gm, campaignId } = table;
    await emulateTouch(gm);
    await gm.setViewportSize({ width: 768, height: 1024 });
    await gm.goto(`/campaigns/${campaignId}/homebrew`);
    await expect(gm.getByRole("heading", { level: 1, name: "Homebrew" })).toBeVisible();
    await gm.getByLabel("Find a card").fill("Vicious");
    await gm.getByRole("button", { name: `Copy ${CARD}` }).click();
    const card = gm.getByTestId("homebrew-card-editor");
    await expect(card).toContainText("Version 1");
    const editor = card.getByTestId("homebrew-effect-editor");
    await expect(editor).toContainText("Use 1: Vicious Entangle");

    // A second use from the Reaction starting point; its trigger becomes "when attacked".
    await editor.getByRole("combobox", { name: "Start from" }).selectOption({ label: "Reaction" });
    await editor.getByRole("button", { name: "Add starting use" }).click();
    const reaction = editor.getByTestId("hb-fx-item-uses[1]");
    await expect(reaction).toContainText("Use 2: Reaction");
    const when = reaction.getByRole("region", { name: "When it can be used" });
    await expect(when).toContainText("What sets it off");
    await when.getByRole("combobox", { name: "Trigger: kind" }).selectOption({ label: "When attacked" });
    await expect(when.getByRole("combobox", { name: "Stage" })).toBeVisible();

    // The damage step gets a second condition, moved first.
    const damage = editor.getByTestId("hb-fx-item-uses[0].steps[0]");
    const gates = damage.getByRole("group", { name: "Only when" });
    await gates.getByRole("combobox", { name: "New condition" }).selectOption({ label: "With hope" });
    await gates.getByRole("button", { name: "Add condition" }).click();
    await expect(damage).toContainText("on a hit and with Hope");
    await gates.getByRole("button", { name: "Move Use 1, step 1, condition 2 up" }).click();
    await expect(damage).toContainText("with Hope and on a hit");

    // Usable on the tablet: axe, no sideways scroll, 44 px controls.
    await expectNoSeriousA11yViolations(gm, { include: "[data-testid=homebrew-card-editor]" });
    await expectFitsViewport(gm);
    await expectTouchTargets(editor.locator("button:visible, select:visible, input:not([type=checkbox]):visible, textarea:visible"));

    // Test run with the sample dice: Hope 6, Fear 5 hits; the words say what happens.
    const run = editor.getByTestId("homebrew-effect-test-run");
    await run.getByRole("button", { name: "Test run" }).click();
    const main = run.getByTestId("hb-fx-run-main");
    await expect(main).toContainText("a success with Hope");
    await expect(main).toContainText(/The target takes \d+ damage/);
    await expect(main).toContainText("becomes restrained");
    await expect(run.getByTestId("hb-fx-run-reaction")).toBeVisible();
    // Low dice: a failure, no damage.
    await run.getByRole("textbox", { name: /Sample dice/ }).fill("1, 2");
    await run.getByRole("button", { name: "Test run" }).click();
    await expect(main).toContainText("a failure with Fear");
    await expect(main).not.toContainText("takes");
    await expectNoSeriousA11yViolations(gm, { include: "[data-testid=homebrew-effect-test-run]" });

    const save = editor.getByRole("button", { name: "Save effects" });
    await save.click();
    await expect(card).toContainText("Version 2");
    await expect(card.getByRole("alert")).toHaveCount(0);
    await expect(save).toBeDisabled();
    await expect(editor).toContainText("Use 2: Reaction");
    await expect(damage).toContainText("with Hope and on a hit");
  } finally {
    if (ownerClient) await ownerClient.mutation(api.features.setMode, { key: "homebrew", mode: before });
    await ownerContext.close();
    await table.close();
  }
});
