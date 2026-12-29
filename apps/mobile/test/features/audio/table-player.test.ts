import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { requireOptionalNativeModule } from "expo";
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";

import { createTablePlayer, type TablePlayer } from "../../../src/features/audio/table-player";
import { livePlayers, players } from "./fake-players";
import { playing, T0, table } from "./fixtures";

jest.mock("expo", () => ({ requireOptionalNativeModule: jest.fn(() => ({})) }));

const LOUD = { volume: 1, muted: false };
let failed: string[] = [];
let sound: TablePlayer;

beforeEach(() => {
  jest.useFakeTimers({ now: T0 });
  players.length = 0;
  failed = [];
  sound = createTablePlayer((ids) => (failed = [...ids]));
  sound.setOwn(LOUD);
});

afterEach(() => {
  sound.dispose();
  jest.useRealTimers();
});

const shot = (nonce: number, at = Date.now()) => ({ url: "https://files.example/door", volume: 0.5, at, nonce });

test("a track starts where the table is, fades in, and plays beside a layer", () => {
  sound.setNow(table({ track: playing("a", { startedAt: T0 - 30_000 }), layers: [playing("rain", { repeat: true })] }));
  const [music, rain] = players;
  expect([music.playing, music.volume]).toEqual([false, 0]);
  music.load(100);
  rain.load(60);
  expect([music.seeks, music.playing, music.loop]).toEqual([[30], true, false]);
  expect([rain.seeks, rain.playing, rain.loop]).toEqual([[], true, true]);
  jest.advanceTimersByTime(500);
  expect(music.volume).toBeCloseTo(0.5);
  jest.advanceTimersByTime(600);
  expect(music.volume).toBe(1);
  expect(jest.getTimerCount()).toBe(0);
});

test("it is heard with the silent switch on, mixes with other apps and does not play in the background", () => {
  sound.setNow(table({ track: playing("a") }));
  expect(jest.mocked(setAudioModeAsync).mock.calls).toEqual([
    [{ playsInSilentMode: true, interruptionMode: "mixWithOthers", shouldPlayInBackground: false, allowsRecording: false }],
  ]);
});

test("a replaced track fades out and is paused and released; the next fades in meanwhile", () => {
  sound.setNow(table({ track: playing("a") }));
  players[0].load(100);
  jest.advanceTimersByTime(2000);
  sound.setNow(table({ track: playing("b", { startedAt: Date.now() }) }));
  players[1].load(100);
  jest.advanceTimersByTime(500);
  expect(players.map((p) => [p.playing, Math.round(p.volume * 10) / 10])).toEqual([[true, 0.5], [true, 0.5]]);
  jest.advanceTimersByTime(600);
  expect([players[0].playing, players[0].released]).toEqual([false, true]);
  expect(players[1].volume).toBe(1);
});

test("a pause is immediate; a resume goes on with the same player", () => {
  sound.setNow(table({ track: playing("a") }));
  players[0].load(100);
  jest.advanceTimersByTime(5000);
  players[0].currentTime = 5;
  sound.setNow(table({ track: playing("a", { pausedAt: 5000 }) }));
  expect(players[0].playing).toBe(false);
  jest.advanceTimersByTime(60_000);
  sound.setNow(table({ track: playing("a", { startedAt: Date.now() - 5000 }) }));
  expect([players.length, players[0].playing, players[0].seeks]).toEqual([1, true, []]);
});

test("another channel's change does not touch a playing track", () => {
  sound.setNow(table({ track: playing("a") }));
  players[0].load(100);
  sound.setNow(table({ track: playing("a"), layers: [playing("rain")] }));
  expect(players[0].seeks).toEqual([]);
});

test("a playing track that fell out of step is moved, at most once in 10 seconds", () => {
  sound.setNow(table({ track: playing("a") }));
  const player = players[0];
  player.load(600);
  jest.advanceTimersByTime(30_000);
  player.tell({ currentTime: 29 });
  expect(player.seeks).toEqual([]);
  player.tell({ currentTime: 10 });
  player.tell({ currentTime: 10 });
  expect(player.seeks).toEqual([30]);
  jest.advanceTimersByTime(10_000);
  player.tell({ currentTime: 10 });
  expect(player.seeks).toEqual([30, 40]);
});

test("mute silences every player and unmute starts one that the system stopped", () => {
  sound.setNow(table({ track: playing("a") }));
  players[0].load(100);
  jest.advanceTimersByTime(2000);
  sound.setOwn({ volume: 0.4, muted: true });
  expect(players[0].volume).toBe(0);
  players[0].pause();
  sound.setOwn({ volume: 0.4, muted: false });
  expect([players[0].volume, players[0].playing]).toEqual([0.4, true]);
});

test("nothing sounds before this device's own volume is known", () => {
  sound.setOwn(null);
  sound.setNow(table({ track: playing("a") }));
  players[0].load(100);
  jest.advanceTimersByTime(2000);
  expect(players[0].volume).toBe(0);
});

test("a one-shot plays once and is released when it ends; an old one is not played", () => {
  sound.setNow(table({ shot: shot(1) }));
  sound.setNow(table({ shot: shot(1) }));
  expect(players).toHaveLength(1);
  players[0].load(2);
  expect([players[0].playing, players[0].volume]).toEqual([true, 0.5]);
  players[0].tell({ didJustFinish: true });
  expect(players[0].released).toBe(true);
  sound.setNow(table({ shot: shot(2, Date.now() - 20_000) }));
  expect(players).toHaveLength(1);
});

test("in the background everything is released; in front again it starts where the table is by then", () => {
  sound.setNow(table({ track: playing("a"), shot: shot(1) }));
  players[0].load(600);
  sound.sleep();
  expect(livePlayers()).toEqual([]);
  jest.advanceTimersByTime(60_000);
  sound.setNow(table({ track: playing("a"), shot: shot(2) }));
  expect(livePlayers()).toEqual([]);
  sound.wake();
  expect(livePlayers()).toHaveLength(1);
  livePlayers()[0].load(600);
  expect(livePlayers()[0].seeks).toEqual([60]);
});

test("a track this phone cannot play is reported and released, and tried again at the next change", () => {
  sound.setNow(table({ track: playing("a") }));
  players[0].tell({ error: "Cannot decode" });
  expect([failed, players[0].released]).toEqual([["a"], true]);
  sound.setNow(table({ track: playing("a"), layers: [playing("rain")] }));
  players.find((p) => p.url.endsWith("/a") && !p.released)!.load(100);
  expect(failed).toEqual([]);
});

test("a build without the native module reports the track and does not throw", () => {
  jest.mocked(createAudioPlayer).mockClear();
  jest.mocked(requireOptionalNativeModule).mockReturnValueOnce(null);
  sound.setNow(table({ track: playing("a") }));
  expect(failed).toEqual(["a"]);
  expect(createAudioPlayer).not.toHaveBeenCalled();
});

test("a player that had loaded before anyone listened still starts", () => {
  jest.mocked(createAudioPlayer).mockImplementationOnce(((source: { uri: string }) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const player = (require("./fake-players") as typeof import("./fake-players")).mockCreateAudioPlayer(source);
    player.isLoaded = true;
    return player;
  }) as unknown as typeof createAudioPlayer);
  sound.setNow(table({ track: playing("a") }));
  expect(players[0].playing).toBe(true);
});
