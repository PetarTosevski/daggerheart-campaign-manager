import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, fireEvent, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";

// First: it mocks Reanimated before the error screen's Button loads.
import "../../theme/mock-reanimated";

import { LISTENING_KEY, parseListening, stepVolume } from "../../../src/features/audio/listening";
import { TableSound } from "../../../src/features/audio/table-sound";
import { api, type Id } from "../../../src/convex";
import { fn, renderAsPlayer } from "../../harness";
import { livePlayers, players } from "./fake-players";
import { playing, table } from "./fixtures";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(() => Promise.resolve('{"volume":0.5,"muted":false}')),
  setItemAsync: jest.fn(() => Promise.resolve()),
}));

const campaignId = "campaign-1" as Id<"campaigns">;
const nowPlaying = fn(api.audio.nowPlaying);

beforeEach(() => {
  players.length = 0;
});

test("silence shows no control and makes no player", async () => {
  const screen = await renderAsPlayer(<TableSound campaignId={campaignId} />, { queries: { [nowPlaying]: table() } });
  expect(screen.queryByTestId("table-sound")).toBeNull();
  expect(players).toEqual([]);
  expect(screen.client.subscribed).toEqual([nowPlaying]);
});

test("a player sees what plays, and their own volume and mute are kept on the phone", async () => {
  const now = table({ track: playing("a", { startedAt: Date.now() }), layers: [playing("rain")] });
  const screen = await renderAsPlayer(<TableSound campaignId={campaignId} />, { queries: { [nowPlaying]: now } });
  expect(screen.getByText("Track a · Track rain")).toBeTruthy();
  expect(await screen.findByText("50%")).toBeTruthy();
  expect(players).toHaveLength(2);

  await fireEvent.press(screen.getByRole("button", { name: "Music volume up" }));
  expect(screen.getByText("60%")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Mute music" }));
  expect(screen.getByRole("button", { name: "Unmute music" })).toBeTruthy();
  expect(jest.mocked(SecureStore.setItemAsync).mock.calls).toEqual([
    [LISTENING_KEY, '{"volume":0.6,"muted":false}'],
    [LISTENING_KEY, '{"volume":0.6,"muted":true}'],
  ]);
  expect(screen.client.called).toEqual([]);

  await screen.unmount();
  expect(livePlayers()).toEqual([]);
});

test("the app going to the background stops the sound, and coming back starts it", async () => {
  await renderAsPlayer(<TableSound campaignId={campaignId} />, { queries: { [nowPlaying]: table({ track: playing("a") }) } });
  // jest-expo's AppState is a mock that keeps the earlier tests' calls: the last one is this render's.
  const change = jest.mocked(AppState.addEventListener).mock.calls.filter(([event]) => event === "change").at(-1)![1] as (state: string) => void;
  change("inactive");
  expect(livePlayers()).toHaveLength(1);
  change("background");
  expect(livePlayers()).toHaveLength(0);
  change("active");
  expect(livePlayers()).toHaveLength(1);
});

test("a track this phone cannot play is named as such", async () => {
  const screen = await renderAsPlayer(<TableSound campaignId={campaignId} />, { queries: { [nowPlaying]: table({ track: playing("a") }) } });
  await act(async () => players[0].tell({ error: "Cannot decode" }));
  expect(screen.getByText("Track a (cannot play here)")).toBeTruthy();
});

test("a failed query costs one line, not the screen, and can be tried again", async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  let broken = true;
  const screen = await renderAsPlayer(<TableSound campaignId={campaignId} />, {
    queries: {
      [nowPlaying]: () => {
        if (broken) throw new Error("Server Error");
        return table({ track: playing("a") });
      },
    },
  });
  expect(screen.getByRole("alert")).toHaveTextContent("The table's music did not load.");
  broken = false;
  await fireEvent.press(screen.getByRole("button", { name: "Try the music again" }));
  await waitFor(() => expect(screen.getByText("Track a")).toBeTruthy());
});

test("stored settings: anything unreadable is the default, and a volume stays in range", () => {
  const standard = { volume: 0.6, muted: false };
  expect([parseListening(null), parseListening("{"), parseListening("7")]).toEqual([standard, standard, standard]);
  expect(parseListening('{"volume":4,"muted":true}')).toEqual({ volume: 1, muted: true });
  expect([stepVolume(0.6, 1), stepVolume(0.65, -1), stepVolume(1, 1), stepVolume(0, -1)]).toEqual([0.7, 0.6, 1, 0]);
});
