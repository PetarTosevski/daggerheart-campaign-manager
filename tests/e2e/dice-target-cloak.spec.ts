import { expect, test } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { expectNoSeriousA11yViolations } from "./a11y";
import { hudScene } from "./hud/helpers";

// dcm-vx5n (user 2026-10-31 and 2026-12-27; CB p.42 Cloaked), in two browsers: a Cloaked rogue picks an enemy in the dice
// box's optional "Rolling at" list and makes an action roll that is not an attack; the GM's queue asks whether Cloaked
// ends, and Yes ends it. An enemy behind the wall is not offered.

test.use({ actionTimeout: 30_000 });

test("a Cloaked rogue's roll at a picked enemy asks the GM; Yes ends Cloaked", async ({ browser }) => {
  test.setTimeout(300_000);
  const s = await hudScene(browser, { moss: { classId: "rogue", domainCards: ["pick-and-pull", "deft-deceiver"] } });
  const { gm, player, playerClient } = s;
  const { characterId } = s.pcs.find((p) => p.name === "Moss")!;
  const cloaked = async () => (await s.client.query(api.charactersReads.get, { characterId }))?.sheet?.conditions?.includes("cloaked") ?? false;
  try {
    await playerClient.mutation(api.characters.toggleCondition, { characterId, condition: "cloaked" });
    await player.setViewportSize({ width: 1440, height: 900 });
    await player.goto(s.url);
    await expect(player.getByTestId("combat-hud")).toBeVisible();
    await player.getByRole("button", { name: "Dice", exact: true }).click();
    const box = player.getByRole("dialog", { name: "Dice" }).getByTestId("hud-dice-box");
    await expect(box).toBeVisible({ timeout: 30_000 });
    await box.getByText("Roll options").click();
    const targets = box.getByRole("group", { name: "Rolling at (optional)" });
    // The lieutenant and the Bandit in the open; never the one behind the wall.
    await expect(targets.getByRole("checkbox", { name: s.enemies.lieutenant.name })).toBeVisible();
    await expect(targets.getByRole("checkbox", { name: s.enemies.hiddenBandit.name, exact: true })).toHaveCount(0);
    await targets.getByRole("checkbox", { name: s.enemies.lieutenant.name }).check();
    await expectNoSeriousA11yViolations(player, { include: "[data-testid=dice-targets]" });
    await player.screenshot({ path: test.info().outputPath("picker.png") });
    await box.getByRole("button", { name: "Roll Hope & Fear" }).click();
    await expect(box.getByTestId("last-roll")).toBeVisible({ timeout: 30_000 });
    expect(await cloaked()).toBe(true);

    await gm.setViewportSize({ width: 1440, height: 900 });
    await gm.goto(s.url);
    // The queue opens from "Waiting on you" (closed by default).
    const waiting = gm.getByRole("button", { name: /^Waiting on you/ });
    if ((await waiting.getAttribute("aria-expanded")) !== "true") await waiting.click();
    const card = gm.getByTestId("hud-queue-cloak");
    await expect(card.getByRole("heading", { name: "Does Moss’s Cloaked end?" })).toBeVisible({ timeout: 30_000 });
    await card.getByRole("button", { name: /^Yes, Cloaked ends/ }).click();
    await expect.poll(cloaked).toBe(false);
  } finally {
    await s.close();
  }
});
