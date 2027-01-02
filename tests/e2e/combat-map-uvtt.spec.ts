import { expect, test, type Page } from "@playwright/test";
import type { ConvexHttpClient } from "convex/browser";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { signInAsTestGm } from "./fixtures";
import { bardDraft, convexAs, openCombatMap } from "./visual/helpers";

// Universal VTT import (plan .omc/plans/uvtt-import.yaml, tracer UV1): the GM picks a .dd2vtt file under New map and
// gets a map made from its image, with the grid lined up, the file's walls and doors on it and its lights as wall torches (UL1).
// UL2 (plan answers-0101): a torch reaches as far as the file says, an image map draws its objects, and the Objects tool
// works there.

const PLAYER = "e2e-player@example.test";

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
  expect(objects.map(({ kind, x, y, dimReach }) => ({ kind, x, y, dimReach }))).toEqual([{ kind: "walltorch", x: 4, y: 4, dimReach: 5 }]);

  // A file that is not a map is refused under the button; no map is made.
  await tools.getByRole("button", { name: "＋ New map" }).click();
  await box.getByTestId("map-uvtt-input").setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from('{"hello":1}') });
  await expect(box.getByRole("alert")).toContainText("not a Universal VTT map file");
  expect(await client.query(api.combatMaps.list, { campaignId })).toHaveLength(1);
});

/** Where a point of the map (squares) is on screen, with the board scrolled so that it is in the middle of its viewport. */
async function onScreen(page: Page, mapW: number, x: number, y: number) {
  const canvas = page.getByTestId("combat-map-canvas");
  await page.getByTestId("combat-viewport").evaluate((el) => el.scrollIntoView({ block: "start" }));
  const at = async () => {
    const box = (await canvas.boundingBox())!;
    const step = box.width / mapW;
    return { x: box.x + x * step, y: box.y + y * step, step };
  };
  const from = await at();
  const view = (await page.getByTestId("combat-viewport").boundingBox())!;
  await page.getByTestId("combat-viewport").evaluate((el, [dx, dy]) => el.scrollBy(dx!, dy!), [from.x - view.x - view.width / 2, from.y - view.y - view.height / 2]);
  return at();
}

/**
 * How many pixels around a point of the map (squares) are the bright orange and yellow of a drawn flame. Read from a
 * screenshot: the map canvas holds an image from another origin, so the page may not read its pixels.
 */
async function flamePixels(page: Page, mapW: number, x: number, y: number): Promise<number> {
  const at = await onScreen(page, mapW, x, y);
  const half = at.step * 0.25;
  const png = await page.screenshot({ clip: { x: at.x - half, y: at.y - half, width: 2 * half, height: 2 * half } });
  return page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i]! > 235 && data[i + 1]! > 130 && data[i + 2]! < 160) n++;
    return n;
  }, png.toString("base64"));
}

/** Imports `mapFile` as "Old keep" through the New map box; the map tools stay open. */
async function importOldKeep(page: Page, client: ConvexHttpClient, campaignId: Id<"campaigns">) {
  const tools = page.getByRole("complementary", { name: "Map tools" });
  await tools.getByRole("button", { name: "＋ New map" }).click();
  await tools.getByTestId("map-uvtt-input").setInputFiles({ name: "Old keep.dd2vtt", mimeType: "application/json", buffer: await mapFile(page) });
  await expect(tools.getByTestId("map-uvtt-summary")).toHaveText("Imported 2 walls, 1 door and 1 wall torch.");
  const mapId = (await client.query(api.combatMaps.list, { campaignId })).find((m) => m.name === "Old keep")!._id;
  return { tools, mapId };
}

test("an imported torch is drawn on the map image for the GM and a player", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { client, campaignId, url } = await openCombatMap(page);
  const { mapId } = await importOldKeep(page, client, campaignId);
  await expect.poll(() => flamePixels(page, 20, 4, 3.9)).toBeGreaterThan(10);
  expect(await flamePixels(page, 20, 8, 6)).toBe(0);

  const context = await browser.newContext();
  const player = await context.newPage();
  try {
    const code = await client.mutation(api.members.rotateJoinCode, { campaignId });
    await signInAsTestGm(player, PLAYER);
    await expect(player).toHaveURL("/");
    const playerClient = await convexAs(player);
    await playerClient.mutation(api.members.joinByCode, { code });
    await playerClient.mutation(api.characters.create, { campaignId, draft: bardDraft("Ash"), idempotencyKey: crypto.randomUUID() });
    // Ash stands right of the torch in daylight and looks at it (the torch is well inside the cone, off the fog's soft edge).
    await client.mutation(api.combatMaps.setLive, { campaignId, mapId });
    await client.mutation(api.combatTokens.addParty, { campaignId, mapId, idempotencyKey: crypto.randomUUID() });
    const ash = (await client.query(api.combatTokensReads.list, { campaignId, mapId })).find((t) => t.name === "Ash")!;
    await client.mutation(api.combatTokens.move, { campaignId, tokenId: ash._id, x: 8, y: 4 });
    await client.mutation(api.combatTokens.turn, { campaignId, tokenId: ash._id, angle: Math.PI });

    await player.goto(url);
    await expect(player.getByTestId("combat-map-canvas")).toBeVisible();
    await expect.poll(() => flamePixels(player, 20, 4, 3.9)).toBeGreaterThan(10);

    // The GM puts the torch out: the player's map is repainted without its flame.
    const [torch] = (await client.query(api.combatMaps.get, { campaignId, mapId }))!.objects;
    await client.mutation(api.combatVision.toggleLight, { campaignId, objectId: torch!._id, lit: false });
    await expect.poll(() => flamePixels(player, 20, 4, 3.9)).toBe(0);
  } finally {
    await context.close();
  }
});

