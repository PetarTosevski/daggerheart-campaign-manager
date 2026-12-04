// World map HD (plan world-map-hd, WM2): the World Map loads a built-in map's large file (WM1, Witherwild 4x) only when
// the map is drawn wider, in device pixels (map CSS width x devicePixelRatio x the root CSS zoom), than the 1x file
// (1553 px). A laptop-sized window at devicePixelRatio 1 never requests it. On a 2x screen with the map in full screen
// (how a TV shows it; in the board the map is at most ~934 CSS px wide) it is requested, the 1x file stays shown until
// it has loaded, and then it becomes the map's background.

import { expect, test, type Page } from "@playwright/test";

import { WORLD_MAPS } from "../../src/lib/world/map-state";
import hd from "../../src/lib/world/map-hd.generated.json";
import { openAdversaries } from "./visual/helpers";

test.describe.configure({ timeout: 120_000 });

const BASE = `/design-assets/${WORLD_MAPS.witherwild.asset}.jpg`;
const LARGE = hd.witherwild.path;

/** Starts a Witherwild campaign and opens its World Map; returns the map's art layer. */
async function openWitherwildWorld(page: Page) {
  const { campaignId } = await openAdversaries(page, "witherwild");
  await page.goto(`/campaigns/${campaignId}/world`);
  const map = page.getByRole("application", { name: /^Map of/ });
  await expect(map).toBeVisible();
  return map.locator("[data-map]");
}

const background = (canvas: ReturnType<Page["locator"]>) => canvas.evaluate((el) => (el as HTMLElement).style.backgroundImage);

/** The map's drawn width in device pixels: its on-screen (client) width, which includes the root zoom, x devicePixelRatio. */
const deviceWidth = (canvas: ReturnType<Page["locator"]>) => canvas.evaluate((el) => el.getBoundingClientRect().width * window.devicePixelRatio);

test.describe("a laptop window at devicePixelRatio 1", () => {
  test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

  test("draws the 1x Witherwild map and never requests the large one", async ({ page }) => {
    const large: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/design-assets/hd/")) large.push(request.url());
    });
    const canvas = await openWitherwildWorld(page);
    await expect.poll(() => background(canvas)).toContain(BASE);
    expect(await deviceWidth(canvas)).toBeLessThan(WORLD_MAPS.witherwild.width);
    // Well past the 150 ms the pick waits for the zoom to settle.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1500)));
    expect(large).toEqual([]);
    expect(await background(canvas)).toContain(BASE);
  });
});

test.describe("a 2x screen", () => {
  test.use({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });

  test("in full screen requests the large Witherwild map, keeps the 1x one until it has loaded, then draws it", async ({ page }) => {
    const large: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/design-assets/hd/")) large.push(new URL(request.url()).pathname);
    });
    // Hold the large file back so the 1x one can be seen still in place while it loads.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/design-assets/hd/**", async (route) => {
      await held;
      await route.continue();
    });

    const canvas = await openWitherwildWorld(page);
    await expect.poll(() => background(canvas)).toContain(BASE);
    // The map's full screen, as on a TV: the map fills the window, so it is drawn far wider than in the board.
    await page.getByRole("button", { name: "Full screen" }).click();
    await expect(page.getByRole("button", { name: "Exit full screen (Esc)" })).toBeVisible();
    await expect.poll(() => large, { timeout: 30_000 }).toContain(LARGE);
    expect(await deviceWidth(canvas)).toBeGreaterThan(WORLD_MAPS.witherwild.width);
    expect(await background(canvas)).toContain(BASE);

    release();
    await expect.poll(() => background(canvas), { timeout: 60_000 }).toContain(LARGE);
    // Only Witherwild's large file, no other map's.
    expect(new Set(large)).toEqual(new Set([LARGE]));
  });
});
