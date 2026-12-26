// Sprite painter terrain compositing (SW6: split from terrain.ts): the texture plan's shape, the shared noise and the
// pixel work that draws loaded textures over the Classic terrain. It never reads the built-in packs (their manifest
// and catalog are about 300 KB), so the Classic painter's area textures and the paint worker can use it without them;
// which texture goes where is terrain.ts.

import { TEXTURE_SQUARES } from "../../sprite-packs/catalog/types";
import type { SpriteRef } from "../../sprite-packs/traits";
import { pixelScale, type PreparedMap } from "../painter";
import { WALLISH, type PaintArea } from "../raster";
import type { SpriteArt } from "./loader";
import type { TextureArt } from "./resolve";

/** A layout area on a Sprites map: a Classic area that may carry a texture ref (D1). */
export interface SpritePaintArea extends PaintArea {
  readonly texture?: SpriteRef;
}

/** What a fine cell draws: explicit textures (one) or the mixed textures of its terrain class; none = Classic. */
export type TextureSource = { readonly key: string; readonly arts: readonly TextureArt[] };

export interface TexturePlan {
  /** Sub-cells per square (the Classic painter's supersampling). */
  readonly ff: number;
  readonly fw: number;
  readonly fh: number;
  /** Per fine cell: index into `sources`; 0 = no texture (Classic pixels). */
  readonly cells: Uint16Array;
  /** sources[0] is the empty source. */
  readonly sources: readonly TextureSource[];
  /**
   * Per fine cell: 1 within EDGE_REACH fine cells of a cell that draws another source (a texture edge inside one
   * terrain class too, dcm-bxp.85). These pixels are composited like terrain edges (noisy displacement + feather).
   */
  readonly tedge: Uint8Array;
  /** URLs of the glowing textures among the sources (F6); absent or empty = nothing glows (pixels as before). */
  readonly glow?: ReadonlySet<string>;
}

/** Feather half-width in squares (the blend band is about twice this: 0.35 square, D6). */
export const FEATHER = 0.175;
/** Width of the cross-fade at tile edges of rotatable textures, as a share of a tile. */
const TILE_BLEND = 0.18;
/** Variant mix: noise frequency (squares per feature) and the softness of the transition. */
const MIX_SQUARES = 4.5;
const MIX_SOFT = 0.09;
/** Brightness variation that hides the repeat of a single texture: +-MACRO_AMP over MACRO_SQUARES. */
const MACRO_SQUARES = 3;
const MACRO_AMP = 0.09;
/** Darkening of textured pixels within WALL_RIM_PX of a wall (the Classic painter's rim). */
const WALL_RIM = [0.58, 0.82] as const;
/** How far (pixels at 48 px squares) the two rim bands reach from a wall; x pixelScale(cell) like the Classic rim. */
const WALL_RIM_PX = [7, 14] as const;
/**
 * Fine cells around a source change that are blended (the Classic painter's edge band, 3 sub-cells = 0.75 square):
 * wider than the farthest a feathered pixel samples (displacement 0.38 + jitter 0.09 + tap 0.175 square).
 */
const EDGE_REACH = 3;
/**
 * Spacing in pixels (at 48 px squares) of the grid the low-frequency noise is evaluated on (interpolated in between);
 * x pixelScale(cell), so a bigger cell samples the same noise at the same points in squares.
 */
const NOISE_STEP = 8;

/**
 * The cell-dependent pixel sizes of the texture compositing (plan sharp-4k HD6): the wall rim probes and the noise
 * grid step, each its 48 px value x pixelScale(cell), so a cell of 96 paints the picture of 48 at twice the size.
 */
export function terrainPx(cell: number): { readonly rim: readonly [number, number]; readonly noiseStep: number } {
  const S = pixelScale(cell);
  return { rim: [WALL_RIM_PX[0] * S, WALL_RIM_PX[1] * S], noiseStep: NOISE_STEP * S };
}

// ------------------------------------------------------------------------------------------- noise (the Classic one)
// The Classic painter's hash / value noise / fbm, copied so the noisy terrain edges here match its edges exactly.

