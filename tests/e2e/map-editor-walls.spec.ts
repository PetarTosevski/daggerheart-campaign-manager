import { expect, test, type Locator } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { openCombatMap } from "./visual/helpers";

// ME13 (plan map-editor, dcm-5rhs.17): walls and doors in the website editor, with the mouse. The GM draws a wall run
// corner by corner, puts a door into it (one undo step, the run keeps its id), opens the door, turns the last part
// into a secret door and reveals it, splits a run at a marked point; everything lands in the draft and reaches the
// published map only on Publish. Discard throws a later run away. Tools: TASK-ME8.md (wall tools), TASK-MF1.md
// (insertOpening, setPoints, door twins).

test.describe.configure({ timeout: 180_000 });

const W = 30;

/** Page coordinates of map point (x, y) in squares (a corner is a whole number); the stage scrolled into view first. */
async function pointAt(stage: Locator, x: number, y: number) {
  await stage.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const box = (await stage.boundingBox())!;
  const step = box.width / W;
  return { x: box.x + x * step, y: box.y + y * step };
}

test("the GM draws walls, adds a door, opens it, makes a secret door and splits a run; Publish lands it, Discard drops it", async ({ page }) => {
  const { client, campaignId, url } = await openCombatMap(page);
  const { mapId } = await client.mutation(api.combatMaps.create, { campaignId, size: "medium", name: "Keep", idempotencyKey: crypto.randomUUID() });
  const draftRuns = async () => (await client.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!.walls;
  const publishedRuns = async () => (await client.query(api.combatMapWalls.list, { campaignId, mapId }))!.walls;
  const shape = (runs: Awaited<ReturnType<typeof draftRuns>>) =>
    runs.map((w) => ({ kind: w.kind, points: w.points, ...(w.open ? { open: true } : {}), ...(w.revealed ? { revealed: true } : {}) })).sort((a, b) => a.points[0]![0]! - b.points[0]![0]! || a.points[0]![1]! - b.points[0]![1]!);

  await page.goto(url);
  const tools = page.getByRole("complementary", { name: "Map tools" });
  const stage = page.getByTestId("combat-stage");
  await expect(page.getByTestId("combat-map-canvas")).toBeVisible();
  await page.getByRole("button", { name: "Map tools" }).click();
  await tools.getByRole("group", { name: "Map mode" }).getByRole("button", { name: /Edit map/ }).click();
  const card = tools.getByRole("region", { name: "Edit by hand" });
  await expect(card.getByTestId("combat-draft-none")).toHaveText("Players see this map as it is. Your first edit starts a draft.");
  // No walls yet: no wall canvas at all (ME7).
  await expect(page.getByTestId("combat-map-walls")).toHaveCount(0);

  // ---- Draw: three corners, then Done. Corners snap to square corners.
  await card.getByRole("group", { name: "Edit tool" }).getByRole("button", { name: /Walls/ }).click();
  const wallTools = card.getByTestId("combat-wall-tools");
  await expect(wallTools.getByRole("group", { name: "Wall tool" }).getByRole("button", { name: "Draw" })).toHaveAttribute("aria-pressed", "true");
  await expect(wallTools.getByRole("group", { name: "Wall kind" }).getByRole("button", { name: "Wall", exact: true })).toHaveAttribute("aria-pressed", "true");
  for (const [x, y] of [
    [5.1, 5.05],
    [15, 4.9],
    [15.05, 10],
  ] as const) {
    const at = await pointAt(stage, x, y);
    await page.mouse.click(at.x, at.y);
  }
  const drawing = wallTools.getByRole("group", { name: "Wall being drawn" });
  await expect(drawing).toContainText("3 corners");
  await drawing.getByRole("button", { name: "Done" }).click();
  await expect.poll(async () => shape(await draftRuns())).toEqual([{ kind: "wall", points: [[5, 5], [15, 5], [15, 10]] }]);
  const [run] = await draftRuns();
  await expect(card.getByRole("group", { name: "Draft" })).toContainText("players still see the published map");
  await expect(page.getByTestId("combat-map-walls")).toBeVisible();
  expect(await publishedRuns()).toEqual([]);

  // ---- Add door: a click on the wall puts a one-square door into it; the part before keeps the run's id.
  await wallTools.getByRole("group", { name: "Wall tool" }).getByRole("button", { name: "Add door" }).click();
  let at = await pointAt(stage, 10.5, 5);
  await page.mouse.click(at.x, at.y);
  const withDoor = [
    { kind: "wall", points: [[5, 5], [10, 5]] },
    { kind: "door", points: [[10, 5], [11, 5]] },
    { kind: "wall", points: [[11, 5], [15, 5], [15, 10]] },
  ];
  await expect.poll(async () => shape(await draftRuns())).toEqual(withDoor);
  expect((await draftRuns()).find((w) => w.points[0]![0] === 5)?._id).toBe(run!._id);

  // ---- One undo puts the run back whole under its id (MF1 setPoints); redo brings the door back.
  const history = card.getByRole("group", { name: "History" });
  await history.getByRole("button", { name: "↶ Undo" }).click();
  await expect.poll(async () => (await draftRuns()).map((w) => [w._id, w.kind, w.points])).toEqual([[run!._id, "wall", [[5, 5], [15, 5], [15, 10]]]]);
  await history.getByRole("button", { name: "↷ Redo" }).click();
  await expect.poll(async () => shape(await draftRuns())).toEqual(withDoor);

  // ---- Edit points: click the door to select it, open it (live play, not an undo step).
  await wallTools.getByRole("group", { name: "Wall tool" }).getByRole("button", { name: "Edit points" }).click();
  at = await pointAt(stage, 10.5, 5);
  await page.mouse.click(at.x, at.y);
  const doorCard = card.getByRole("group", { name: "Selected wall: Door" });
  await expect(doorCard).toBeVisible();
  await doorCard.getByRole("button", { name: /Closed · click to open/ }).click();
  await expect(doorCard.getByRole("button", { name: /Open · click to close/ })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await draftRuns()).find((w) => w.kind === "door")?.open).toBe(true);
  await doorCard.getByRole("button", { name: "Done" }).click();
  await expect(doorCard).toHaveCount(0);

  // ---- The last part: a secret door, revealed. Kind changes are undo steps; the reveal is live play.
  at = await pointAt(stage, 15, 8);
  await page.mouse.click(at.x, at.y);
  const wallCard = card.getByTestId("combat-wall-panel");
  await expect(wallCard).toHaveAccessibleName("Selected wall: Wall");
  await wallCard.getByRole("group", { name: "Wall kind" }).getByRole("button", { name: "Secret door" }).click();
  await expect(wallCard).toHaveAccessibleName("Selected wall: Secret door");
  await wallCard.getByRole("button", { name: /Hidden · click to reveal/ }).click();
  await expect(wallCard.getByRole("button", { name: /Revealed · click to hide again/ })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await draftRuns()).find((w) => w.kind === "secret")?.revealed).toBe(true);

  // ---- Split the first part at a marked point (a click on the selected run marks it), then Split here.
  await wallCard.getByRole("button", { name: "Done" }).click();
  at = await pointAt(stage, 7, 5);
  await page.mouse.click(at.x, at.y);
  const firstCard = card.getByRole("group", { name: "Selected wall: Wall" });
  await expect(firstCard).toBeVisible();
  await expect(firstCard.getByRole("button", { name: "Split here" })).toBeEnabled();
  await firstCard.getByRole("button", { name: "Split here" }).click();
  await expect.poll(async () => (await draftRuns()).filter((w) => w.kind === "wall").map((w) => w.points).sort()).toEqual([
    [
      [5, 5],
      [7, 5],
    ],
    [
      [7, 5],
      [10, 5],
    ],
  ]);
  expect(await publishedRuns()).toEqual([]);

  // ---- Publish: the published map now holds the four runs, the door open and the secret door revealed.
  await card.getByRole("group", { name: "Draft" }).getByRole("button", { name: "Publish" }).click();
  // The bar goes at once (optimistic); the server's Publish follows.
  await expect(card.getByTestId("combat-draft-none")).toBeVisible();
  await expect.poll(() => client.query(api.combatMapDraft.status, { campaignId, mapId })).toBeNull();
  expect(shape(await publishedRuns())).toEqual([
      { kind: "wall", points: [[5, 5], [7, 5]] },
      { kind: "wall", points: [[7, 5], [10, 5]] },
      { kind: "door", points: [[10, 5], [11, 5]], open: true },
      { kind: "secret", points: [[11, 5], [15, 5], [15, 10]], revealed: true },
    ]);
  // Publish ends the undo history (the draft's ids end with it).
  await expect(history.getByRole("button", { name: "↶ Undo" })).toBeDisabled();

  // ---- Discard: a new run starts a draft; Discard asks, then throws it away and the published runs stay.
  await wallTools.getByRole("group", { name: "Wall tool" }).getByRole("button", { name: "Draw" }).click();
  await wallTools.getByRole("group", { name: "Wall kind" }).getByRole("button", { name: "Low wall" }).click();
  // A drag draws one straight segment of the run; Done ends it.
  const from = await pointAt(stage, 20, 12);
  const to = await pointAt(stage, 26, 12);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect(drawing).toContainText("2 corners");
  await drawing.getByRole("button", { name: "Done" }).click();
  await expect.poll(async () => (await draftRuns()).filter((w) => w.kind === "low").map((w) => w.points)).toEqual([
    [
      [20, 12],
      [26, 12],
    ],
  ]);
  const bar = card.getByRole("group", { name: "Draft" });
  await bar.getByRole("button", { name: "Discard" }).click();
  const confirm = bar.getByRole("group", { name: "Discard the draft?" });
  await expect(confirm).toContainText("Throw away every change since the draft began?");
  await confirm.getByRole("button", { name: "Discard changes" }).click();
  await expect(card.getByTestId("combat-draft-none")).toBeVisible();
  await expect.poll(() => client.query(api.combatMapDraft.status, { campaignId, mapId })).toBeNull();
  expect((await publishedRuns()).map((w) => w.kind).sort()).toEqual(["door", "secret", "wall", "wall"]);
  await expect.poll(async () => (await draftRuns()).map((w) => w.kind).sort()).toEqual(["door", "secret", "wall", "wall"]);
});

