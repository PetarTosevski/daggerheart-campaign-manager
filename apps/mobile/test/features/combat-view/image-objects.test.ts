import { expect, test } from "@jest/globals";

import { paintObjectsCanvas } from "../../../src/features/combat-map/paint-layout";
import { liveLayout } from "./fixtures";

// Real painter and CanvasKit (no map-mocks): the website's object painter drawn through the phone's Skia adapter.

/** How many pixels of the square at (x, y) are painted at all. */
async function painted(objects: object[], x: number, y: number): Promise<number> {
  const { canvas, cell } = await paintObjectsCanvas(liveLayout({ source: "image", objects: objects as never }));
  const data = canvas.getContext("2d")!.readPixels();
  let n = 0;
  for (let py = y * cell; py < (y + 1) * cell; py += 1) {
    for (let px = x * cell; px < (x + 1) * cell; px += 1) if ((data[(py * canvas.width + px) * 4 + 3] ?? 0) > 0) n += 1;
  }
  return n;
}

test("an image map's objects are drawn on a transparent layer, so the image shows around them (dcm-p8b1.3)", async () => {
  const crate = { _id: "o1", kind: "crate", x: 0.5, y: 0.5, r: 0.5, rot: 0 };
  expect(await painted([crate], 0, 0)).toBeGreaterThan(100);
  expect(await painted([crate], 3, 3)).toBe(0);
  const torch = { _id: "o2", kind: "walltorch", x: 2.5, y: 2.5, r: 0.5, rot: 0, dimReach: 5 };
  expect(await painted([torch], 2, 2)).toBeGreaterThan(20);
});
