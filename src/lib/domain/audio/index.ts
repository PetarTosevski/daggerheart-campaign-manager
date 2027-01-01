// The music and sound player's rules (plan .omc/plans/audio-player.yaml, tracer AU1; docs/tasks/TASK-AU1-AUDIO-SERVER.md).
// Pure: bundled into Convex and the browser. Tooling, not a game rule: no book page applies.

/** How a playlist plays: in order, in random order, or never as a whole (one-shot sounds the GM fires one at a time). */
export const PLAYLIST_MODES = ["sequential", "shuffle", "soundboard"] as const;
export type PlaylistMode = (typeof PLAYLIST_MODES)[number];

export const MAX_PLAYLISTS = 20;
/** Tracks in one campaign, over all its playlists. */
export const MAX_TRACKS = 500;
export const MAX_PLAYLIST_NAME = 60;
export const MAX_TRACK_NAME = 80;
export const MAX_TRACK_URL = 500;
/** One uploaded audio file: 100 MB (user decision 2027-01-01; docs/tasks/TASK-AL1-AUDIO-LIMITS-WORLD.md). */
export const MAX_AUDIO_FILE_BYTES = 100 * 1024 * 1024;
/** All of a campaign's uploaded audio together: 2 GB (same decision). */
export const MAX_AUDIO_CAMPAIGN_BYTES = 2 * 1024 * 1024 * 1024;
/** Longest fade in or out. */
export const MAX_FADE_MS = 10_000;
export const DEFAULT_FADE_MS = 1000;
/** Layered playlists (ambience) playing at once, beside the music (plan audio-player-v2 AV1). */
export const MAX_LAYERS = 4;
/** Sounds placed on one combat map (plan audio-player-v2 AV4). */
export const MAX_SPOTS_PER_MAP = 12;
/** How far a placed sound reaches, in squares. */
export const MIN_SPOT_RADIUS = 1;
export const MAX_SPOT_RADIUS = 60;
export const DEFAULT_SPOT_RADIUS = 6;
/** A stored track length: at least a tenth of a second, at most 12 hours. */
export const MIN_TRACK_MS = 100;
export const MAX_TRACK_MS = 12 * 60 * 60 * 1000;

/** A reported track length as stored (whole ms), or null when it is not a usable length (NaN, a live stream's Infinity). */
export function cleanDuration(ms: number): number | null {
  return Number.isFinite(ms) && ms >= MIN_TRACK_MS && ms <= MAX_TRACK_MS ? Math.round(ms) : null;
}

/** How long (ms, never negative) until a track of `durationMs` that started at `startedAt` ends. */
export const msUntilEnd = (startedAt: number, durationMs: number, now: number) => Math.max(0, startedAt + durationMs - now);

/** A size as the player's texts show it: whole MB, from 1 GB on in GB with at most two decimals ("100 MB", "1.5 GB", "2 GB"). */
export function audioSize(bytes: number): string {
  const mb = Math.round(bytes / (1024 * 1024));
  return mb < 1024 ? `${mb} MB` : `${Math.round((mb / 1024) * 100) / 100} GB`;
}

/** Audio types an upload may have, as the browser records them. */
export const AUDIO_TYPES = ["audio/mpeg", "audio/ogg", "audio/wav", "audio/x-wav", "audio/flac", "audio/x-flac", "audio/mp4", "audio/x-m4a", "audio/webm"] as const;

/** Whether an uploaded file's recorded type is an allowed audio type and it is at most `maxBytes`. */
export function isAllowedAudio(meta: { contentType?: string | undefined; size: number }, maxBytes: number): boolean {
  return meta.contentType !== undefined && (AUDIO_TYPES as readonly string[]).includes(meta.contentType) && meta.size > 0 && meta.size <= maxBytes;
}

/** How many leading bytes `sniffAudioType` reads. */
export const AUDIO_SNIFF_BYTES = 12;

const at = (head: Uint8Array, text: string, offset = 0) => [...text].every((c, i) => head[offset + i] === c.charCodeAt(0));

/**
 * The audio container a file's first bytes show, else null (an HTML page, an image, text sent as audio/mpeg). MP3 is an
 * ID3 tag or an MPEG frame sync; M4A is an ISO media file ("ftyp"); WebM is EBML (also Matroska video: a WebM is
 * accepted on its container, as the browser decides what it can play).
 */
