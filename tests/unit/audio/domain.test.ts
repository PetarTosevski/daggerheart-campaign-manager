import { describe, expect, it } from "vitest";

import { audioSize, cleanName, cleanTrackUrl, isAllowedAudio, MAX_AUDIO_CAMPAIGN_BYTES, MAX_AUDIO_FILE_BYTES, nameFromSource, nextTrackId, sniffAudioType, trackPosition } from "@/lib/domain/audio";

const bytes = (...values: (number | string)[]) => new Uint8Array(values.flatMap((v) => (typeof v === "string" ? [...v].map((c) => c.charCodeAt(0)) : [v])));

describe("audio rules (AU1)", () => {
  it("shows the upload limits as 100 MB and 2 GB", () => {
    expect(audioSize(MAX_AUDIO_FILE_BYTES)).toBe("100 MB");
    expect(audioSize(MAX_AUDIO_CAMPAIGN_BYTES)).toBe("2 GB");
    expect(audioSize(0)).toBe("0 MB");
    expect(audioSize(1023 * 1024 * 1024)).toBe("1023 MB");
    expect(audioSize(1.5 * 1024 * 1024 * 1024)).toBe("1.5 GB");
  });

  it("allows audio types up to the size cap", () => {
    expect(isAllowedAudio({ contentType: "audio/mpeg", size: 1000 }, MAX_AUDIO_FILE_BYTES)).toBe(true);
    expect(isAllowedAudio({ contentType: "audio/mpeg", size: MAX_AUDIO_FILE_BYTES }, MAX_AUDIO_FILE_BYTES)).toBe(true);
    expect(isAllowedAudio({ contentType: "audio/mpeg", size: MAX_AUDIO_FILE_BYTES + 1 }, MAX_AUDIO_FILE_BYTES)).toBe(false);
    expect(isAllowedAudio({ contentType: "audio/mpeg", size: 0 }, MAX_AUDIO_FILE_BYTES)).toBe(false);
    expect(isAllowedAudio({ contentType: "video/mp4", size: 1000 }, MAX_AUDIO_FILE_BYTES)).toBe(false);
    expect(isAllowedAudio({ size: 1000 }, MAX_AUDIO_FILE_BYTES)).toBe(false);
  });

  it("reads the container from the first bytes", () => {
    expect(sniffAudioType(bytes("ID3", 3, 0, 0, 0, 0, 0, 0, 0, 0))).toBe("audio/mpeg");
    expect(sniffAudioType(bytes(0xff, 0xfb, 0x90, 0, 0, 0, 0, 0, 0, 0, 0, 0))).toBe("audio/mpeg");
    expect(sniffAudioType(bytes("OggS", 0, 2, 0, 0, 0, 0, 0, 0))).toBe("audio/ogg");
    expect(sniffAudioType(bytes("RIFF", 1, 2, 3, 4, "WAVE"))).toBe("audio/wav");
    expect(sniffAudioType(bytes("fLaC", 0, 0, 0, 34, 0, 0, 0, 0))).toBe("audio/flac");
    expect(sniffAudioType(bytes(0, 0, 0, 32, "ftypM4A "))).toBe("audio/mp4");
    expect(sniffAudioType(bytes(0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0))).toBe("audio/webm");
    expect(sniffAudioType(bytes("<!doctype ht"))).toBeNull();
    expect(sniffAudioType(bytes("RIFF", 1, 2, 3, 4, "WEBP"))).toBeNull();
    expect(sniffAudioType(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0))).toBeNull();
  });

  it("keeps only https links", () => {
    expect(cleanTrackUrl(" https://example.com/a%20b.mp3 ")).toBe("https://example.com/a%20b.mp3");
    for (const bad of ["", "http://example.com/a.mp3", "javascript:alert(1)", "https://localhost/a.mp3", "https://user:pw@example.com/a.mp3", "not a url", `https://example.com/${"a".repeat(600)}`]) {
      expect(cleanTrackUrl(bad)).toBeNull();
    }
  });

  it("cleans names and takes one from a file name or link", () => {
    expect(cleanName("  Tavern \n night  ", 60, "x")).toBe("Tavern night");
    expect(cleanName("   ", 60, "Playlist")).toBe("Playlist");
    expect(nameFromSource("https://example.com/music/deep_forest-loop.ogg?x=1")).toBe("deep forest loop");
    expect(nameFromSource("Boss%20Fight.mp3")).toBe("Boss Fight");
    expect(nameFromSource("https://example.com/")).toBe("example");
  });

  it("picks the next track by mode", () => {
    const ids = ["a", "b", "c"];
    expect(nextTrackId("sequential", ids, "a", () => 0)).toBe("b");
    expect(nextTrackId("sequential", ids, "c", () => 0)).toBe("a");
    expect(nextTrackId("sequential", ids, "gone", () => 0)).toBe("a");
    expect(nextTrackId("sequential", ids, null, () => 0)).toBe("a");
    expect(nextTrackId("shuffle", ids, "b", () => 0)).toBe("a");
    expect(nextTrackId("shuffle", ids, "b", () => 1)).toBe("c");
    expect(nextTrackId("shuffle", ["a"], "a", () => 0)).toBe("a");
    expect(nextTrackId("soundboard", ids, "a", () => 0)).toBeNull();
    expect(nextTrackId("sequential", [], null, () => 0)).toBeNull();
  });

  it("works out where a track is", () => {
    expect(trackPosition({ startedAt: 10_000 }, 25_000, false)).toBe(15);
    expect(trackPosition({ startedAt: 10_000 }, 5_000, false)).toBe(0);
    expect(trackPosition({ startedAt: 10_000, pausedAt: 4_000 }, 99_000, false)).toBe(4);
    expect(trackPosition({ startedAt: 0 }, 25_000, true, 10)).toBe(5);
    expect(trackPosition({ startedAt: 0 }, 25_000, false, 10)).toBe(25);
  });
});

describe("track lengths (AV1)", () => {
  it("keeps a usable length and refuses the rest", async () => {
    const { cleanDuration, msUntilEnd, MAX_TRACK_MS } = await import("@/lib/domain/audio");
    expect(cleanDuration(61_234.6)).toBe(61_235);
    expect(cleanDuration(Number.POSITIVE_INFINITY)).toBeNull();
    expect(cleanDuration(Number.NaN)).toBeNull();
    expect(cleanDuration(5)).toBeNull();
    expect(cleanDuration(MAX_TRACK_MS + 1)).toBeNull();
    expect(msUntilEnd(1_000, 60_000, 31_000)).toBe(30_000);
    expect(msUntilEnd(1_000, 60_000, 90_000)).toBe(0);
  });
});
