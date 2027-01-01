import { expect as baseExpect, test, type Page } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { gmAndPlayer } from "./live";

// The music and sound player (plan .omc/plans/audio-player.yaml, tracer AU2): the GM makes a playlist in the sound
// dock, adds a linked track and plays it; the player's open page shows the same track and loads the same file, and
// follows a pause and a stop without a reload. Then the GM ends the scene, which starts the world map's playlist (AL2).

// Live updates on a heavily loaded machine can take longer than the default 5 s; nothing here waits on a timer.
const expect = baseExpect.configure({ timeout: 15_000 });

const TRACK_URL = "https://sounds.example.test/tavern_night.wav";

/** Two seconds of silence as a WAV file (8 kHz, mono, 8 bit), served for the track's link so no network is needed. */
function wav(): Buffer {
  const samples = 16_000;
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

const serveTrack = (page: Page) =>
  page.route("https://sounds.example.test/**", (route) => route.fulfill({ status: 200, contentType: "audio/wav", body: wav(), headers: { "Access-Control-Allow-Origin": "*" } }));

test("the GM plays a track and the player's page follows it", async ({ browser }) => {
  const table = await gmAndPlayer(browser);
  const { gm, player, client, campaignId } = table;
  try {
    await serveTrack(gm);
    await serveTrack(player);

    // A player with nothing to hear has no sound pill; the GM always has one.
    await expect(gm.getByTestId("sound-pill")).toBeVisible();
    await expect(player.getByTestId("sound-pill")).toHaveCount(0);

    // Retried: a click that lands before hydration does nothing.
    await expect(async () => {
      if ((await gm.getByTestId("sound-pill").getAttribute("aria-expanded")) !== "true") await gm.getByTestId("sound-pill").click();
      await expect(gm.getByRole("region", { name: "Sound" })).toBeVisible({ timeout: 1_000 });
    }).toPass();
    const dock = gm.getByRole("region", { name: "Sound" });
    await expect(dock.getByText("Nothing is playing.")).toBeVisible();
    // The upload limits (user decision 2027-01-01): 100 MB a file, 2 GB a campaign.
    await expect(dock.getByText("0 MB of 2 GB of uploads used. MP3, OGG, WAV, FLAC, M4A or WebM, at most 100 MB each.")).toBeVisible();
    await dock.getByRole("textbox", { name: "Playlist name" }).fill("Tavern");
    await dock.getByRole("button", { name: "Add", exact: true }).click();
    const playlist = dock.getByRole("region", { name: "Tavern" });
    await expect(playlist.getByText("No tracks yet.")).toBeVisible();
    await playlist.getByRole("textbox", { name: /Link to an audio file/ }).fill(TRACK_URL);
    await playlist.getByRole("button", { name: "Add link" }).click();
    await expect(playlist.getByTestId("sound-track")).toContainText("tavern night");

    await playlist.getByRole("button", { name: "Play tavern night" }).click();
    await expect(dock.getByTestId("sound-now")).toContainText("tavern night");
    await expect(gm.getByTestId("table-audio")).toHaveAttribute("src", TRACK_URL);
    // The GM clicked on the page, so their browser may start the sound.
    await expect.poll(() => gm.getByTestId("table-audio").evaluate((el: HTMLAudioElement) => !el.paused || el.ended)).toBe(true);

    // The player's open page: the pill appears with the track's name and the same file is loaded.
    await expect(player.getByTestId("table-audio")).toHaveAttribute("src", TRACK_URL);
    const pill = player.getByTestId("sound-pill");
    await expect(pill).toBeVisible();
    await pill.click();
    const theirs = player.getByRole("region", { name: "Sound" });
    await expect(theirs.getByTestId("sound-now")).toContainText("tavern night");
    await expect(theirs.getByRole("slider", { name: "My volume" })).toBeVisible();
    // Players get no controls over the table's music and no playlists.
    await expect(theirs.getByRole("button", { name: /Stop/ })).toHaveCount(0);
    await expect(theirs.getByText("Playlists")).toHaveCount(0);

    // The GM's device reported the track's length when it loaded it (AV2), so the server can move on by itself.
    await expect.poll(async () => (await client.query(api.audio.nowPlaying, { campaignId })).track?.durationMs ?? 0).toBeGreaterThan(1_000);
    // The track is two seconds long and the table moves on when it ends: with one track it starts again.
    const first = (await client.query(api.audio.nowPlaying, { campaignId })).track!.startedAt;
    await expect.poll(async () => (await client.query(api.audio.nowPlaying, { campaignId })).track?.startedAt ?? 0, { timeout: 20_000 }).toBeGreaterThan(first);

    await dock.getByRole("button", { name: /Pause/ }).click();
    await expect(theirs.getByTestId("sound-now")).toContainText("Paused");
    await expect.poll(() => player.getByTestId("table-audio").evaluate((el: HTMLAudioElement) => el.paused)).toBe(true);

    await dock.getByRole("button", { name: /Stop/ }).click();
    // Silence: a player has nothing to set, so their pill and panel go.
    await expect(player.getByTestId("sound-pill")).toHaveCount(0);
    await expect(dock.getByText("Nothing is playing.")).toBeVisible();
    // The stopped track fades out (one second) and its element is removed.
    await expect(player.getByTestId("table-audio")).toHaveCount(0);

    // Plan answers-0101 AL2: the playlist attached to the world map starts for the table when the GM ends the scene.
    const { playlists } = await client.query(api.audio.library, { campaignId });
    await client.mutation(api.audio.setLink, { campaignId, target: "world", playlistId: playlists[0]!._id });
    await gm.getByRole("region", { name: "Scene", exact: true }).getByRole("button", { name: "End scene" }).click();
    await gm.getByRole("dialog", { name: "End the scene?" }).getByRole("button", { name: "End scene" }).click();
    await expect(dock.getByTestId("sound-now")).toContainText("tavern night");
    await expect(player.getByTestId("table-audio")).toHaveAttribute("src", TRACK_URL);
  } finally {
    await table.close();
  }
});
