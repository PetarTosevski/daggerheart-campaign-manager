import type { NowPlaying, Playing } from "../../../src/features/audio/mix";

export const T0 = 1_800_000_000_000;

export function playing(id: string, fields: Partial<Record<keyof Playing, unknown>> = {}): Playing {
  return {
    trackId: id,
    playlistId: `list-${id}`,
    name: `Track ${id}`,
    playlist: "Tavern",
    url: `https://files.example/${id}`,
    volume: 1,
    repeat: false,
    fadeMs: 1000,
    startedAt: T0,
    ...fields,
  } as Playing;
}

export function table(fields: Partial<NowPlaying> = {}): NowPlaying {
  return { track: null, layers: [], shot: null, ...fields };
}
