import type { Locator } from "@playwright/test";

/**
 * A locator's bounding box in CSS pixels: the screen box over the website's root zoom (dcm-1i3z, dcm-jkxa: 0.8 on
 * mouse screens, 1 on touch), so a spec can compare it with the design's sizes (a 56 px bar, a 300 px sidebar).
 * Measured like tests/e2e/zoom.ts `rootZoom`. Null when the element has no box.
 */
export async function cssBox(locator: Locator): Promise<{ x: number; y: number; width: number; height: number } | null> {
  return locator.evaluate((el) => {
    const html = document.documentElement;
    const rootWidth = html.getBoundingClientRect().width;
    const zoom = html.offsetWidth > 0 && rootWidth > 0 ? rootWidth / html.offsetWidth : 1;
    const box = el.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) return null;
    return { x: box.x / zoom, y: box.y / zoom, width: box.width / zoom, height: box.height / zoom };
  });
}
