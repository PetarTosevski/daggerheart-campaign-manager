import { expect, test, type Locator } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { gmAndPlayer } from "./live";

// ME13 (plan map-editor, dcm-5rhs.17): the draft in two browsers. The GM edits the live map in the editor (a wall
// between the player's character and a Wolf, a crate); the player, watching the same map, sees none of it (the Wolf
// stays in sight, no wall drawing, no crate) until the GM presses Publish. Then it all lands at once, with no reload.
// Discard of a later edit never reaches the player. The draft rules are in docs/tasks/TASK-ME5.md.

test.describe.configure({ timeout: 240_000 });

const W = 30;

/** Page coordinates of map point (x, y) in squares; the stage scrolled into view first (the GM's tool column is tall). */
async function pointAt(stage: Locator, x: number, y: number) {
  await stage.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const box = (await stage.boundingBox())!;
  const step = box.width / W;
  return { x: box.x + x * step, y: box.y + y * step };
}

test("the player sees nothing of the GM's draft until Publish, then all of it live; a discarded draft never reaches them", async ({ browser }) => {
  const t = await gmAndPlayer(browser);
  try {
    const { gm, player, client, playerClient, campaignId, characterName } = t;
    const { mapId } = await client.mutation(api.combatMaps.create, { campaignId, size: "medium", name: "Crossroads", idempotencyKey: crypto.randomUUID() });
    await client.mutation(api.combatMaps.setLive, { campaignId, mapId });

    // The scene, by day: the player's character at (4, 10) facing east, a Wolf eight squares east in plain sight.
    await client.mutation(api.combatTokens.addParty, { campaignId, mapId, idempotencyKey: crypto.randomUUID() });
    const { tokenId: wolfId } = await client.mutation(api.combatTokens.addCustom, { campaignId, mapId, name: "Wolf", hp: 4, side: "enemy", idempotencyKey: crypto.randomUUID() });
    const pc = (await client.query(api.combatTokensReads.list, { campaignId, mapId })).find((tok) => tok.name === characterName)!;
    await client.mutation(api.combatTokens.move, { campaignId, tokenId: pc._id, x: 4, y: 10 });
    await client.mutation(api.combatTokens.turn, { campaignId, tokenId: pc._id, angle: 0 });
    await client.mutation(api.combatTokens.move, { campaignId, tokenId: wolfId, x: 12, y: 10 });

    const url = `/campaigns/${campaignId}/combat-map`;
    await player.goto(url);
    const board = player.getByRole("region", { name: "Battle map" });
    await expect(board.getByRole("button", { name: /^Wolf, Enemy/ })).toBeVisible({ timeout: 30_000 });
    await expect(player.getByTestId("combat-map-walls")).toHaveCount(0);

    // ---- The GM, in the editor: a wall straight down x = 8 (a drag in Draw), then a crate.
    await gm.goto(url);
    const tools = gm.getByRole("complementary", { name: "Map tools" });
    const stage = gm.getByTestId("combat-stage");
    await expect(gm.getByTestId("combat-map-canvas")).toBeVisible();
    await gm.getByRole("button", { name: "Map tools" }).click();
    await tools.getByRole("group", { name: "Map mode" }).getByRole("button", { name: /Edit map/ }).click();
    const card = tools.getByRole("region", { name: "Edit by hand" });
    await card.getByRole("group", { name: "Edit tool" }).getByRole("button", { name: /Walls/ }).click();
    const from = await pointAt(stage, 8, 4);
    const to = await pointAt(stage, 8, 17);
    await gm.mouse.move(from.x, from.y);
    await gm.mouse.down();
    await gm.mouse.move(to.x, to.y, { steps: 10 });
    await gm.mouse.up();
    // A drag is one straight segment of the run being drawn; Done ends it.
    const drawing = card.getByTestId("combat-wall-tools").getByRole("group", { name: "Wall being drawn" });
    await expect(drawing).toContainText("2 corners");
    await drawing.getByRole("button", { name: "Done" }).click();
    await expect
      .poll(async () => (await client.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!.walls.map((w) => [w.kind, w.points]))
      .toEqual([
        [
          "wall",
          [
            [8, 4],
            [8, 17],
          ],
        ],
      ]);
    await card.getByRole("group", { name: "Edit tool" }).getByRole("button", { name: /Objects/ }).click();
    await card.getByRole("button", { name: "Crate", exact: true }).click();
    const crateAt = await pointAt(stage, 20.5, 3.5);
    await gm.mouse.click(crateAt.x, crateAt.y);
    await expect(card.getByRole("group", { name: "Selected object: Crate" })).toBeVisible();
    await expect.poll(async () => (await client.query(api.combatMaps.get, { campaignId, mapId, draft: true }))!.objects.map((o) => o.kind)).toEqual(["crate"]);
    await expect(card.getByRole("group", { name: "Draft" })).toContainText("players still see the published map");

    // ---- The player: still the published map. The Wolf in sight, no wall drawing, no crate, no walls in their reads.
    await expect(board.getByRole("button", { name: /^Wolf, Enemy/ })).toBeVisible();
    await expect(player.getByTestId("combat-map-walls")).toHaveCount(0);
    expect((await playerClient.query(api.combatMaps.live, { campaignId }))!.objects).toEqual([]);
    expect((await playerClient.query(api.combatMapWalls.list, { campaignId }))!.walls).toEqual([]);

    // ---- Publish: the wall hides the Wolf and is drawn on the player's map, live.
    await card.getByRole("group", { name: "Draft" }).getByRole("button", { name: "Publish" }).click();
    await expect(card.getByTestId("combat-draft-none")).toBeVisible();
    await expect(board.getByRole("button", { name: /^Wolf/ })).toHaveCount(0);
    await expect(player.getByTestId("combat-map-walls")).toBeVisible();
    await expect(board.getByRole("button", { name: new RegExp(`^${characterName} \\(your character\\)`) })).toBeVisible();
    await expect.poll(async () => (await playerClient.query(api.combatMaps.live, { campaignId }))!.objects.map((o) => o.kind)).toEqual(["crate"]);

    // ---- A later edit that is discarded: the GM deletes the wall in a new draft, then Discards. The player never
    // sees the Wolf again.
    await card.getByRole("group", { name: "Edit tool" }).getByRole("button", { name: /Select/ }).click();
    const onWall = await pointAt(stage, 8, 12);
    await gm.mouse.click(onWall.x, onWall.y);
    const wallCard = card.getByTestId("combat-wall-panel");
    await expect(wallCard).toHaveAccessibleName("Selected wall: Wall");
    await wallCard.getByRole("button", { name: "Delete" }).click();
    await expect.poll(async () => (await client.query(api.combatMapWalls.list, { campaignId, mapId, draft: true }))!.walls).toEqual([]);
    await expect(board.getByRole("button", { name: /^Wolf/ })).toHaveCount(0);
    await expect(player.getByTestId("combat-map-walls")).toBeVisible();
    const bar = card.getByRole("group", { name: "Draft" });
    await bar.getByRole("button", { name: "Discard" }).click();
    await bar.getByRole("group", { name: "Discard the draft?" }).getByRole("button", { name: "Discard changes" }).click();
    await expect(card.getByTestId("combat-draft-none")).toBeVisible();
    await expect.poll(() => client.query(api.combatMapDraft.status, { campaignId, mapId })).toBeNull();
    expect((await playerClient.query(api.combatMapWalls.list, { campaignId }))!.walls).toHaveLength(1);
    await expect(board.getByRole("button", { name: /^Wolf/ })).toHaveCount(0);
  } finally {
    await t.close();
  }
});