const hash = (x: number, y: number, s: number): number => {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

const vnoise = (x: number, y: number, s: number): number => {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};

const fbm = (x: number, y: number, s: number): number =>
  vnoise(x, y, s) * 0.55 + vnoise(x * 2.1, y * 2.1, s + 7) * 0.3 + vnoise(x * 4.3, y * 4.3, s + 13) * 0.15;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** How much a glowing texture's pixels are lifted (multiplied by 1 + GLOW_GAIN, plus GLOW_ADD), weighted by coverage. */
const GLOW_GAIN = 0.16;
const GLOW_ADD = 10;

/** Index of the texture a mix draws at a point (squares): the variant mask's winner, as `compositeTextures` picks it. */
export function mixWinner(count: number, x: number, y: number, seed: number): number {
  let best = -1, at = 0;
  for (let k = 0; k < count; k++) {
    const n = vnoise(x / MIX_SQUARES, y / MIX_SQUARES, seed + 101 + k * 13);
    if (n > best) { best = n; at = k; }
  }
  return at;
}

/** 1 for every fine cell within EDGE_REACH (Chebyshev) of a cell with another source; all 0 when one source covers the map. */
export function sourceEdges(cells: Uint16Array, fw: number, fh: number): Uint8Array {
  const out = new Uint8Array(fw * fh);
  for (let y = 0; y < fh; y++)
    for (let x = 0; x < fw; x++) {
      const s = cells[y * fw + x]!;
      // A change between this cell and its right / lower neighbour marks EDGE_REACH cells around both of them (a
      // generous band: a marked pixel of a uniform region composites exactly as an unmarked one).
      const right = x + 1 < fw && cells[y * fw + x + 1]! !== s;
      const down = y + 1 < fh && cells[(y + 1) * fw + x]! !== s;
      if (!right && !down) continue;
      const y0 = Math.max(0, y - EDGE_REACH), y1 = Math.min(fh - 1, y + 1 + EDGE_REACH);
      const x0 = Math.max(0, x - EDGE_REACH), x1 = Math.min(fw - 1, x + 1 + EDGE_REACH);
      for (let yy = y0; yy <= y1; yy++) out.fill(1, yy * fw + x0, yy * fw + x1 + 1);
    }
  return out;
}

/** Every texture URL a plan may draw (the canvas repaints the map when one of them arrives). */
export function planUrls(plan: TexturePlan): Set<string> {
  const urls = new Set<string>();
  for (const s of plan.sources) for (const a of s.arts) urls.add(a.url);
  return urls;
}

// ------------------------------------------------------------------------------------------------------ compositing

type Tile = { readonly data: Uint8ClampedArray; readonly rot: boolean; readonly salt: number; readonly glow?: boolean };

/** Seeded orientation of tile (tx, ty), remembered for the last tile asked (pixels come row by row). */
function orientation(seed: number) {
  let lx = NaN, ly = NaN, lo = 0;
  return (tx: number, ty: number): number => {
    if (tx !== lx || ty !== ly) {
      lx = tx; ly = ty;
      lo = Math.floor(hash(tx, ty, seed) * 8) & 7;
    }
    return lo;
  };
}

type OrientedTile = Tile & { readonly own: (tx: number, ty: number) => number; readonly nbx: (tx: number, ty: number) => number; readonly nby: (tx: number, ty: number) => number };

/** (lx, ly) inside a tile of size T, turned by orientation o (bit 2 = flip, bits 0-1 = quarter turns). */
function orient(o: number, lx: number, ly: number, T: number): number {
  let x = o & 4 ? T - 1 - lx : lx;
  let y = ly;
  switch (o & 3) {
    case 1: { const t = x; x = T - 1 - y; y = t; break; }
    case 2: x = T - 1 - x; y = T - 1 - y; break;
    case 3: { const t = x; x = y; y = T - 1 - t; break; }
  }
  return (y * T + x) * 4;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** The loaded tiles of every source of a plan at `cell` pixels per square; a source with none loaded draws Classic. */
export type LoadedTiles = readonly (readonly OrientedTile[])[];

export function loadTiles(plan: TexturePlan, art: SpriteArt, cell: number, seed: number): LoadedTiles {
  const T = Math.max(1, Math.round(TEXTURE_SQUARES * cell));
  return plan.sources.map((src) =>
    src.arts.flatMap((a) => {
      const d = art.texture(a.url, T);
      if (!d) return [];
      const s = (seed ^ a.salt) | 0;
      const tile = { data: d, rot: a.rotatable, salt: a.salt, own: orientation(s), nbx: orientation(s), nby: orientation(s) };
      return [plan.glow?.has(a.url) ? { ...tile, glow: true } : tile];
    }),
  );
}

/**
 * Squares (x, y in the given square range) whose pixels are not all covered by a loaded texture: an untextured
 * terrain, a texture still loading, or a terrain edge (blended with what is underneath). Only these need the Classic
 * terrain painted underneath. Returns a row-major array over x0..x1 x y0..y1 (exclusive).
 */
export function classicSquares(plan: TexturePlan, prepared: PreparedMap, tiles: LoadedTiles, sx0: number, sy0: number, sx1: number, sy1: number): Uint8Array {
  const { ff, fw, cells } = plan;
  const { edge } = prepared;
  const cols = sx1 - sx0;
  const out = new Uint8Array(cols * Math.max(0, sy1 - sy0));
  for (let sy = sy0; sy < sy1; sy++)
    for (let sx = sx0; sx < sx1; sx++) {
      let need = 0;
      for (let fy = sy * ff; fy < (sy + 1) * ff && !need; fy++)
        for (let fx = sx * ff; fx < (sx + 1) * ff; fx++) {
          const i = fy * fw + fx;
          if (edge[i] || tiles[cells[i]!]!.length === 0) { need = 1; break; }
        }
      out[(sy - sy0) * cols + (sx - sx0)] = need;
    }
  return out;
}

/**
 * Composites the textures over the pixels of one rectangle (`data`: RGBA of x0..x0+rw, y0..y0+rh, read back from the
 * canvas after the Classic terrain was painted where `classicSquares` asked for it). Returns false when nothing was
 * drawn (no loaded texture).
 */
export function compositeTextures(
  data: Uint8ClampedArray,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  prepared: PreparedMap,
  plan: TexturePlan,
  tiles: LoadedTiles,
  cell: number,
): boolean {
  const C = cell;
  const T = Math.max(1, Math.round(TEXTURE_SQUARES * C));
  if (!tiles.some((t) => t.length > 0)) return false;

  const { fine, edge, crisp, seed } = prepared;
  const { ff, fw, fh, cells, tedge } = plan;
  const FC = C / ff;
  const sizes = terrainPx(C);
  const amp = C * 0.38, fq = 1 / (C * 1.1);
  const feather = FEATHER * C;
  const B = Math.max(1, T * TILE_BLEND);
  const mixF = 1 / (MIX_SQUARES * C), macroF = 1 / (MACRO_SQUARES * C);
  const sourceAt = (gx: number, gy: number) => cells[clamp(Math.floor(gy / FC), 0, fh - 1) * fw + clamp(Math.floor(gx / FC), 0, fw - 1)]!;
  const terrainAt = (gx: number, gy: number) => fine[clamp(Math.floor(gy / FC), 0, fh - 1)]![clamp(Math.floor(gx / FC), 0, fw - 1)]!;
  const rgb = [0, 0, 0];
  /** F6: the share of the current pixel drawn from glowing textures. */
  let glowShare = 0;

  /** Adds w x the colour of `tile` at pixel (px, py) to rgb. */
  const texel = (tile: OrientedTile, px: number, py: number, w: number) => {
    if (tile.glow) glowShare += w;
    const tx = Math.floor(px / T), ty = Math.floor(py / T);
    const lx = px - tx * T, ly = py - ty * T;
    const d = tile.data;
    if (!tile.rot) {
      const i = (ly * T + lx) * 4;
      rgb[0] += d[i]! * w; rgb[1] += d[i + 1]! * w; rgb[2] += d[i + 2]! * w;
      return;
    }
    const own = tile.own(tx, ty);
    let wx = 0, nx = tx, wy = 0, ny = ty;
    if (lx < B) { wx = 0.5 * (1 - smooth(lx / B)); nx = tx - 1; }
    else if (lx > T - 1 - B) { wx = 0.5 * (1 - smooth((T - 1 - lx) / B)); nx = tx + 1; }
    if (ly < B) { wy = 0.5 * (1 - smooth(ly / B)); ny = ty - 1; }
    else if (ly > T - 1 - B) { wy = 0.5 * (1 - smooth((T - 1 - ly) / B)); ny = ty + 1; }
    const wo = 1 - wx - wy;
    let i = orient(own, lx, ly, T);
    rgb[0] += d[i]! * w * wo; rgb[1] += d[i + 1]! * w * wo; rgb[2] += d[i + 2]! * w * wo;
    if (wx > 0) {
      i = orient(tile.nbx(nx, ty), lx, ly, T);
      rgb[0] += d[i]! * w * wx; rgb[1] += d[i + 1]! * w * wx; rgb[2] += d[i + 2]! * w * wx;
    }
    if (wy > 0) {
      i = orient(tile.nby(tx, ny), lx, ly, T);
      rgb[0] += d[i]! * w * wy; rgb[1] += d[i + 1]! * w * wy; rgb[2] += d[i + 2]! * w * wy;
    }
  };

  // Low-frequency noise (brightness, variant mix) on a world-aligned grid every NOISE_STEP pixels, interpolated per
  // pixel: smooth like per-pixel noise at a fraction of the cost, and the same for any rectangle.
  const maxK = tiles.reduce((m, t) => Math.max(m, t.length), 0);
  const channels = 1 + (maxK > 1 ? maxK : 0);
  const G = sizes.noiseStep;
  const gx0 = Math.floor(x0 / G), gy0 = Math.floor(y0 / G);
  const gcols = Math.floor((x0 + rw - 1) / G) - gx0 + 2, grows = Math.floor((y0 + rh - 1) / G) - gy0 + 2;
  const grid = new Float32Array(gcols * grows * channels);
  for (let gy = 0; gy < grows; gy++)
    for (let gx = 0; gx < gcols; gx++) {
      const wx = (gx0 + gx) * G, wy = (gy0 + gy) * G;
      const at = (gy * gcols + gx) * channels;
      grid[at] = vnoise(wx * macroF, wy * macroF, seed + 59);
      for (let k = 1; k < channels; k++) grid[at + k] = vnoise(wx * mixF, wy * mixF, seed + 101 + (k - 1) * 13);
    }
  const nv = new Float64Array(channels);
  const noiseAt = (px: number, py: number) => {
    const gx = Math.floor(px / G) - gx0, gy = Math.floor(py / G) - gy0;
    const u = (px - (gx0 + gx) * G) / G, v = (py - (gy0 + gy) * G) / G;
    const a = (gy * gcols + gx) * channels, b = a + channels, c = a + gcols * channels, d = c + channels;
    for (let k = 0; k < channels; k++) {
      const top = grid[a + k]! + (grid[b + k]! - grid[a + k]!) * u;
      nv[k] = top + (grid[c + k]! + (grid[d + k]! - grid[c + k]!) * u - top) * v;
    }
  };

  /** Adds w x the colour of a source at pixel (px, py) to rgb (several textures mixed by noise; nv is current). */
  const sample = (list: readonly OrientedTile[], px: number, py: number, w: number) => {
    if (list.length === 1) return texel(list[0]!, px, py, w);
    let b1 = -1, b2 = -1, i1 = 0, i2 = 0;
    for (let k = 0; k < list.length; k++) {
      const n = nv[1 + k]!;
      if (n > b1) { b2 = b1; i2 = i1; b1 = n; i1 = k; } else if (n > b2) { b2 = n; i2 = k; }
    }
    const a = 0.5 + 0.5 * clamp((b1 - b2) / MIX_SOFT, 0, 1);
    texel(list[i1]!, px, py, w * a);
    if (a < 1) texel(list[i2]!, px, py, w * (1 - a));
  };

  // Feather taps: a 3 x 3 grid FEATHER apart, shifted per pixel by a little noise so the blend has no stair steps.
  const taps: readonly (readonly [number, number])[] = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [dx * feather, dy * feather] as const));
  const tapSource = new Int32Array(taps.length);
  const tapCount = new Float64Array(plan.sources.length);
  let drew = false;
  for (let py = y0; py < y0 + rh; py++)
    for (let px = x0; px < x0 + rw; px++) {
      const fx = Math.min(fw - 1, Math.floor(px / FC)), fy = Math.min(fh - 1, Math.floor(py / FC));
      const o = ((py - y0) * rw + (px - x0)) * 4;
      rgb[0] = 0; rgb[1] = 0; rgb[2] = 0;
      glowShare = 0;
      const classEdge = edge[fy * fw + fx] === 1;
      if (!classEdge && !tedge[fy * fw + fx]) {
        const list = tiles[cells[fy * fw + fx]!]!;
        if (list.length === 0) continue;
        noiseAt(px, py);
        sample(list, px, py, 1 + (nv[0]! - 0.5) * 2 * MACRO_AMP);
      } else {
        // Noisy displacement as the Classic painter does it (none on crisp terrains), then the feather. A pixel
        // whose own source is Classic blends the textures around it into its Classic colour; a textured pixel blends
        // only the textures around it (so no band of the Classic floor shows along an untextured wall).
        const t0 = fine[fy]![fx]!;
        let ox = (fbm(px * fq, py * fq, seed) - 0.5) * 2 * amp, oy = (fbm(px * fq + 31, py * fq + 17, seed) - 0.5) * 2 * amp;
        if (crisp.has(t0) || crisp.has(terrainAt(px + ox, py + oy))) { ox = 0; oy = 0; }
        const jx = (hash(px, py, seed + 3) - 0.5) * feather, jy = (hash(py, px, seed + 5) - 0.5) * feather;
        let textured = 0;
        for (let k = 0; k < taps.length; k++) {
          const src = sourceAt(px + ox + jx + taps[k]![0], py + oy + jy + taps[k]![1]);
          tapSource[k] = tiles[src]!.length === 0 ? 0 : src;
          if (tapSource[k]) textured++;
        }
        if (textured === 0) continue;
        const centre = tapSource[4]!;
        const total = centre === 0 ? taps.length : textured;
        tapCount.fill(0);
        for (let k = 0; k < taps.length; k++) tapCount[tapSource[k]!]! += 1;
        noiseAt(px, py);
        const macro = 1 + (nv[0]! - 0.5) * 2 * MACRO_AMP;
        if (centre === 0) {
          const w = tapCount[0]! / total;
          rgb[0] += data[o]! * w; rgb[1] += data[o + 1]! * w; rgb[2] += data[o + 2]! * w;
        }
        // A textured pixel along a wall gets the Classic painter's dark rim (7 and 14 px at 48 px squares), so walls
        // keep their depth.
        let shade = 1;
        if (classEdge && centre !== 0 && !WALLISH.has(terrainAt(px + ox, py + oy))) {
          const near = (k: number) =>
            WALLISH.has(terrainAt(px + ox + k, py + oy)) ||
            WALLISH.has(terrainAt(px + ox - k, py + oy)) ||
            WALLISH.has(terrainAt(px + ox, py + oy + k)) ||
            WALLISH.has(terrainAt(px + ox, py + oy - k));
          shade = near(sizes.rim[0]) ? WALL_RIM[0] : near(sizes.rim[1]) ? WALL_RIM[1] : 1;
        }
        for (let src = 1; src < tapCount.length; src++) if (tapCount[src]! > 0) sample(tiles[src]!, px, py, (tapCount[src]! / total) * macro * shade);
      }
      if (glowShare > 0) {
        // F6: a glowing texture's pixels are lifted a little (its own hue, brighter), by the share it covers.
        const g = Math.min(1, glowShare);
        for (let c = 0; c < 3; c++) rgb[c] = rgb[c]! * (1 + GLOW_GAIN * g) + GLOW_ADD * g;
      }
      data[o] = clamp(rgb[0]!, 0, 255); data[o + 1] = clamp(rgb[1]!, 0, 255); data[o + 2] = clamp(rgb[2]!, 0, 255); data[o + 3] = 255;
      drew = true;
    }
  return drew;
}
