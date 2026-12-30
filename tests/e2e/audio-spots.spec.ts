import { expect as baseExpect, test, type Page } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { openMapTools } from "./hud/helpers";
import { gmAndPlayer } from "./live";

// Sounds placed on a combat map (plan .omc/plans/audio-player-v2.yaml, tracer AV4): the GM adds a track to the live map,
// drags its marker and switches it off; the player's open page has an audio element for it only while their token is
// in earshot, without a reload.

// Live updates on a heavily loaded machine can take longer than the default 5 s; nothing here waits on a timer.
const expect = baseExpect.configure({ timeout: 15_000 });

const FIRE_URL = "https://sounds.example.test/camp_fire.wav";

/** Thirty seconds of silence as a WAV file (8 kHz, mono, 8 bit), served for the link so no network is needed. */
function wav(): Buffer {
  const samples = 240_000;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples, 40);
  return Buffer.concat([header, Buffer.alloc(samples, 128)]);
}

const serveTracks = (page: Page) =>
  page.route("https://sounds.example.test/**", (route) => route.fulfill({ status: 200, contentType: "audio/wav", body: wav(), headers: { "Access-Control-Allow-Origin": "*" } }));

test("a sound placed on the live map is heard by the player whose token is near it", async ({ browser }) => {
  test.setTimeout(120_000);
  const table = await gmAndPlayer(browser);
  const { gm, player, client, playerClient, campaignId, characterName } = table;
  const shots = process.env.SOUND_SHOT_DIR;
  try {
    await serveTracks(gm);
    await serveTracks(player);
    // A 30 x 20 map (the first one is live) with the player's token at (12, 9), and one track in the library.
    const { mapId } = await client.mutation(api.combatMaps.create, { campaignId, size: "medium", name: "Camp", idempotencyKey: crypto.randomUUID() });
    await client.mutation(api.combatTokens.addParty, { campaignId, mapId, idempotencyKey: crypto.randomUUID() });
    const token = (await client.query(api.combatTokensReads.list, { campaignId, mapId })).find((t) => t.name === characterName)!;
    await client.mutation(api.combatTokens.move, { campaignId, tokenId: token._id, x: 12, y: 9 });
    const { playlistId } = await client.mutation(api.audio.createPlaylist, { campaignId, name: "Places" });
    await client.mutation(api.audio.addUrlTrack, { campaignId, playlistId, url: FIRE_URL });

    await gm.setViewportSize({ width: 1440, height: 900 });
    await gm.goto(`/campaigns/${campaignId}/combat-map`);
    await player.goto(`/campaigns/${campaignId}/combat-map`);
    await expect(player.getByTestId("combat-token")).toHaveCount(1);
    await expect(player.getByTestId("spot-audio")).toHaveCount(0);

    // The GM adds it from the Map tools drawer: it lands in the middle, 2.5 squares from the token, radius 6.
    await openMapTools(gm);
    const tools = gm.getByRole("complementary", { name: "Map tools" });
    const card = tools.getByRole("region", { name: "Map sounds" });
    await card.getByRole("combobox", { name: "Track to place" }).selectOption({ label: "camp fire" });
    await card.getByRole("button", { name: "Add sound" }).click();
    await expect(card.getByText("1 of 12")).toBeVisible();
    if (shots) await card.screenshot({ path: `${shots}/spots-card.png` });
    await expect(player.getByTestId("spot-audio")).toHaveAttribute("src", FIRE_URL);
    await expect(gm.getByTestId("spot-audio")).toHaveAttribute("src", FIRE_URL);
    // Players never see a marker.
    await expect(player.getByTestId("map-sound")).toHaveCount(0);

    // Dragged ten squares away: it stays where it was dropped, and the player's page lets go of it.
    await tools.press("Escape");
    await expect(tools).toHaveCount(0);
    const marker = gm.getByTestId("map-sound");
    await expect(marker).toHaveAttribute("data-at", "15,10");
    const stage = (await gm.getByTestId("combat-stage").boundingBox())!;
    const box = (await marker.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await gm.mouse.move(x, y);
    await gm.mouse.down();
    await gm.mouse.move(x + stage.width / 6, y, { steps: 5 });
    await gm.mouse.move(x + stage.width / 3, y, { steps: 5 });
    await gm.mouse.up();
    await expect(player.getByTestId("spot-audio")).toHaveCount(0);
    const placed = (await client.query(api.audioSpots.list, { campaignId, mapId }))[0]!;
    expect(Math.abs(placed.x - 25)).toBeLessThan(0.2);
    expect(Math.abs(placed.y - 10)).toBeLessThan(0.2);
    await expect(marker).toHaveAttribute("data-at", `${placed.x},${placed.y}`);
    // The drop did not open the marker's box.
    await expect(gm.getByRole("dialog", { name: "Sound: camp fire" })).toHaveCount(0);

    // The token walks over to it: heard again. Then the GM switches it off.
    await playerClient.mutation(api.combatTokens.move, { campaignId, tokenId: token._id, x: 21, y: 9 });
    await expect(player.getByTestId("spot-audio")).toHaveAttribute("src", FIRE_URL);
    await marker.click();
    const dialog = gm.getByRole("dialog", { name: "Sound: camp fire" });
    await expect(dialog.getByRole("slider", { name: "Radius" })).toHaveValue("6");
    // Touch targets of 44 CSS px, at any width.
    for (const control of [marker, dialog.getByRole("slider", { name: "Radius" }), dialog.getByRole("button", { name: "Turn off" }), dialog.getByRole("button", { name: "Remove" })]) {
      expect(await control.evaluate((el: HTMLElement) => el.offsetHeight)).toBeGreaterThanOrEqual(44);
    }
    if (shots) await gm.screenshot({ path: `${shots}/spots-map.png` });
    await dialog.getByRole("button", { name: "Turn off" }).click();
    await expect(player.getByTestId("spot-audio")).toHaveCount(0);
    await expect(marker).toHaveAccessibleName("Sound: camp fire, off");

    // On again, and nearer by the keyboard; then removed for good.
    await dialog.getByRole("button", { name: "Turn on" }).click();
    await expect(player.getByTestId("spot-audio")).toHaveCount(1);
    await gm.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await marker.press("ArrowLeft");
    await expect.poll(async () => (await client.query(api.audioSpots.list, { campaignId, mapId }))[0]!.x).toBeCloseTo(placed.x - 1);
    await marker.click();
    await dialog.getByRole("button", { name: "Remove" }).click();
    await expect(marker).toHaveCount(0);
    await expect(player.getByTestId("spot-audio")).toHaveCount(0);
  } finally {
    await table.close();
  }
});
