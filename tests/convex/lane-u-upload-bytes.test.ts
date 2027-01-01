import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet } from "../../convex/lib/characterSheet";
import { storedEntry } from "../../convex/lib/codex";
import { sniffImageType } from "../../convex/lib/files";
import { writableMap } from "../../convex/lib/maps";
import { key, setupWithCampaign, stubSheet } from "./helpers";

// Lane U (bead dcm-bxp.93, CF16): every upload path schedules a byte check after its size and recorded-type check.
// A file whose first bytes are not the recorded image type (an SVG or HTML body sent as image/png) is taken off its
// record and deleted; a real PNG, JPEG, WebP or GIF header stays.
// The check reads only a file's first bytes (plan answers-0101 AL2): an image's from storage, an audio file's by a Range
// request to its URL. convex-test serves no URLs, so `fetch` is stubbed with `backend`, which answers as Convex does.

const MAGIC: Record<string, number[]> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/jpeg": [0xff, 0xd8, 0xff, 0xe0],
  "image/gif": [...Buffer.from("GIF89a")],
  "image/webp": [...Buffer.from("RIFF"), 0x24, 0, 0, 0, ...Buffer.from("WEBP")],
};
const SVG = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`);
const HTML = new TextEncoder().encode("<!doctype html><script>alert(1)</script>");

/** What the stubbed `fetch` serves: each stored file's bytes by its storage URL. */
const served = new Map<string, Uint8Array>();
const requests: { range: string | null; signal: AbortSignal | null | undefined }[] = [];

/** The Convex backend's answer to a storage URL: 206 with the asked range; 404 when unknown. */
async function backend(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const range = new Headers(init?.headers).get("Range");
  requests.push({ range, signal: init?.signal });
  const bytes = served.get(String(input));
  if (bytes === undefined) return new Response(null, { status: 404 });
  const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(range ?? "") ?? [];
  if (from === undefined || to === undefined) throw new Error(`unexpected Range: ${range}`);
  return new Response(bytes.slice(Number(from), Number(to) + 1), { status: 206 });
}

/** `size` bytes that start with `head`. */
function bytesOf(head: ArrayLike<number>, size = 64): Uint8Array {
  const out = new Uint8Array(Math.max(size, head.length));
  out.set(Array.from(head));
  return out;
}

describe("sniffImageType", () => {
  it("reads png, jpeg, webp and gif magic numbers", () => {
    for (const [type, head] of Object.entries(MAGIC)) expect(sniffImageType(bytesOf(head, 12))).toBe(type);
    expect(sniffImageType(bytesOf(Buffer.from("GIF87a"), 12))).toBe("image/gif");
  });

  it("finds no image type in SVG, HTML, a RIFF that isn't WebP, a cut-off header or nothing", () => {
    expect(sniffImageType(SVG)).toBeNull();
    expect(sniffImageType(HTML)).toBeNull();
    expect(sniffImageType(bytesOf([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WAVE")], 12))).toBeNull();
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});


const LABELS = {
  name: "Standing stone",
  category: "object",
  w: 1,
  h: 1,
  sight: "block",
  light: "none",
  height: "tall",
  footprint: "circle",
  classicKind: "pillar",
  px: { w: 160, h: 160 },
} as const;

async function setup() {
  const s = await setupWithCampaign();
  const { t, gm, campaignId } = s;
  // convex-test records no content type, so set the one an upload would carry (as upload-claims.test.ts does).
  const store = (contentType: string, bytes: Uint8Array) =>
    t.run(async (c) => {
      const id = await c.storage.store(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: contentType }));
      await (c.db as unknown as { patch: (id: Id<"_storage">, value: { contentType: string }) => Promise<void> }).patch(id, { contentType });
      served.set((await c.storage.getUrl(id))!, bytes);
      return id;
    });
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  /** Whether the blob and its `files` row both still exist. */
  const kept = (storageId: Id<"_storage">) =>
    t.run(async (c) => {
      const blob = await c.storage.get(storageId);
      const row = await c.db
        .query("files")
        .withIndex("by_storage", (q) => q.eq("storageId", storageId))
        .first();
      return { blob: blob !== null, row: row !== null };
    });
  return { ...s, t, gm, campaignId, store, settle, kept };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** One upload path: attaches `storageId` and reports whether the attached record now refers to it. */
type UploadPath = {
  name: string;
  prepare: (s: Setup) => Promise<{
    attach: (storageId: Id<"_storage">) => Promise<unknown>;
    refers: (storageId: Id<"_storage">) => Promise<boolean>;
  }>;
};

const PATHS: UploadPath[] = [
  {
    name: "maps.attachMapImage",
    prepare: async ({ t, gm, campaignId }) => ({
      attach: (storageId) => gm.mutation(api.maps.attachMapImage, { campaignId, storageId, width: 100, height: 80 }),
      refers: (storageId) =>
        t.run(async (c) => {
          const campaign = (await c.db.get("campaigns", campaignId))!;
          return (await writableMap(c, campaign)).scalars.customMap?.storageId === storageId;
        }),
    }),
  },
  {
    name: "codex.attachImage",
    prepare: async ({ t, gm, campaignId }) => {
      const { entryId } = await gm.mutation(api.codex.create, { campaignId, kind: "location", idempotencyKey: key() });
      return {
        attach: (storageId) => gm.mutation(api.codex.attachImage, { entryId, storageId }),
        refers: (storageId) =>
          t.run(async (c) => {
            const { summary } = storedEntry((await c.db.get("codexEntries", entryId))!.data);
            return summary.images.some((g) => g.storageId === storageId) || summary.cover === storageId;
          }),
      };
    },
  },
  {
    name: "characters.attachPortrait",
    prepare: async ({ t, gm, campaignId }) => {
      const characterId = await t.run(async (c) => {
        const ownerId = (await c.db.get("campaigns", campaignId))!.ownerId;
        return c.db.insert("characters", { campaignId, ownerId, createdBy: ownerId, status: "active", sheet: stubSheet(), createdAt: 0, updatedAt: 0 });
      });
      return {
        attach: (storageId) => gm.mutation(api.characters.attachPortrait, { characterId, storageId }),
        refers: (storageId) =>
          t.run(async (c) => {
            const portrait = readSheet((await c.db.get("characters", characterId))!.sheet).portrait;
            return portrait?.kind === "upload" && portrait.storageId === storageId;
          }),
      };
    },
  },
  {
    name: "combatMaps.attachImage (new map)",
    prepare: async ({ t, gm, campaignId }) => {
      let mapId: Id<"combatMaps"> | null = null;
      return {
        attach: async (storageId) => {
          const result = await gm.mutation(api.combatMaps.attachImage, { campaignId, storageId, width: 1200, height: 800 });
          if (result.ok) mapId = result.mapId;
          return result;
        },
        refers: (storageId) =>
          t.run(async (c) => {
            const map = mapId === null ? null : await c.db.get("combatMaps", mapId);
            const file = map?.image ? await c.db.get("files", map.image.fileId) : null;
            return file?.storageId === storageId;
          }),
      };
    },
  },
  {
    name: "combatMaps.attachImage (replacing a map's layout)",
    prepare: async ({ t, gm, campaignId }) => {
      const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
      return {
        attach: (storageId) => gm.mutation(api.combatMaps.attachImage, { campaignId, mapId, storageId, width: 1200, height: 800 }),
        refers: (storageId) =>
          t.run(async (c) => {
            const map = await c.db.get("combatMaps", mapId);
            const file = map?.image ? await c.db.get("files", map.image.fileId) : null;
            return file?.storageId === storageId;
          }),
      };
    },
  },
  {
    name: "spritePacks.attachSprite",
    prepare: async ({ t, gm, campaignId }) => {
      const { packId } = await gm.mutation(api.spritePacks.createPack, { campaignId, name: "Moors", extends: "forest", idempotencyKey: key() });
      return {
        attach: (storageId) => gm.mutation(api.spritePacks.attachSprite, { campaignId, packId, storageId, ...LABELS }),
        refers: (storageId) =>
          t.run(async (c) => {
            const sprites = await c.db
              .query("spritePackSprites")
              .withIndex("by_pack_order", (q) => q.eq("packId", packId))
              .collect();
            for (const sprite of sprites) if ((await c.db.get("files", sprite.fileId))?.storageId === storageId) return true;
            return false;
          }),
      };
    },
  },
  {
    name: "photoImport.claim",
    prepare: async ({ t, gm, campaignId }) => ({
      attach: (storageId) => gm.mutation(api.photoImport.claim, { campaignId, storageId }),
      refers: (storageId) =>
        t.run(async (c) => {
          const row = await c.db
            .query("files")
            .withIndex("by_storage", (q) => q.eq("storageId", storageId))
            .first();
          return row?.kind === "photoImport" && row.refId === campaignId;
        }),
    }),
  },
];

describe("upload byte check on every upload path", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  for (const path of PATHS) {
    // Photo import takes no GIF (PHOTO_TYPES).
    const types = path.name === "photoImport.claim" ? ["image/png", "image/jpeg", "image/webp"] : Object.keys(MAGIC);

    it(`${path.name}: keeps a file whose bytes are the recorded image type`, async () => {
      const s = await setup();
      const { attach, refers } = await path.prepare(s);
      for (const type of types) {
        const storageId = await s.store(type, bytesOf(MAGIC[type]!));
        await attach(storageId);
        await s.settle();
        expect(await refers(storageId), type).toBe(true);
        expect(await s.kept(storageId), type).toEqual({ blob: true, row: true });
        // Photo import holds at most four; drop this one so the next type fits.
        if (path.name === "photoImport.claim") await s.gm.mutation(api.photoImport.discard, { campaignId: s.campaignId });
      }
    });

    // A real image recorded as another type is kept and retyped (dcm-vqs0, tests/convex/lane-u2-upload-notices.test.ts).
    it(`${path.name}: deletes an SVG or HTML body sent as image/png and clears its record`, async () => {
      const s = await setup();
      const { attach, refers } = await path.prepare(s);
      const bodies: [string, Uint8Array][] = [
        ["image/png", SVG],
        ["image/png", HTML],
      ];
      for (const [type, body] of bodies) {
        const storageId = await s.store(type, body);
        await attach(storageId);
        // Attached until the scheduled check runs: the metadata check alone passes it.
        expect(await refers(storageId)).toBe(true);
        await s.settle();
        expect(await refers(storageId)).toBe(false);
        expect(await s.kept(storageId)).toEqual({ blob: false, row: false });
      }
    });
  }

  it("a rejected replacement leaves no image, and the previous upload stays deleted", async () => {
    const s = await setup();
    const good = await s.store("image/png", bytesOf(MAGIC["image/png"]!));
    await s.gm.mutation(api.maps.attachMapImage, { campaignId: s.campaignId, storageId: good, width: 100, height: 80 });
    await s.settle();
    const bad = await s.store("image/png", SVG);
    await s.gm.mutation(api.maps.attachMapImage, { campaignId: s.campaignId, storageId: bad, width: 100, height: 80 });
    await s.settle();
    expect(await s.kept(good)).toEqual({ blob: false, row: false });
    expect(await s.kept(bad)).toEqual({ blob: false, row: false });
    const customMap = await s.t.run(async (c) => (await writableMap(c, (await c.db.get("campaigns", s.campaignId))!)).scalars.customMap);
    expect(customMap ?? null).toBeNull();
  });

  it("rejecting a bad sprite removes only that sprite from its pack", async () => {
    const s = await setup();
    const { packId } = await s.gm.mutation(api.spritePacks.createPack, { campaignId: s.campaignId, name: "Moors", extends: "forest", idempotencyKey: key() });
    const good = await s.store("image/webp", bytesOf(MAGIC["image/webp"]!));
    const bad = await s.store("image/webp", HTML);
    await s.gm.mutation(api.spritePacks.attachSprite, { campaignId: s.campaignId, packId, storageId: good, ...LABELS });
    await s.gm.mutation(api.spritePacks.attachSprite, { campaignId: s.campaignId, packId, storageId: bad, ...LABELS, name: "Bad" });
    await s.settle();
    const names = await s.t.run(async (c) =>
      (
        await c.db
          .query("spritePackSprites")
          .withIndex("by_pack_order", (q) => q.eq("packId", packId))
          .collect()
      ).map((r) => r.name),
    );
    expect(names).toEqual(["Standing stone"]);
  });

  it("a duplicated image map's copied file is checked too, and a good copy stays", async () => {
    const s = await setup();
    const storageId = await s.store("image/png", bytesOf(MAGIC["image/png"]!));
    const result = await s.gm.mutation(api.combatMaps.attachImage, { campaignId: s.campaignId, storageId, width: 1200, height: 800 });
    if (!result.ok) throw new Error(result.message);
    await s.settle();
    const { mapId: copy } = await s.gm.mutation(api.combatMaps.duplicate, { campaignId: s.campaignId, mapId: result.mapId, idempotencyKey: key() });
    await s.settle();
    const copied = await s.t.run(async (c) => {
      const map = await c.db.get("combatMaps", copy);
      return map?.image ? ((await c.db.get("files", map.image.fileId))?.storageId ?? null) : null;
    });
    expect(copied).not.toBeNull();
    expect(copied).not.toBe(storageId);
    expect(await s.kept(copied!)).toEqual({ blob: true, row: true });
  });

  it("a file removed before its check runs is left alone", async () => {
    const s = await setup();
    const { entryId } = await s.gm.mutation(api.codex.create, { campaignId: s.campaignId, kind: "location", idempotencyKey: key() });
    const bad = await s.store("image/png", SVG);
    await s.gm.mutation(api.codex.attachImage, { entryId, storageId: bad });
    await s.gm.mutation(api.codex.removeImage, { entryId, storageId: bad });
    await s.settle();
    expect(await s.kept(bad)).toEqual({ blob: false, row: false });
  });
});

describe("the byte check reads only a file's first bytes (answers-0101 AL2)", () => {
  const MB = 1024 * 1024;
  const CHUNK = 64 * 1024;
  const MP3 = bytesOf([...Buffer.from("ID3"), 4, 0, 0]);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(backend));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    served.clear();
    requests.length = 0;
  });

  async function audio() {
    const s = await setup();
    const { playlistId } = await s.gm.mutation(api.audio.createPlaylist, { campaignId: s.campaignId, name: "Road" });
    /** Adds an uploaded track; `size` is the size its record claims (no large file is made). */
    const addTrack = async (bytes: Uint8Array, size?: number) => {
      const storageId = await s.store("audio/mpeg", bytes);
      if (size !== undefined) await s.t.run((c) => (c.db as unknown as { patch: (id: Id<"_storage">, value: { size: number }) => Promise<void> }).patch(storageId, { size }));
      expect(await s.gm.mutation(api.audio.addFileTrack, { campaignId: s.campaignId, playlistId, storageId, name: "Track" })).toMatchObject({ ok: true });
      return storageId;
    };
    const tracks = async () => (await s.gm.query(api.audio.library, { campaignId: s.campaignId })).playlists[0]!.tracks.length;
    return { ...s, addTrack, tracks };
  }

  /** A body of `size` bytes in 64 KB chunks that starts with `head` and counts what is read of it. */
  function counted(head: Uint8Array, size: number) {
    const read = { bytes: 0, cancelled: false };
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (read.bytes >= size) return controller.close();
          controller.enqueue(read.bytes === 0 ? bytesOf(head, CHUNK) : new Uint8Array(CHUNK));
          read.bytes += CHUNK;
        },
        cancel() {
          read.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    return { read, body };
  }

  it("a 100 MB file with the wrong bytes is refused and deleted; 12 bytes are asked for and storage is not read", async () => {
    const s = await audio();
    const bad = await s.addTrack(HTML, 100 * MB);
    const good = await s.addTrack(MP3, 100 * MB);
    const whole = [vi.spyOn(Blob.prototype, "arrayBuffer"), vi.spyOn(Blob.prototype, "stream"), vi.spyOn(Blob.prototype, "slice")];
    await s.settle();
    for (const spy of whole) expect(spy).not.toHaveBeenCalled();
    expect(requests.map((r) => r.range)).toEqual(["bytes=0-11", "bytes=0-11"]);
    expect(await s.kept(bad)).toEqual({ blob: false, row: false });
    expect(await s.kept(good)).toEqual({ blob: true, row: true });
    expect(await s.tracks()).toBe(1);
  });

  it("an answer that ignores Range is cut off after its first chunk", async () => {
    const s = await audio();
    const bad = await s.addTrack(HTML, 100 * MB);
    const { read, body } = counted(HTML, 100 * MB);
    let signal: AbortSignal | null | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      signal = init?.signal;
      return new Response(body, { status: 200 });
    }));
    await s.settle();
    expect(read).toEqual({ bytes: CHUNK, cancelled: true });
    expect(signal?.aborted).toBe(true);
    expect(await s.kept(bad)).toEqual({ blob: false, row: false });
  });

  it("first bytes that arrive in small pieces are put together", async () => {
    const s = await audio();
    const wav = bytesOf([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WAVE")]);
    const storageId = await s.addTrack(wav);
    vi.stubGlobal("fetch", vi.fn(async () => {
      const pieces = [wav.slice(0, 5), wav.slice(5, 10), wav.slice(10, 12)];
      return new Response(new ReadableStream<Uint8Array>({
        pull(controller) {
          const piece = pieces.shift();
          if (piece === undefined) controller.close();
          else controller.enqueue(piece);
        },
      }), { status: 206 });
    }));
    await s.settle();
    expect(await s.kept(storageId)).toEqual({ blob: true, row: true });
  });

  for (const [name, answer] of [
    ["fails", () => Promise.reject(new TypeError("fetch failed"))],
    ["answers 500", () => Promise.resolve(new Response("no", { status: 500 }))],
  ] as const) {
    it(`when the URL ${name}, the first chunk of the stored file decides, not the whole file`, async () => {
      const s = await audio();
      const bad = await s.addTrack(HTML, 100 * MB);
      const { read, body } = counted(HTML, 100 * MB);
      vi.stubGlobal("fetch", vi.fn(answer));
      const stream = vi.spyOn(Blob.prototype, "stream").mockReturnValue(body as ReadableStream<Uint8Array<ArrayBuffer>>);
      await s.settle();
      expect(stream).toHaveBeenCalledTimes(1);
      expect(read).toEqual({ bytes: CHUNK, cancelled: true });
      stream.mockRestore();
      expect(await s.kept(bad)).toEqual({ blob: false, row: false });

      const good = await s.addTrack(MP3);
      await s.settle();
      expect(await s.kept(good)).toEqual({ blob: true, row: true });
    });
  }

  it("an image is read from storage, and only its first chunk", async () => {
    const s = await setup();
    const bad = await s.store("image/png", HTML);
    await s.gm.mutation(api.maps.attachMapImage, { campaignId: s.campaignId, storageId: bad, width: 100, height: 80 });
    const { read, body } = counted(HTML, 8 * MB);
    const stream = vi.spyOn(Blob.prototype, "stream").mockReturnValue(body as ReadableStream<Uint8Array<ArrayBuffer>>);
    await s.settle();
    expect(stream).toHaveBeenCalledTimes(1);
    expect(read).toEqual({ bytes: CHUNK, cancelled: true });
    expect(requests).toEqual([]);
    stream.mockRestore();
    expect(await s.kept(bad)).toEqual({ blob: false, row: false });
  });

  it("an empty file is refused and deleted", async () => {
    const s = await setup();
    const empty = await s.store("image/png", new Uint8Array());
    expect(await s.gm.mutation(api.maps.attachMapImage, { campaignId: s.campaignId, storageId: empty, width: 100, height: 80 })).toMatchObject({ ok: true });
    await s.settle();
    expect(await s.kept(empty)).toEqual({ blob: false, row: false });
  });

  it("a photo recorded as another type is still copied whole under the type its bytes show", async () => {
    const s = await setup();
    const png = bytesOf(MAGIC["image/png"]!, 5000);
    const storageId = await s.store("image/jpeg", png);
    await s.gm.mutation(api.photoImport.claim, { campaignId: s.campaignId, storageId });
    await s.settle();
    const copy = await s.t.run(async (c) => {
      const row = (await c.db.query("files").collect())[0]!;
      const blob = (await c.storage.get(row.storageId))!;
      return { contentType: row.contentType, type: blob.type, size: blob.size, moved: row.storageId !== storageId };
    });
    expect(copy).toEqual({ contentType: "image/png", type: "image/png", size: 5000, moved: true });
    expect((await s.kept(storageId)).blob).toBe(false);
  });
});
