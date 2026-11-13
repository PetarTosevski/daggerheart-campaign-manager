import { expect, test, type Locator, type Page } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { expectFitsViewport, expectNoSeriousA11yViolations, expectTouchTargets, TABLET_VIEWPORTS } from "./a11y";
import { openCombatMap } from "./visual/helpers";

// ME13 (plan map-editor, dcm-5rhs.17): accessibility of the map editor. Zero serious or critical axe findings in the
// Map tools drawer and on the board, in every tool and in the editor's states: no draft, a draft (Publish / Discard),
// the Discard confirm, a selected object, a selected wall run, a selected area, a polygon area being drawn, the Furnish
// result, the Resize dialog. On both tablet viewports in a touch context: no sideways scroll, and the tool buttons, the
// draft bar's buttons and the wall tool's buttons are 44 px. Bar and helpers: tests/e2e/a11y.ts, docs/testing.md.

test.describe.configure({ timeout: 300_000 });
test.use({ actionTimeout: 30_000 });

const W = 30;
const EDITOR = { include: ['[data-testid="hud-tools"]', '[data-testid="combat-viewport"]'] };

/** Page coordinates of map point (x, y) in squares, the board scrolled into view. */
async function pointAt(stage: Locator, x: number, y: number) {
  await stage.evaluate((el) => el.closest('[data-testid="combat-viewport"]')!.scrollIntoView({ block: "center" }));
  const box = (await stage.boundingBox())!;
  const step = box.width / W;
  return { x: box.x + x * step, y: box.y + y * step };
}

async function openEditor(page: Page) {
  const tools = page.getByRole("complementary", { name: "Map tools" });
  await expect(page.getByTestId("combat-map-canvas")).toBeVisible();
  await page.getByRole("button", { name: "Map tools" }).click();
  await tools.getByRole("group", { name: "Map mode" }).getByRole("button", { name: /Edit map/ }).click();
  const card = tools.getByRole("region", { name: "Edit by hand" });
  await expect(card).toBeVisible();
  return card;
}

