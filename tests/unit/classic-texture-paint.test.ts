import { describe, expect, it } from "vitest";

import { toPaintSpec, type PaintableLayout } from "../../src/components/combat-map/map-view/paint-spec";
import {
  areaTextureArts,
  loadClassicTextures,
  paintTexturedMap,
  planAreaTextures,
  textureTileSize,
  withTextures,
  type ClassicTextures,
} from "../../src/lib/combat-map/classic-texture-paint";
import { paintBitmap, type BitmapCanvas } from "../../src/lib/combat-map/paint-worker";
import { PaintWorkerClient, type PaintPort } from "../../src/lib/combat-map/paint-worker-client";
import { paintMap, paintMapRect, prepareMap } from "../../src/lib/combat-map/painter";
import type { PaintSpec, PaintedTerrain } from "../../src/lib/combat-map/raster";
import type { UploadedSprite } from "../../src/lib/combat-map/sprites/painter";
import { BUILTIN_LOOKUP, builtinSpriteUrl } from "../../src/lib/sprite-packs/builtin/index";

// RB19 (bead dcm-6p93, answer E6 "Classic maps allow textured areas"): the Classic paint spec keeps an area's texture
// ref, and the Classic painter (main thread and paint worker) composites the area's texture over its terrain. jsdom
// has no canvas: a recording context keeps a real RGBA buffer for putImageData / getImageData and logs every call.

const CELL = 8;
const MOSS = { builtin: "forest/moss" } as const;
const MOSS_URL = builtinSpriteUrl(BUILTIN_LOOKUP.get("forest/moss")!.art!);

type Recorder = { ctx: CanvasRenderingContext2D; calls: string[]; buffer: Uint8ClampedArray };

function recorder(width: number, height: number): Recorder {
  const calls: string[] = [];
  const buffer = new Uint8ClampedArray(width * height * 4);
  const special: Record<string, (...a: unknown[]) => unknown> = {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray((w as number) * (h as number) * 4) }),
    putImageData: (img, x, y) => {
      const i = img as ImageData;
      for (let yy = 0; yy < i.height; yy++)
        for (let xx = 0; xx < i.width; xx++) {
          const gx = (x as number) + xx, gy = (y as number) + yy;
          if (gx < 0 || gy < 0 || gx >= width || gy >= height) continue;
          buffer.set(i.data.subarray((yy * i.width + xx) * 4, (yy * i.width + xx) * 4 + 4), (gy * width + gx) * 4);
        }
    },
    getImageData: (x, y, w, h) => {
      const ox = x as number, oy = y as number, rw = w as number, rh = h as number;
      const data = new Uint8ClampedArray(rw * rh * 4);
      for (let yy = 0; yy < rh; yy++) data.set(buffer.subarray(((oy + yy) * width + ox) * 4, ((oy + yy) * width + ox + rw) * 4), yy * rw * 4);
      return { width: rw, height: rh, data };
    },
    createRadialGradient: () => ({ addColorStop: (...a: unknown[]) => calls.push(`addColorStop ${JSON.stringify(a)}`) }),
    createLinearGradient: () => ({ addColorStop: (...a: unknown[]) => calls.push(`addColorStop ${JSON.stringify(a)}`) }),
  };
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get(target, prop) {
      if (typeof prop !== "string") return undefined;
      if (prop in target) return target[prop];
      return (...args: unknown[]) => {
        calls.push(`${prop} ${prop === "putImageData" ? "" : JSON.stringify(args)}`);
        return special[prop]?.(...args);
      };
    },
    set(target, prop, value) {
      target[prop as string] = value;
      calls.push(`set:${String(prop)} ${JSON.stringify(value)}`);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, buffer };
}

/** A 12 x 8 grass map with a dirt rectangle (squares 2..7 x 2..6) that draws moss, and a plain stone one. */
function layout(texture: PaintableLayout["areas"][number]["texture"] = MOSS): PaintableLayout {
  return {
    w: 12,
    h: 8,
    seed: 5,
    base: "grass",
    areas: [
      { terrain: "dirt", shape: "rect", x: 2, y: 2, w: 5, h: 4, ...(texture ? { texture } : {}) },
      { terrain: "stone", shape: "rect", x: 9, y: 1, w: 2, h: 2 },
    ],
    objects: [{ _id: "o1", kind: "crate", x: 4.5, y: 3.5, r: 0.5, rot: 0 }],
  };
}