// dcm-wxdw: the other cut-ins of the Walls tool. Each 'Add …' mode puts a one-square piece of its kind into the wall
// under the click (snapped to the squares), like Add door. 'Add one-way' has no side picker: the piece gets the
// server's default open side, left, stored as absent (dcm-hukf); the selected piece's card shows Left pressed.
test("the GM cuts a window, a secret door, a low wall and a one-way piece into a wall; Publish lands them", async ({ page }) => {
  const { client, campaignId, url } = await openCombatMap(page);
  const { mapId } = await client.mutation(api.combatMaps.create, { campaignId, size: "medium", name: "Hall", idempotencyKey: crypto.randomUUID() });
  const draftRuns = async () => (await client.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!.walls;
  const publishedRuns = async () => (await client.query(api.combatMapWalls.list, { campaignId, mapId }))!.walls;
  const shape = (runs: Awaited<ReturnType<typeof draftRuns>>) =>
    runs
      .map((w) => ({ kind: w.kind, points: w.points, ...(w.side ? { side: w.side } : {}), ...(w.open ? { open: true } : {}), ...(w.revealed ? { revealed: true } : {}) }))
      .sort((a, b) => a.points[0]![0]! - b.points[0]![0]! || a.points[0]![1]! - b.points[0]![1]!);

  await page.goto(url);
  const tools = page.getByRole("complementary", { name: "Map tools" });
  const stage = page.getByTestId("combat-stage");
  await expect(page.getByTestId("combat-map-canvas")).toBeVisible();
  await page.getByRole("button", { name: "Map tools" }).click();
  await tools.getByRole("group", { name: "Map mode" }).getByRole("button", { name: /Edit map/ }).click();
  const card = tools.getByRole("region", { name: "Edit by hand" });
  await expect(card.getByTestId("combat-draft-none")).toBeVisible();

  // ---- One straight wall to cut into: a drag from (2, 3) to (26, 3), then Done.
  await card.getByRole("group", { name: "Edit tool" }).getByRole("button", { name: /Walls/ }).click();
  const wallTools = card.getByTestId("combat-wall-tools");
  const mode = wallTools.getByRole("group", { name: "Wall tool" });
  await expect(wallTools.getByRole("group", { name: "Wall kind" }).getByRole("button", { name: "Wall", exact: true })).toHaveAttribute("aria-pressed", "true");
  const from = await pointAt(stage, 2, 3);
  const to = await pointAt(stage, 26, 3);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  const drawing = wallTools.getByRole("group", { name: "Wall being drawn" });
  await expect(drawing).toContainText("2 corners");
  await drawing.getByRole("button", { name: "Done" }).click();
  await expect.poll(async () => shape(await draftRuns())).toEqual([{ kind: "wall", points: [[2, 3], [26, 3]] }]);
  const [run] = await draftRuns();

  // ---- Each cut-in: pick the mode, click the wall; a one-square piece lands there and the wall is cut around it.
  const cuts = [
    { label: "Add window", kind: "window", x: 4 },
    { label: "Add secret door", kind: "secret", x: 8 },
    { label: "Add low wall", kind: "low", x: 12 },
    { label: "Add one-way", kind: "oneway", x: 16 },
  ] as const;
  let start = 2;
  const expected: { kind: string; points: number[][] }[] = [];
  for (const cut of cuts) {
    await mode.getByRole("button", { name: cut.label }).click();
    await expect(mode.getByRole("button", { name: cut.label })).toHaveAttribute("aria-pressed", "true");
    const at = await pointAt(stage, cut.x + 0.5, 3);
    await page.mouse.click(at.x, at.y);
    expected.push({ kind: "wall", points: [[start, 3], [cut.x, 3]] }, { kind: cut.kind, points: [[cut.x, 3], [cut.x + 1, 3]] });
    start = cut.x + 1;
    await expect.poll(async () => shape(await draftRuns())).toEqual([...expected, { kind: "wall", points: [[start, 3], [26, 3]] }]);
  }
  const withCuts = [...expected, { kind: "wall", points: [[start, 3], [26, 3]] }];
  // The first part keeps the run's id; the secret door starts hidden; the one-way piece has the default side (left, stored as absent).
  const drafted = await draftRuns();
  expect(drafted.find((w) => w.points[0]![0] === 2)?._id).toBe(run!._id);
  expect(drafted.find((w) => w.kind === "secret")?.revealed).toBeUndefined();
  expect(drafted.find((w) => w.kind === "oneway")?.side).toBeUndefined();
  expect(await publishedRuns()).toEqual([]);

  // ---- The one-way piece, selected: its card shows the open side as Left.
  await mode.getByRole("button", { name: "Edit points" }).click();
  const at = await pointAt(stage, 16.5, 3);
  await page.mouse.click(at.x, at.y);
  const oneWayCard = card.getByRole("group", { name: "Selected wall: One-way" });
  await expect(oneWayCard).toBeVisible();
  const side = oneWayCard.getByRole("group", { name: "Open side" });
  await expect(side.getByRole("button", { name: "Left" })).toHaveAttribute("aria-pressed", "true");
  await expect(side.getByRole("button", { name: "Right" })).toHaveAttribute("aria-pressed", "false");
  await oneWayCard.getByRole("button", { name: "Done" }).click();
  await expect(oneWayCard).toHaveCount(0);

  // ---- Publish: the published map holds the wall and its four cut-ins.
  await card.getByRole("group", { name: "Draft" }).getByRole("button", { name: "Publish" }).click();
  await expect(card.getByTestId("combat-draft-none")).toBeVisible();
  await expect.poll(() => client.query(api.combatMapDraft.status, { campaignId, mapId })).toBeNull();
  expect(shape(await publishedRuns())).toEqual(withCuts);
});