export function sniffAudioType(head: Uint8Array): string | null {
  if (at(head, "ID3") || (head[0] === 0xff && head[1] !== undefined && (head[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  if (at(head, "OggS")) return "audio/ogg";
  if (at(head, "RIFF") && at(head, "WAVE", 8)) return "audio/wav";
  if (at(head, "fLaC")) return "audio/flac";
  if (at(head, "ftyp", 4)) return "audio/mp4";
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "audio/webm";
  return null;
}

/** A linked track's address as stored: an https URL of at most MAX_TRACK_URL characters, else null. */
export function cleanTrackUrl(raw: string): string | null {
  const text = raw.trim();
  if (text.length === 0 || text.length > MAX_TRACK_URL) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  return url.protocol === "https:" && url.hostname.includes(".") && url.username === "" && url.password === "" ? url.toString() : null;
}

/** A name as stored: trimmed, inner white space collapsed, cut to `max`; empty gives `fallback`. */
export function cleanName(raw: string, max: number, fallback: string): string {
  const text = raw.replace(/\s+/g, " ").trim().slice(0, max).trim();
  return text === "" ? fallback : text;
}

/** A track's name from its file name or URL: the last path part without its extension. */
export function nameFromSource(source: string): string {
  const last = decodeURIComponentSafe(source.split(/[?#]/)[0]!.split("/").filter(Boolean).pop() ?? "");
  return cleanName(last.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_-]+/g, " "), MAX_TRACK_NAME, "Track");
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export const clampVolume = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, Math.round(v * 100) / 100)) : 1);
export const clampFade = (ms: number) => (Number.isFinite(ms) ? Math.min(MAX_FADE_MS, Math.max(0, Math.round(ms))) : DEFAULT_FADE_MS);

/**
 * The track after `currentId` in a playlist (`ids` in playing order). Sequential wraps to the first. Shuffle picks
 * another track with `pick(n)` (an integer in [0, n)); with one track it is that track again. Null for an empty
 * playlist, a soundboard (it never advances), or a current track that is not in the list (the first plays then).
 */
export function nextTrackId<T>(mode: PlaylistMode, ids: readonly T[], currentId: T | null, pick: (n: number) => number): T | null {
  if (mode === "soundboard" || ids.length === 0) return null;
  const index = currentId === null ? -1 : ids.indexOf(currentId);
  if (mode === "sequential") return ids[(index + 1) % ids.length]!;
  if (ids.length === 1) return ids[0]!;
  const others = ids.filter((_, i) => i !== index);
  return others[Math.min(others.length - 1, Math.max(0, Math.floor(pick(others.length))))]!;
}

/**
 * Where a track that started at `startedAt` (ms, the server's clock) is now, in seconds: the paused offset while
 * paused, never negative. A repeating track wraps at `duration` (seconds, when known).
 */
export function trackPosition(play: { startedAt: number; pausedAt?: number | undefined }, now: number, repeat: boolean, duration?: number): number {
  const seconds = Math.max(0, (play.pausedAt ?? now - play.startedAt) / 1000);
  return repeat && duration !== undefined && Number.isFinite(duration) && duration > 0 ? seconds % duration : seconds;
}

// ---------------------------------------------------------------- sounds placed on a combat map (AV4)

export type Point = { x: number; y: number };

/** A placed sound's reach as stored: MIN_SPOT_RADIUS to MAX_SPOT_RADIUS squares, to a tenth. */
export const clampSpotRadius = (radius: number) =>
  Number.isFinite(radius) ? Math.min(MAX_SPOT_RADIUS, Math.max(MIN_SPOT_RADIUS, Math.round(radius * 10) / 10)) : DEFAULT_SPOT_RADIUS;

/** A placed sound's centre kept on a map of `w` x `h` squares, to a hundredth of a square; not a number: the middle. */
export function clampSpotCentre(point: Point, map: { w: number; h: number }): Point {
  const keep = (v: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v * 100) / 100)) : max / 2);
  return { x: keep(point.x, map.w), y: keep(point.y, map.h) };
}

/** The centre of a token whose top-left square is (x, y). */
export const tokenCentre = (token: { x: number; y: number; size: number }): Point => ({ x: token.x + token.size / 2, y: token.y + token.size / 2 });

/** The distance in squares from `point` to the nearest of `listeners`; Infinity when there is none. */
export const nearestDistance = (point: Point, listeners: readonly Point[]) =>
  listeners.reduce((min, l) => Math.min(min, Math.hypot(l.x - point.x, l.y - point.y)), Infinity);

/** How loud a placed sound is at a distance: 1 at its centre, falling in a straight line to 0 at its radius and beyond. */
export const spotGain = (distanceSquares: number, radius: number) =>
  radius > 0 && distanceSquares < radius ? 1 - Math.max(0, distanceSquares) / radius : 0;