/** A solid magenta tile at `cell` (what the sprite loader would hand out). */
const magenta = (cell: number) => {
  const size = textureTileSize(cell);
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < data.length; i += 4) data.set([255, 0, 255, 255], i);
  return data;
};

const W = 12 * CELL, H = 8 * CELL;
const px = (buffer: Uint8ClampedArray, x: number, y: number) => [...buffer.subarray((y * W + x) * 4, (y * W + x) * 4 + 3)];

function paintClassic(spec: PaintSpec, paint: PaintedTerrain = {}): Recorder {
  const r = recorder(W, H);
  paintMap(r.ctx, spec, { cell: CELL, paint });
  return r;
}

function paintTextured(spec: PaintSpec, textures: ClassicTextures | undefined, paint: PaintedTerrain = {}): Recorder {
  const r = recorder(W, H);
  paintTexturedMap(r.ctx, spec, { cell: CELL, paint, ...(textures ? { textures } : {}) });
  return r;
}

const textures = (cell = CELL): ClassicTextures => ({ arts: areaTextureArts(layout().areas, new Map())!, tiles: { [MOSS_URL]: magenta(cell) } });

describe("Classic paint spec (RB19)", () => {
  it("carries an area's texture ref", () => {
    const spec = toPaintSpec(layout());
    expect(spec.areas[0]).toEqual({ terrain: "dirt", shape: "rect", x: 2, y: 2, w: 5, h: 4, texture: MOSS });
    expect(spec.areas[1]!.texture).toBeUndefined();
  });

  it("resolves the areas' textures: none textured is null, a broken ref is null for that area", () => {
    expect(areaTextureArts(layout(null as never).areas, new Map())).toBeNull();
    expect(areaTextureArts(layout({ builtin: "forest/no-such" }).areas, new Map())).toBeNull();
    const arts = areaTextureArts(layout().areas, new Map())!;
    expect(arts[0]).toMatchObject({ url: MOSS_URL });
    expect(arts[1]).toBeNull();
  });

  it("resolves an uploaded texture with the map's sprite sources", () => {
    const uploaded = new Map<string, UploadedSprite>([
      ["up1", { _id: "up1", category: "texture", w: 1, h: 1, light: "none", height: "flat", footprint: "rect", px: { w: 64, h: 64 }, url: "https://x.test/t.webp" }],
    ]);
    expect(areaTextureArts(layout({ uploaded: "up1" }).areas, uploaded)![0]).toMatchObject({ url: "https://x.test/t.webp" });
    expect(areaTextureArts(layout({ uploaded: "up1" }).areas, new Map())).toBeNull();
  });

  it("asks the sprite loader for each texture at the tile size and keeps the loaded ones", () => {
    const asked: [string, number][] = [];
    const loaded = loadClassicTextures(areaTextureArts(layout().areas, new Map())!, { texture: (url, size) => (asked.push([url, size]), null) }, CELL);
    expect(asked).toEqual([[MOSS_URL, textureTileSize(CELL)]]);
    expect(loaded.tiles).toEqual({});
  });
});