test("on an image map the GM adds, moves, turns and deletes an object with the Objects tool, and deletes the imported torch", async ({ page }) => {
  test.setTimeout(120_000);
  const { client, campaignId } = await openCombatMap(page);
  const { tools, mapId } = await importOldKeep(page, client, campaignId);
  const draftObjects = async () =>
    (await client.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!.objects.map(({ kind, x, y, dimReach }) => [kind, x, y, dimReach ?? null]);
  const torch = ["walltorch", 4, 4, 5];

  await tools.getByRole("group", { name: "Map mode" }).getByRole("button", { name: /Edit map/ }).click();
  const card = tools.getByRole("region", { name: "Edit by hand" });
  const toolGroup = card.getByRole("group", { name: "Edit tool" });
  await expect(toolGroup.getByRole("button")).toHaveText(["✋ Move view", "⬚ Select", "🌲 Objects", "🧱 Walls", "▦ Block sight", "⌫ Clear sight"]);
  // The O shortcut picks Objects here too, and the button's tooltip names it (dcm-p8b1.2).
  const objectsTool = toolGroup.getByRole("button", { name: /Objects/ });
  await expect(objectsTool).toHaveAttribute("title", /Objects \(O\)$/);
  await page.keyboard.press("o");
  await expect(objectsTool).toHaveAttribute("aria-pressed", "true");

  // Add: a campfire in square (8, 6).
  await card.getByRole("button", { name: "Campfire", exact: true }).click();
  const from = await onScreen(page, 20, 8.5, 6.5);
  await page.mouse.click(from.x, from.y);
  const panel = card.getByRole("group", { name: "Selected object: Campfire" });
  await expect(panel).toBeVisible();
  await expect.poll(draftObjects).toEqual([torch, ["campfire", 8.5, 6.5, null]]);
  await expect.poll(() => flamePixels(page, 20, 8.5, 6.5)).toBeGreaterThan(10);

  // Move: drag it two squares right and one down; the old square shows the image again.
  const grab = await onScreen(page, 20, 8.5, 6.5);
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 2 * grab.step, grab.y + grab.step, { steps: 6 });
  await page.mouse.up();
  await expect.poll(draftObjects).toEqual([torch, ["campfire", 10.5, 7.5, null]]);
  await expect.poll(() => flamePixels(page, 20, 10.5, 7.5)).toBeGreaterThan(10);
  expect(await flamePixels(page, 20, 8.5, 6.5)).toBe(0);

  // Turn, then delete.
  await panel.getByRole("button", { name: "Rotate right" }).click();
  await expect.poll(async () => (await client.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!.objects[1]!.rot).toBeGreaterThan(0);
  await panel.getByRole("button", { name: "Delete" }).click();
  await expect.poll(draftObjects).toEqual([torch]);
  await expect.poll(() => flamePixels(page, 20, 10.5, 7.5)).toBe(0);

  // The imported torch: its panel names the file's range, it can be deleted, and Undo brings it back with its reach.
  const at = await onScreen(page, 20, 4, 4);
  await page.mouse.click(at.x, at.y);
  const torchPanel = card.getByTestId("combat-object-panel");
  await expect(torchPanel).toContainText("At night: clear to 2.5 squares, dim to 5.");
  await torchPanel.getByRole("button", { name: "Delete" }).click();
  await expect.poll(draftObjects).toEqual([]);
  await expect.poll(() => flamePixels(page, 20, 4, 3.9)).toBe(0);
  await card.getByRole("button", { name: /Undo/ }).click();
  await expect.poll(draftObjects).toEqual([torch]);
  await expect.poll(() => flamePixels(page, 20, 4, 3.9)).toBeGreaterThan(10);

  // Duplicate (Ctrl + D): the copy reaches as far as the imported torch (dcm-p8b1.1).
  await page.mouse.click(at.x, at.y);
  await expect(torchPanel).toBeVisible();
  await page.keyboard.press("ControlOrMeta+d");
  const reaches = async () => (await client.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!.objects.map((o) => [o.kind, o.dimReach]);
  await expect.poll(reaches).toEqual([["walltorch", 5], ["walltorch", 5]]);
});
