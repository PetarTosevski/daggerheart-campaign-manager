import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { decodeCells } from "../../src/components/combat-map/map-view/cells";
import { openCombatMap } from "./visual/helpers";

// ME13 (plan map-editor, dcm-5rhs.17): every editor tool on a tablet, with real touch input (Chromium's touch events
// through CDP, so the editor layer gets pointerType "touch"; the buttons are tapped too). At 1024 x 768 in a touch
// context the GM: paints a stroke with Terrain; places a crate with Objects; selects and drags it with Select; taps
// three corners of a wall with Walls; drags a new rectangle area with Areas; drags a room and furnishes it with
// Furnish (the keyword furnisher: the e2e backend has no Claude key, and the panel says so); taps a sight blocker with
// Block sight; erases terrain and clears the blocker; then zooms with two fingers in Terrain (nothing is painted) and
// pans with one finger in Move view. Every edit is in the draft; the published map is untouched. Gestures:
// docs/tasks/TASK-ME6.md; tools: TASK-ME8..ME11.md, TASK-MF3.md.

test.describe.configure({ timeout: 240_000 });
// A stuck action names itself instead of running into the test timeout.
test.use({ actionTimeout: 30_000 });

const W = 30;
const TABLET = { width: 1024, height: 768 };

type Pt = { x: number; y: number };

/** Touch input through CDP: one finger (tap, drag) or two (pinch). Coordinates are CSS pixels of the page. */
class Finger {
  constructor(private readonly cdp: CDPSession) {}

  private send(type: "touchStart" | "touchMove" | "touchEnd", points: Pt[]) {
    return this.cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id, radiusX: 4, radiusY: 4, force: 1 })) });
  }

  async tap(p: Pt) {
    await this.send("touchStart", [p]);
    await this.send("touchEnd", []);
  }

  /**
   * Taps the middle of a button. Buttons are tapped through this session too: after this session's touches, a
   * Playwright `locator.tap()` (sent through Playwright's own session) reached the button as pointer and touch events
   * but never as a click.
   */
  async press(target: Locator) {
    await target.scrollIntoViewIfNeeded();
    // A tap while the page still scrolls only stops the scroll: pointerdown and pointerup reach the button, click never
    // does (dcm-9atb: the tap came 10 ms after this scroll). A finger waits too.
    await this.rest();
    // Where it is once it stands still: the tool cards grow and shrink with the draft's answers, and a tap at the place a
    // button has just left does nothing (dcm-9atb).
    let box = (await target.boundingBox())!;
    await expect
      .poll(async () => {
        const last = box;
        box = (await target.boundingBox())!;
        return box.x === last.x && box.y === last.y && box.height === last.height;
      }, { intervals: [100] })
      .toBe(true);
    await this.tap({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  }

  /** Puts one finger down at `from`, moves it to `to` in `steps`, lifts it. */
  async drag(from: Pt, to: Pt, steps = 10) {
    await this.send("touchStart", [from]);
    for (let i = 1; i <= steps; i++) await this.send("touchMove", [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }]);
    await this.send("touchEnd", []);
    await this.rest();
  }

  /**
   * A finger's pause after a gesture before the next tap. Chromium's gesture detector turns a tap that starts within
   * its double-tap timeout (300 ms) of a drag's end into no click at all (seen in headless Chromium: pointerdown and
   * pointerup reach the button, click never does), and no hand taps a button that fast after a drag.
   */
  private rest() {
    return new Promise((resolve) => setTimeout(resolve, 400));
  }

  /** Two fingers around `centre`, `from` px apart, spread to `to` px apart. */
  async pinch(centre: Pt, from: number, to: number, steps = 10) {
    const at = (d: number): Pt[] => [
      { x: centre.x - d / 2, y: centre.y },
      { x: centre.x + d / 2, y: centre.y },
    ];
    await this.send("touchStart", at(from));
    for (let i = 1; i <= steps; i++) await this.send("touchMove", at(from + ((to - from) * i) / steps));
    await this.send("touchEnd", []);
    await this.rest();
  }
}

/** Scrolls the board into view (a tap on a tool button can scroll the page down the tall tool column); its box. */
async function onScreen(el: Locator) {
  await el.evaluate((node) => node.closest('[data-testid="combat-viewport"]')!.scrollIntoView({ block: "center" }));
  return (await el.boundingBox())!;
}

/** Page coordinates of map point (x, y) in squares (a square's centre is n + 0.5), the board scrolled into view. */
async function pointAt(stage: Locator, x: number, y: number): Promise<Pt> {
  const box = await onScreen(stage);
  const step = box.width / W;
  return { x: box.x + x * step, y: box.y + y * step };
}

async function openEditorOnTablet(page: Page) {
  const tools = page.getByRole("complementary", { name: "Map tools" });
  await expect(page.getByTestId("combat-map-canvas")).toBeVisible();
  await page.getByRole("button", { name: "Map tools" }).tap();
  await tools.getByRole("group", { name: "Map mode" }).getByRole("button", { name: /Edit map/ }).tap();
  const card = tools.getByRole("region", { name: "Edit by hand" });
  await expect(card).toBeVisible();
  return card;
}

