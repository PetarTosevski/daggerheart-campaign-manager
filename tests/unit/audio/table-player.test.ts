// The table's player on one device (plan .omc/plans/audio-player-v2.yaml, tracer AV2): which audio elements exist for
// what `audio.nowPlaying` says, the fade out of a stopped or replaced track, and the events the GM's device acts on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SPOT_FADE_MS, TablePlayer, type HeardSpot, type NowPlaying, type Playing, type PlayerEvents } from "@/components/audio/table-player";

type Fake = HTMLAudioElement & { fakePaused?: boolean };

const track = (name: string, over: Partial<Playing> = {}): Playing =>
  ({
    trackId: `t-${name}`,
    playlistId: `p-${name}`,
    name,
    playlist: "List",
    url: `https://example.com/${name}.mp3`,
    volume: 0.5,
    repeat: false,
    fadeMs: 1000,
    startedAt: Date.now(),
    ...over,
  }) as unknown as Playing;

const table = (music: Playing | null, layers: Playing[] = []): NowPlaying => ({ track: music, layers, shot: null });
const LISTEN = { volume: 0.8, muted: false };

describe("TablePlayer (AV2)", () => {
  let host: HTMLDivElement;
  let events: { [K in keyof PlayerEvents]: ReturnType<typeof vi.fn> };
  let player: TablePlayer;
  const music = () => [...host.querySelectorAll<HTMLAudioElement>('[data-testid="table-audio"]')];
  const layerEls = () => [...host.querySelectorAll<HTMLAudioElement>('[data-testid="layer-audio"]')];

  beforeEach(() => {
    vi.useFakeTimers();
    // jsdom has no media playback: an element is "loaded" at once and plays when asked.
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: Fake) {
      this.fakePaused = false;
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: Fake) {
      this.fakePaused = true;
    });
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (this: Fake) {
      return this.fakePaused ?? true;
    });
    vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(1);
    vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(120);
    host = document.createElement("div");
    document.body.append(host);
    events = { blocked: vi.fn(), started: vi.fn(), ended: vi.fn(), duration: vi.fn(), failed: vi.fn() };
    player = new TablePlayer(host, events as unknown as PlayerEvents);
  });

  afterEach(() => {
    player.dispose();
    host.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("fades the music in to this device's volume times the GM's", () => {
    const road = track("road");
    player.sync(table(road), LISTEN);
    const [el] = music();
    expect(el!.getAttribute("src")).toBe("https://example.com/road.mp3");
    expect(el!.volume).toBe(0);
    vi.advanceTimersByTime(500);
    expect(el!.volume).toBeGreaterThan(0.1);
    expect(el!.volume).toBeLessThan(0.3);
    vi.advanceTimersByTime(600);
    expect(el!.volume).toBeCloseTo(0.4);
    // A change of this device's volume applies at once, without a new fade.
    player.sync(table(road), { volume: 0.2, muted: false });
    expect(el!.volume).toBeCloseTo(0.1);
    player.sync(table(road), { volume: 0.2, muted: true });
    expect(el!.volume).toBe(0);
  });

  it("crossfades to a new track: the old one fades out beside it, then is removed", () => {
    const road = track("road");
    player.sync(table(road), LISTEN);
    vi.advanceTimersByTime(1100);
    const [old] = music();
    player.sync(table(track("fight")), LISTEN);
    expect(music()).toHaveLength(2);
    expect(old!.dataset.fading).toBe("out");
    vi.advanceTimersByTime(500);
    expect(old!.volume).toBeGreaterThan(0.1);
    expect(old!.volume).toBeLessThan(0.3);
    vi.advanceTimersByTime(600);
    expect(music()).toHaveLength(1);
    expect(music()[0]!.dataset.track).toBe("t-fight");
    expect(music()[0]!.volume).toBeCloseTo(0.4);
  });

  it("fades a stopped track out, and cuts it at once with no fade set", () => {
    player.sync(table(track("road")), LISTEN);
    vi.advanceTimersByTime(1100);
    player.sync(table(null), LISTEN);
    expect(music()).toHaveLength(1);
    vi.advanceTimersByTime(1100);
    expect(music()).toHaveLength(0);

    player.sync(table(track("cut", { fadeMs: 0 })), LISTEN);
    expect(music()[0]!.volume).toBeCloseTo(0.4);
    player.sync(table(null), LISTEN);
    expect(music()).toHaveLength(0);
  });

  it("pauses at once and keeps the element", () => {
    const road = track("road");
    player.sync(table(road), LISTEN);
    vi.advanceTimersByTime(1100);
    player.sync(table({ ...road, pausedAt: 5000 }), LISTEN);
    expect(music()).toHaveLength(1);
    expect(music()[0]!.paused).toBe(true);
  });

  it("keeps one element per layer beside the music and drops a stopped layer", () => {
    const rain = track("rain", { repeat: true });
    const crowd = track("crowd");
    player.sync(table(track("road"), [rain, crowd]), LISTEN);
    expect(music()).toHaveLength(1);
    expect(layerEls().map((el) => el.dataset.track)).toEqual(["t-rain", "t-crowd"]);
    expect(layerEls()[0]!.loop).toBe(true);
    vi.advanceTimersByTime(1100);
    player.sync(table(null, [crowd]), LISTEN);
    vi.advanceTimersByTime(1100);
    expect(music()).toHaveLength(0);
    expect(layerEls().map((el) => el.dataset.track)).toEqual(["t-crowd"]);
  });

  it("tells of a track's length and its end, and not of the end of a repeating one", () => {
    const road = track("road");
    player.sync(table(road), LISTEN);
    const [el] = music();
    el!.dispatchEvent(new Event("loadedmetadata"));
    expect(events.duration).toHaveBeenCalledWith(road, 120_000);
    el!.dispatchEvent(new Event("ended"));
    expect(events.ended).toHaveBeenCalledWith(road);
    player.sync(table({ ...road, repeat: true }), LISTEN);
    el!.dispatchEvent(new Event("ended"));
    expect(events.ended).toHaveBeenCalledTimes(1);
  });

  it("keeps one looping element per placed sound, glides to a new gain and drops one out of earshot (AV4)", () => {
    const spot = (name: string, gain: number) => ({ spotId: `s-${name}`, trackId: `t-${name}`, name, url: `https://example.com/${name}.mp3`, gain }) as unknown as HeardSpot;
    const spotEls = () => [...host.querySelectorAll<HTMLAudioElement>('[data-testid="spot-audio"]')];
    player.sync(table(track("road")), LISTEN, [spot("fire", 0.5), spot("river", 1)]);
    expect(music()).toHaveLength(1);
    expect(spotEls().map((el) => el.dataset.track)).toEqual(["t-fire", "t-river"]);
    const fire = spotEls()[0]!;
    expect(fire.loop).toBe(true);
    expect(fire.volume).toBe(0);
    vi.advanceTimersByTime(SPOT_FADE_MS + 100);
    expect(fire.volume).toBeCloseTo(0.4);

    // A step nearer: the same element, from its volume to the new one, not again from silence, and not moved in time.
    fire.currentTime = 33;
    player.sync(table(track("road")), LISTEN, [spot("fire", 1), spot("river", 1)]);
    expect(spotEls()[0]).toBe(fire);
    expect(fire.volume).toBeCloseTo(0.4);
    vi.advanceTimersByTime(SPOT_FADE_MS / 2);
    expect(fire.volume).toBeGreaterThan(0.5);
    expect(fire.volume).toBeLessThan(0.7);
    vi.advanceTimersByTime(SPOT_FADE_MS);
    expect(fire.volume).toBeCloseTo(0.8);
    expect(fire.currentTime).toBe(33);

    // Out of earshot: it fades out and goes; the other one and the music play on.
    player.sync(table(track("road")), LISTEN, [spot("river", 1)]);
    expect(fire.dataset.fading).toBe("out");
    vi.advanceTimersByTime(SPOT_FADE_MS + 100);
    expect(spotEls().map((el) => el.dataset.track)).toEqual(["t-river"]);
    expect(music()).toHaveLength(1);

    // Its length and end are nobody's business: nothing is reported for the GM's device to act on.
    spotEls()[0]!.dispatchEvent(new Event("loadedmetadata"));
    spotEls()[0]!.dispatchEvent(new Event("ended"));
    expect(events.duration).not.toHaveBeenCalled();
    expect(events.ended).not.toHaveBeenCalled();
  });
});