describe("Classic painter draws an area's texture (RB19)", () => {
  it("paints a map without textures exactly as before", () => {
    const spec = toPaintSpec(layout(null as never));
    const before = paintClassic(spec);
    const after = paintTextured(spec, undefined);
    expect(after.calls).toEqual(before.calls);
    expect(after.buffer).toEqual(before.buffer);
    const m = prepareMap(spec);
    expect(withTextures({ cell: CELL }, m, null)).toEqual({ cell: CELL });
  });

  it("composites the texture over the area's squares and leaves the rest Classic", () => {
    const spec = toPaintSpec(layout());
    const classic = paintClassic(spec);
    const textured = paintTextured(spec, textures());
    // Inside the dirt rectangle (away from its edge and the crate): the magenta tile, brightness varied a little.
    const [r, g, b] = px(textured.buffer, 3 * CELL + 4, 4 * CELL + 4);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeLessThan(30);
    expect(b).toBeGreaterThan(200);
    // Far from it (grass, the stone rectangle): the Classic pixels.
    for (const [x, y] of [[0, 0], [11 * CELL + 3, 7 * CELL + 3], [9 * CELL + 6, 1 * CELL + 6]] as const) {
      expect(px(textured.buffer, x, y)).toEqual(px(classic.buffer, x, y));
    }
    // The texture is one read-back and write between the terrain strokes and the objects: every other call (the
    // crate, grid, vignette) is the Classic painter's, in the same order, after it.
    const read = textured.calls.findIndex((c) => c.startsWith("getImageData"));
    expect(read).toBeGreaterThan(0);
    expect(textured.calls[read + 1]).toMatch(/^putImageData/);
    expect([...textured.calls.slice(0, read), ...textured.calls.slice(read + 2)]).toEqual(classic.calls);
    expect(textured.calls.slice(read + 2).some((c) => c.startsWith("fillRect"))).toBe(true);
  });

  it("draws the Classic terrain while the texture is still loading", () => {
    const spec = toPaintSpec(layout());
    const classic = paintClassic(spec);
    const loading = paintTextured(spec, { ...textures(), tiles: {} });
    expect(loading.buffer).toEqual(classic.buffer);
  });

  it("keeps hand-painted terrain over the area Classic", () => {
    const spec = toPaintSpec(layout());
    const prepared = prepareMap(spec, { "4,3": "dirt" });
    const plan = planAreaTextures(prepared, textures().arts, { "4,3": "dirt" });
    const ff = plan.ff;
    expect(plan.cells[(3 * ff + 1) * plan.fw + 3 * ff + 1]).toBe(1);
    expect(plan.cells[(3 * ff + 1) * plan.fw + 4 * ff + 1]).toBe(0);
  });

  it("repaints a rectangle with the same pixels as the full paint", () => {
    const spec = toPaintSpec(layout());
    const full = paintTextured(spec, textures());
    const again = recorder(W, H);
    const { prepared, textured } = paintTexturedMap(again.ctx, spec, { cell: CELL, textures: textures() });
    // Scribble over a rectangle, then repaint it.
    const blank = again.ctx.createImageData(4 * CELL, 3 * CELL);
    again.ctx.putImageData(blank, 2 * CELL, 2 * CELL);
    paintMapRect(again.ctx, prepared, { x: 2, y: 2, w: 4, h: 3 }, withTextures({ cell: CELL }, prepared, textured));
    expect(again.buffer).toEqual(full.buffer);
  });
});

describe("paint worker paints Classic textures (RB19)", () => {
  it("gets the textures in its job and paints the main thread's pixels", () => {
    const spec = toPaintSpec(layout());
    const main = paintTextured(spec, textures());
    let canvas: Recorder | null = null;
    const job = structuredClone({ spec, paint: {}, cell: CELL, textures: textures() });
    paintBitmap(job, (w, h) => {
      canvas = recorder(w, h);
      return { getContext: () => canvas!.ctx, transferToImageBitmap: () => ({}) as ImageBitmap } as BitmapCanvas;
    });
    expect(canvas!.buffer).toEqual(main.buffer);
    expect(canvas!.calls).toEqual(main.calls);
  });

  it("the client posts the textures with the request (and nothing extra without them)", () => {
    const posted: unknown[] = [];
    const port: PaintPort = { postMessage: (m) => void posted.push(m), terminate: () => {}, onmessage: null, onerror: null };
    const client = new PaintWorkerClient(() => port);
    const spec = toPaintSpec(layout());
    const cb = { onBitmap: () => {}, onFail: () => {} };
    client.request({ spec, paint: {}, cell: CELL, textures: textures() }, cb);
    expect(posted[0]).toMatchObject({ id: 1, cell: CELL, textures: { tiles: { [MOSS_URL]: expect.any(Uint8ClampedArray) } } });
    client.cancel();
    port.onmessage!({ data: { id: 1, error: "x" } } as MessageEvent);
    client.request({ spec, paint: {}, cell: CELL }, cb);
    expect(posted[1]).not.toHaveProperty("textures");
  });
});