test("on a touch tablet every editor tool works with fingers: pinch, pan, paint, place, select and drag, walls, areas, furnish, sight", async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: TABLET });
  const page = await context.newPage();
  try {
    const { client, campaignId, url } = await openCombatMap(page);
    const { mapId } = await client.mutation(api.combatMaps.create, { campaignId, size: "medium", name: "Tablet hall", idempotencyKey: crypto.randomUUID() });
    const draft = async () => (await client.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!;
    const draftWalls = async () => (await client.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!.walls;
    await page.goto(url);
    const card = await openEditorOnTablet(page);
    const toolGroup = card.getByRole("group", { name: "Edit tool" });
    const stage = page.getByTestId("combat-stage");
    const viewport = page.getByTestId("combat-viewport");
    const finger = new Finger(await context.newCDPSession(page));
    const pickTool = async (name: RegExp) => {
      await finger.press(toolGroup.getByRole("button", { name }));
      await expect(toolGroup.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    };

    // ---- Terrain: one finger strokes stone from (3, 3) to (7, 3) with the 1-square brush.
    await pickTool(/Terrain/);
    await finger.press(card.getByRole("button", { name: "stone", exact: true }));
    await finger.drag(await pointAt(stage, 3.5, 3.5), await pointAt(stage, 7.5, 3.5));
    await expect.poll(async () => Object.keys(decodeCells((await draft()).cells, W, 20).paint).sort()).toEqual(["3,3", "4,3", "5,3", "6,3", "7,3"]);
    // The first edit started a draft: the draft bar replaces the one-line note above the tools, which moves them.
    // Wait for it, or the next tap can land where a button was a moment ago.
    await expect(card.getByRole("group", { name: "Draft" })).toBeVisible();

    // ---- Objects: a tap places a crate at (12, 8).
    await pickTool(/Objects/);
    await finger.press(card.getByRole("button", { name: "Crate", exact: true }));
    await finger.tap(await pointAt(stage, 12.5, 8.5));
    await expect(card.getByRole("group", { name: "Selected object: Crate" })).toBeVisible();
    await expect.poll(async () => (await draft()).objects.map((o) => [o.kind, o.x, o.y])).toEqual([["crate", 12.5, 8.5]]);

    // ---- Select: a tap on empty map drops the selection, a tap on the crate selects it, a drag moves it to (15, 10).
    await pickTool(/Select/);
    await finger.tap(await pointAt(stage, 20.5, 15.5));
    await expect(card.getByRole("group", { name: "Selected object: Crate" })).toHaveCount(0);
    await finger.tap(await pointAt(stage, 12.5, 8.5));
    await expect(card.getByRole("group", { name: "Selected object: Crate" })).toBeVisible();
    await finger.drag(await pointAt(stage, 12.5, 8.5), await pointAt(stage, 15.5, 10.5));
    await expect.poll(async () => (await draft()).objects.map((o) => [o.kind, o.x, o.y])).toEqual([["crate", 15.5, 10.5]]);

    // ---- Walls: three tapped corners, then Done.
    await pickTool(/Walls/);
    const wallTools = card.getByTestId("combat-wall-tools");
    for (const [x, y] of [
      [20, 2],
      [26, 2],
      [26, 6],
    ] as const) {
      await finger.tap(await pointAt(stage, x, y));
    }
    const drawing = wallTools.getByRole("group", { name: "Wall being drawn" });
    await expect(drawing).toContainText("3 corners");
    await finger.press(drawing.getByRole("button", { name: "Done" }));
    await expect.poll(async () => (await draftWalls()).map((w) => [w.kind, w.points])).toEqual([
      [
        "wall",
        [
          [20, 2],
          [26, 2],
          [26, 6],
        ],
      ],
    ]);

    // ---- Areas: New area, Rectangle, water, a drag from (2, 12) to (6, 16).
    await pickTool(/Areas/);
    const areasBefore = (await draft()).areas.length;
    const newArea = card.getByTestId("combat-area-new");
    await finger.press(newArea.getByRole("group", { name: "New area shape" }).getByRole("button", { name: "Rectangle" }));
    await finger.press(newArea.getByRole("button", { name: "water", exact: true }));
    await finger.drag(await pointAt(stage, 2, 12), await pointAt(stage, 6, 16));
    await expect.poll(async () => (await draft()).areas.length).toBe(areasBefore + 1);
    const area = (await draft()).areas.at(-1)!;
    expect([area.shape, area.terrain]).toEqual(["rect", "water"]);
    await expect(card.getByTestId("combat-area-panel")).toHaveAccessibleName(/^Selected area: .*, water$/);

    // ---- Furnish: a dragged room from (18, 12) to (26, 18), the theme "tavern", Furnish. No Claude key on this
    // backend: the keyword furnisher places the objects and the panel says why.
    await pickTool(/Furnish/);
    const furnish = card.getByTestId("combat-furnish");
    // The area selected with Areas is the room until one is drawn.
    await expect(furnish.getByTestId("combat-furnish-room")).toHaveText("Room: 4 x 4 squares, a terrain area.");
    await finger.drag(await pointAt(stage, 18, 12), await pointAt(stage, 26, 18));
    await expect(furnish.getByTestId("combat-furnish-room")).toHaveText(/^Room: 8 x 6 squares/);
    const tavern = furnish.getByRole("group", { name: "Suggested themes" }).getByRole("button", { name: "tavern" });
    // dcm-9atb: this tap now and then does nothing on a CI runner. The log says whether the press reached the button, landed
    // elsewhere, or became no click.
    await page.evaluate(() => {
      const log: string[] = [];
      (window as unknown as { tapLog: string[] }).tapLog = log;
      for (const type of ["touchstart", "touchend", "touchcancel", "pointerdown", "pointerup", "pointercancel", "click", "scroll"])
        window.addEventListener(type, (e) => log.push(`${Math.round(e.timeStamp)} ${type} ${e.target instanceof HTMLElement ? `${e.target.tagName} "${e.target.textContent.slice(0, 20)}"` : "document"}`), { capture: true, passive: true });
    });
    await finger.press(tavern);
    await expect(tavern)
      .toHaveAttribute("aria-pressed", "true")
      .catch(async (error: Error) => {
        const log = await page.evaluate(() => (window as unknown as { tapLog: string[] }).tapLog);
        throw new Error(`${error.message}\nEvents after the tap:\n  ${log.join("\n  ")}`);
      });
    await expect(furnish.getByRole("textbox", { name: "Theme" })).toHaveValue("tavern");
    await expect(furnish.getByRole("button", { name: "✨ Furnish" })).toBeEnabled();
    await finger.press(furnish.getByRole("button", { name: "✨ Furnish" }));
    await expect(furnish.getByTestId("combat-furnish-msg")).toHaveText(/^Claude isn’t set up on this server, so the keyword furnisher placed \d+ objects?\. Undo takes it all back\.$/, {
      timeout: 30_000,
    });
    const furnished = (await draft()).objects.filter((o) => o.x > 18 && o.x < 26 && o.y > 12 && o.y < 18);
    expect(furnished.length).toBeGreaterThan(0);

    // ---- Block sight: a tap blocks square (10, 15); Erase terrain removes the stone at (5, 3) and leaves the blocker;
    // Clear sight removes the blocker.
    const cells = async () => decodeCells((await draft()).cells, W, 20);
    await pickTool(/Block sight/);
    await finger.tap(await pointAt(stage, 10.5, 15.5));
    await expect.poll(async () => [...(await cells()).block]).toEqual(["10,15"]);
    await pickTool(/Erase terrain/);
    await finger.tap(await pointAt(stage, 5.5, 3.5));
    await expect.poll(async () => Object.keys((await cells()).paint).sort()).toEqual(["3,3", "4,3", "6,3", "7,3"]);
    await pickTool(/Clear sight/);
    await finger.tap(await pointAt(stage, 10.5, 15.5));
    await expect.poll(async () => (await cells()).block.size).toBe(0);

    // ---- Terrain, two fingers (last, as the map is then zoomed in): a pinch zooms and paints nothing, since the
    // second finger cancels the stroke the first one started.
    await pickTool(/Terrain/);
    const paintedBefore = Object.keys((await cells()).paint).sort();
    const zoom = page.getByTestId("combat-zoom");
    const zoomBefore = await zoom.textContent();
    const vbox = await onScreen(viewport);
    await finger.pinch({ x: vbox.x + vbox.width / 2, y: vbox.y + vbox.height / 2 }, 80, 260);
    await expect(zoom).not.toHaveText(zoomBefore ?? "");

    // ---- Move view: one finger pans the zoomed map (the viewport scrolls).
    await pickTool(/Move view/);
    const scrollOf = () => viewport.evaluate((el) => ({ left: el.scrollLeft, top: el.scrollTop }));
    const panBox = await onScreen(viewport);
    const before = await scrollOf();
    await finger.drag({ x: panBox.x + panBox.width * 0.6, y: panBox.y + panBox.height * 0.6 }, { x: panBox.x + panBox.width * 0.4, y: panBox.y + panBox.height * 0.4 });
    await expect
      .poll(async () => {
        const now = await scrollOf();
        return now.left !== before.left || now.top !== before.top;
      })
      .toBe(true);
    expect(Object.keys((await cells()).paint).sort()).toEqual(paintedBefore);

    // ---- Nothing reached the published map: every edit went to the draft.
    expect((await client.query(api.combatMaps.get, { campaignId, mapId }))!.objects).toEqual([]);
    await expect(card.getByRole("group", { name: "Draft" })).toBeVisible();
  } finally {
    await context.close();
  }
});