test("the map editor has no serious axe findings in any tool or state", async ({ page }) => {
  const { client, campaignId, url } = await openCombatMap(page);
  const { mapId } = await client.mutation(api.combatMaps.create, { campaignId, size: "medium", name: "Axe hall", idempotencyKey: crypto.randomUUID() });
  // A crate, a wall run and a rectangle area to select, all in a draft (seeded: the UI under test is the editor's).
  await client.mutation(api.combatMapEdit.addObject, { campaignId, mapId, kind: "crate", x: 12.5, y: 8.5 });
  await client.mutation(api.combatMapWalls.add, { campaignId, mapId, kind: "wall", points: [[20, 2], [26, 2], [26, 6]] });
  await client.mutation(api.combatMapAreaEdit.insert, { campaignId, mapId, area: { id: "", shape: "rect", terrain: "water", x: 2, y: 12, w: 4, h: 4 }, index: 0 });
  await page.goto(url);
  const card = await openEditor(page);
  const stage = page.getByTestId("combat-stage");
  const toolGroup = card.getByRole("group", { name: "Edit tool" });

  // ---- Every tool's options.
  for (const name of ["Move view", "Select", "Terrain", "Objects", "Walls", "Areas", "Furnish", "Block sight", "Erase terrain", "Clear sight"]) {
    await toolGroup.getByRole("button", { name: new RegExp(name) }).click();
    await expect(toolGroup.getByRole("button", { name: new RegExp(name) })).toHaveAttribute("aria-pressed", "true");
    await expectNoSeriousA11yViolations(page, EDITOR);
  }

  // ---- A draft: the draft bar, then the Discard confirm (Keep editing leaves it).
  const bar = card.getByRole("group", { name: "Draft" });
  await expect(bar).toContainText("players still see the published map");
  await expectNoSeriousA11yViolations(page, EDITOR);
  await bar.getByRole("button", { name: "Discard" }).click();
  await expect(bar.getByRole("group", { name: "Discard the draft?" })).toBeVisible();
  await expectNoSeriousA11yViolations(page, EDITOR);
  await bar.getByRole("button", { name: "Keep editing" }).click();

  // ---- A selected object (Select), a selected wall run, a selected area.
  await toolGroup.getByRole("button", { name: /Select/ }).click();
  let at = await pointAt(stage, 12.5, 8.5);
  await page.mouse.click(at.x, at.y);
  await expect(card.getByRole("group", { name: "Selected object: Crate" })).toBeVisible();
  await expectNoSeriousA11yViolations(page, EDITOR);
  at = await pointAt(stage, 23, 2);
  await page.mouse.click(at.x, at.y);
  await expect(card.getByTestId("combat-wall-panel")).toHaveAccessibleName("Selected wall: Wall");
  await expectNoSeriousA11yViolations(page, EDITOR);
  await page.keyboard.press("Escape");
  await toolGroup.getByRole("button", { name: /Areas/ }).click();
  at = await pointAt(stage, 4, 14);
  await page.mouse.click(at.x, at.y);
  await expect(card.getByTestId("combat-area-panel")).toBeVisible();
  await expectNoSeriousA11yViolations(page, EDITOR);

  // ---- A polygon area being drawn (two corners so far).
  await card.getByRole("group", { name: "New area shape" }).getByRole("button", { name: "Polygon" }).click();
  for (const [x, y] of [
    [10, 14],
    [14, 14],
  ] as const) {
    at = await pointAt(stage, x, y);
    await page.mouse.click(at.x, at.y);
  }
  await expect(card.getByTestId("combat-area-new")).toContainText("2 so far");
  await expectNoSeriousA11yViolations(page, EDITOR);
  await card.getByTestId("combat-area-new").getByRole("button", { name: "Cancel" }).click();

  // ---- Furnish: a room and the keyword furnisher's result line.
  await toolGroup.getByRole("button", { name: /Furnish/ }).click();
  const from = await pointAt(stage, 18, 12);
  const to = await pointAt(stage, 26, 18);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  const furnish = card.getByTestId("combat-furnish");
  await expect(furnish.getByTestId("combat-furnish-room")).toHaveText(/^Room: /);
  await furnish.getByRole("textbox", { name: "Theme" }).fill("crypt");
  await furnish.getByRole("button", { name: "✨ Furnish" }).click();
  await expect(furnish.getByTestId("combat-furnish-msg")).toContainText("keyword furnisher", { timeout: 30_000 });
  await expectNoSeriousA11yViolations(page, EDITOR);

  // ---- The Resize dialog.
  await card.getByRole("button", { name: /Resize map/ }).click();
  const dialog = page.getByRole("dialog", { name: "Resize map" });
  await expect(dialog).toBeVisible();
  await expectNoSeriousA11yViolations(page, { include: '[role="dialog"]' });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("on touch tablets the editor fits the screen and its tool, draft and wall buttons are 44 px", async ({ browser }) => {
  for (const viewport of TABLET_VIEWPORTS) {
    const context = await browser.newContext({ hasTouch: true, viewport });
    const page = await context.newPage();
    try {
      const { client, campaignId, url } = await openCombatMap(page);
      const { mapId } = await client.mutation(api.combatMaps.create, { campaignId, size: "medium", name: "Tablet keep", idempotencyKey: crypto.randomUUID() });
      await client.mutation(api.combatMapEdit.addObject, { campaignId, mapId, kind: "crate", x: 12.5, y: 8.5 });
      await page.goto(url);
      const card = await openEditor(page);
      const toolGroup = card.getByRole("group", { name: "Edit tool" });
      await expectFitsViewport(page);
      await expectTouchTargets(toolGroup.getByRole("button"));
      await expectTouchTargets(card.getByRole("group", { name: "Draft" }).getByRole("button"));
      await expectTouchTargets(card.getByRole("group", { name: "History" }).getByRole("button"));
      await toolGroup.getByRole("button", { name: /Walls/ }).click();
      const wallTools = card.getByTestId("combat-wall-tools");
      await expectTouchTargets(wallTools.getByRole("group", { name: "Wall tool" }).getByRole("button"));
      await expectTouchTargets(wallTools.getByRole("group", { name: "Wall kind" }).getByRole("button"));
      await expectFitsViewport(page);
      await expectNoSeriousA11yViolations(page, EDITOR);
    } finally {
      await context.close();
    }
  }
});
