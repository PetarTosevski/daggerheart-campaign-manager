import type { AudioStatus } from "expo-audio";

type Listener = (status: AudioStatus) => void;

/** A stand-in for expo-audio's `AudioPlayer`: it keeps the calls, and `tell` sends a status as the device would. */
export class FakePlayer {
  volume = 1;
  loop = false;
  playing = false;
  isLoaded = false;
  currentTime = 0;
  duration = 0;
  released = false;
  readonly seeks: number[] = [];
  private listener: Listener | null = null;

  constructor(readonly url: string) {}

  addListener(_event: "playbackStatusUpdate", listener: Listener) {
    this.listener = listener;
    return { remove: () => (this.listener = null) };
  }

  play() {
    this.playing = true;
  }

  pause() {
    this.playing = false;
  }

  seekTo(seconds: number) {
    this.seeks.push(seconds);
    this.currentTime = seconds;
    return Promise.resolve();
  }

  remove() {}

  release() {
    this.released = true;
  }

  tell(status: Partial<AudioStatus>) {
    this.listener?.({ isLoaded: this.isLoaded, playing: this.playing, currentTime: this.currentTime, isBuffering: false, didJustFinish: false, error: null, ...status } as AudioStatus);
  }

  /** The file has loaded and is `duration` seconds long. */
  load(duration: number) {
    this.isLoaded = true;
    this.duration = duration;
    this.tell({});
  }
}

/** Every player made, oldest first. */
export const players: FakePlayer[] = [];

export const livePlayers = () => players.filter((player) => !player.released);

export function mockCreateAudioPlayer(source: { uri: string }): FakePlayer {
  const player = new FakePlayer(source.uri);
  players.push(player);
  return player;
}
