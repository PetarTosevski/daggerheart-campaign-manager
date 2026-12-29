import { expect as baseExpect, test, type Page } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { gmAndPlayer } from "./live";

// The music and sound player, second pass (plan .omc/plans/audio-player-v2.yaml, tracer AV2): the GM marks a playlist
// as a layer and plays it beside the music; the player's open page gets an audio element for each, and follows the
// layer's stop and "Stop everything" without a reload.

// Live updates on a heavily loaded machine can take longer than the default 5 s; nothing here waits on a timer.
const expect = baseExpect.configure({ timeout: 15_000 });

const MUSIC_URL = "https://sounds.example.test/battle_drums.wav";
const RAIN_URL = "https://sounds.example.test/heavy_rain.wav";

/** Thirty seconds of silence as a WAV file (8 kHz, mono, 8 bit), served for the links so no network is needed. */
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

test("a layer plays beside the music on the player's page and stops on its own", async ({ browser }) => {
  const table = await gmAndPlayer(browser);
  const { gm, player, client, campaignId } = table;
  try {
    await serveTracks(gm);
    await serveTracks(player);

    // The music is seeded; the layer is made in the dock.
    const { playlistId } = await client.mutation(api.audio.createPlaylist, { campaignId, name: "Battle" });
    const { trackId } = await client.mutation(api.audio.addUrlTrack, { campaignId, playlistId, url: MUSIC_URL });

    // Retried: a click that lands before hydration does nothing.
    await expect(async () => {
      if ((await gm.getByTestId("sound-pill").getAttribute("aria-expanded")) !== "true") await gm.getByTestId("sound-pill").click();
      await expect(gm.getByRole("region", { name: "Sound" })).toBeVisible({ timeout: 1_000 });
    }).toPass();
    const dock = gm.getByRole("region", { name: "Sound" });
    await dock.getByRole("textbox", { name: "Playlist name" }).fill("Rain");
    await dock.getByRole("button", { name: "Add", exact: true }).click();
    const rain = dock.getByRole("region", { name: "Rain" });
    await rain.getByRole("checkbox", { name: "Plays alongside the music" }).check();
    await expect(rain.getByRole("checkbox", { name: "Plays alongside the music" })).toBeChecked();
    await rain.getByRole("textbox", { name: /Link to an audio file/ }).fill(RAIN_URL);
    await rain.getByRole("button", { name: "Add link" }).click();
    await rain.getByRole("button", { name: "Play heavy rain" }).click();

    // A layer alone: the player's pill names it, and their page loads it as a layer, not as the music.
    await expect(player.getByTestId("layer-audio")).toHaveAttribute("src", RAIN_URL);
    await expect(player.getByTestId("table-audio")).toHaveCount(0);
    await expect(player.getByTestId("sound-pill")).toContainText("heavy rain");

    // The music starts beside it; the layer plays on.
    await client.mutation(api.audio.play, { campaignId, trackId });
    await expect(player.getByTestId("table-audio")).toHaveAttribute("src", MUSIC_URL);
    await expect(player.getByTestId("layer-audio")).toHaveAttribute("src", RAIN_URL);
    await expect(gm.getByTestId("table-audio")).toHaveAttribute("src", MUSIC_URL);
    await expect.poll(() => gm.getByTestId("layer-audio").evaluate((el: HTMLAudioElement) => !el.paused)).toBe(true);
    await player.getByTestId("sound-pill").click();
    const theirs = player.getByRole("region", { name: "Sound" });
    await expect(theirs.getByTestId("sound-now")).toContainText("battle drums");
    await expect(theirs.getByTestId("sound-layers")).toContainText("heavy rain");
    await expect(theirs.getByRole("button", { name: /Stop/ })).toHaveCount(0);

    // The GM stops the layer: the music plays on for everyone.
    await dock.getByRole("button", { name: "Stop Rain" }).click();
    await expect(player.getByTestId("layer-audio")).toHaveCount(0);
    await expect(player.getByTestId("table-audio")).toHaveAttribute("src", MUSIC_URL);
    await expect(theirs.getByTestId("sound-layers")).toHaveCount(0);

    // Both again, then everything stops at once.
    await rain.getByRole("button", { name: "Play heavy rain" }).click();
    await expect(player.getByTestId("layer-audio")).toHaveAttribute("src", RAIN_URL);
    await dock.getByRole("button", { name: /Stop everything/ }).click();
    await expect(player.getByTestId("layer-audio")).toHaveCount(0);
    await expect(player.getByTestId("table-audio")).toHaveCount(0);
    await expect(dock.getByText("Nothing is playing.")).toBeVisible();
  } finally {
    await table.close();
  }
});

test("on the Combat Map the dock opens from the app bar and has no floating pill", async ({ browser }) => {
  const table = await gmAndPlayer(browser);
  const { gm, campaignId } = table;
  const shots = process.env.SOUND_SHOT_DIR;
  try {
    await gm.goto(`/campaigns/${campaignId}/combat-map`);
    const button = gm.getByTestId("sound-bar-button");
    await expect(button).toBeVisible();
    await expect(gm.getByTestId("sound-pill")).toHaveCount(0);
    if (shots) await gm.screenshot({ path: `${shots}/map-closed.png` });

    // Retried: a click that lands before hydration does nothing.
    await expect(async () => {
      if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
      await expect(gm.getByRole("region", { name: "Sound" })).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await expect(gm.getByRole("region", { name: "Sound" }).getByRole("heading", { name: "Playlists" })).toBeVisible();
    if (shots) await gm.screenshot({ path: `${shots}/map-open.png` });
    await button.click();
    await expect(gm.getByRole("region", { name: "Sound" })).toHaveCount(0);

    // A phone has no app bar: the dock keeps its own round pill there.
    await gm.setViewportSize({ width: 390, height: 800 });
    await expect(gm.getByTestId("sound-pill")).toBeVisible();
    if (shots) await gm.screenshot({ path: `${shots}/map-phone.png` });
  } finally {
    await table.close();
  }
});
