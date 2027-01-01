import { expect, test, type Page } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { openCombatMap } from "./visual/helpers";

// Universal VTT import (plan .omc/plans/uvtt-import.yaml, tracer UV1): the GM picks a .dd2vtt file under New map and
// gets a map made from its image, with the grid lined up, the file's walls and doors on it and its lights as wall torches (UL1).

/** A 20 x 15 square map file at 70 px per square: a PNG drawn in the browser, two walls, a closed door and a light. */
async function mapFile(page: Page): Promise<Buffer> {
  const image = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(1400, 1050);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#55503f";
    ctx.fillRect(0, 0, 1400, 1050);
    ctx.fillStyle = "#8a7a5a";
    ctx.fillRect(140, 140, 700, 490);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (const b of bytes) text += String.fromCharCode(b);
    return btoa(text);
  });
  const pt = (x: number, y: number) => ({ x, y });
  return Buffer.from(
    JSON.stringify({
      format: 0.3,
      resolution: { map_origin: pt(0, 0), map_size: pt(20, 15), pixels_per_grid: 70 },
      line_of_sight: [
        [pt(2, 2), pt(12, 2), pt(12, 5)],
        [pt(12, 6), pt(12, 9), pt(2, 9), pt(2, 2)],
      ],
      portals: [{ position: pt(12, 5.5), bounds: [pt(12, 5), pt(12, 6)], rotation: 1.57, closed: true, freestanding: false }],
      lights: [{ position: pt(4, 4), range: 5, intensity: 1, color: "ffffaa", shadows: true }],
      image,
    }),
  );
}

test("the GM imports a Universal VTT map file: the image, its grid, walls and doors", async ({ page }) => {
  const { client, campaignId } = await openCombatMap(page);
  const tools = page.getByRole("complementary", { name: "Map tools" });
  await tools.getByRole("button", { name: "＋ New map" }).click();
  const box = tools.getByRole("group", { name: "New map" });
  await expect(box.getByRole("button", { name: /From a map file with walls/ })).toBeVisible();
  await box.getByTestId("map-uvtt-input").setInputFiles({ name: "Old keep.dd2vtt", mimeType: "application/json", buffer: await mapFile(page) });

  await expect(tools.getByTestId("map-uvtt-summary")).toHaveText("Imported 2 walls, 1 door and 1 wall torch.");
  const row = tools.getByRole("list", { name: "Campaign maps" }).getByRole("listitem").filter({ hasText: "Old keep" });
  await expect(row).toContainText("20 × 15 · Image");
  await expect(page.getByText("Old keep · 20 × 15 squares · 0 tokens")).toBeVisible();

  const maps = await client.query(api.combatMaps.list, { campaignId });
  const mapId = maps.find((m) => m.name === "Old keep")!._id;
  const walls = (await client.query(api.combatMapWalls.list, { campaignId, mapId }))!.walls;
  expect(walls.map((w) => [w.kind, w.points.length])).toEqual([
    ["door", 2],
    ["wall", 4],
    ["wall", 3],
  ]);
  const { objects } = (await client.query(api.combatMaps.get, { campaignId, mapId }))!;
  expect(objects.map(({ kind, x, y }) => ({ kind, x, y }))).toEqual([{ kind: "walltorch", x: 4, y: 4 }]);
  // Not checked: the torch on screen. An image map's canvas draws no objects yet (docs/tasks/TASK-UL1-UVTT-LIGHTS.md).

  // A file that is not a map is refused under the button; no map is made.
  await tools.getByRole("button", { name: "＋ New map" }).click();
  await box.getByTestId("map-uvtt-input").setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from('{"hello":1}') });
  await expect(box.getByRole("alert")).toContainText("not a Universal VTT map file");
  expect(await client.query(api.combatMaps.list, { campaignId })).toHaveLength(1);
});
