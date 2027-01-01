// Combat map painter (D9 tracer C2): a layout (areas + objects on a square grid, plus hand-painted terrain) becomes the
// board's hand-painted top-down battle map. Port of CMAP.render in reference/designs/project/Combat.dc.html.
//
// Pure TypeScript drawing into a given 2D context (a page canvas's or an OffscreenCanvas's, PaintContext): no React,
// no DOM lookups, no dependency, so it also runs in the paint worker (paint-worker.ts, plan sharp-4k HD5).
// Deterministic for a seed: the same spec, options and rectangle always give the same pixels.
//
// Entry points:
//   paintMap(ctx, spec, opts)            the whole map (C3). Size the canvas with mapPixelSize first.
//   paintMapRect(ctx, map, rect, opts)   repaint one rectangle in squares (C5 edits, light switches). Pass the old and
//                                        new objectBounds() of a changed object, or terrainDirtyRect() of painted squares.
//   paintObjectsOver(ctx, spec, opts)    only the objects, over an uploaded image (UL2).
//   prepareMap(spec, paint)              rasters and edge map, reusable across several paintMapRect calls.
// The context must have an identity transform (putImageData ignores transforms); scale with CSS or by drawing this
// canvas into another one, or paint at a bigger cell. Fixed pixel sizes (line widths, shadow offsets, noise frequency,
// grid strokes) are designed for 48 px squares and grow with a bigger cell (pixelScale), so a HiDPI canvas painted at
// cell 96 (render scale 2, plan sharp-4k HD1) looks like the 48 px map, only sharper. Smaller cells (thumbnails, the
// phone) keep them as they were.
//
// Deviation from the board (deliberate): texture strokes take their random numbers per square instead of from one
// sequence over the whole map, so repainting a rectangle draws exactly the strokes the full paint drew.

import {
  TERRAIN_PALETTE,
  WALLISH,
  WET,
  rasterize,
  rng,
  type PaintObject,
  type PaintSpec,
  type PaintedTerrain,
  type TerrainGrid,
  type TerrainId,
} from "./raster";
import { terrainGlows } from "../domain/combat-map/light";

export const DEFAULT_CELL = 48;

/** What the painter draws into: a page canvas's context, or an OffscreenCanvas's in the paint worker (HD5). */
export type PaintContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * How much the painter's fixed pixel sizes grow at `cell` pixels per square: cell / 48 for a bigger cell (a canvas
 * drawn at render scale k paints at 48 k), 1 for 48 and below, so every caller from before HD1 paints the same pixels.
 */
export const pixelScale = (cell: number): number => Math.max(1, cell / DEFAULT_CELL);
/** Supersampling of the terrain raster used for soft, noisy edges. */
const FF = 4;
/** Hard cap on drawn objects, as on the board. */
const MAX_DRAWN_OBJECTS = 400;

/** A rectangle in squares (fractions allowed). */
export interface MapRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface PaintOptions {
  /** Pixels per square (default 48, the board's CELL). */
  readonly cell?: number;
  /** How map lights (campfire, torch, walltorch) are drawn: as each object says (default), all lit, or all unlit. */
  readonly lights?: "spec" | "lit" | "unlit";
  /** Draw the square grid (default true). */
  readonly grid?: boolean;
  /** Darken the map's corners (default true). */
  readonly vignette?: boolean;
  /** Blend the colours of soft terrains along their edges (default true; map editor ME9, BLEND_REACH). */
  readonly blendEdges?: boolean;
  /**
   * Drawn over the terrain and its strokes, before the objects (RB19: a Classic map's area textures,
   * classic-texture-paint.ts), with the rectangle's pixel bounds; the context is clipped to them. Absent: nothing.
   */
  readonly overTerrain?: (ctx: PaintContext, x0: number, y0: number, x1: number, y1: number) => void;
}

export interface PreparedMap {
  readonly spec: PaintSpec;
  readonly w: number;
  readonly h: number;
  readonly seed: number;
  /** Terrain per square. */
  readonly grid: TerrainGrid;
  /** Terrain per quarter square (FF x FF per square). */
  readonly fine: TerrainGrid;
  /** 1 where a fine cell is within 3 fine cells of a different terrain. */
  readonly edge: Uint8Array;
  readonly crisp: ReadonlySet<TerrainId>;
  /**
   * Glowing terrain (F6, lava): per fine cell, 1 on a glowing cell, fading to 0 GLOW_HALO_CELLS away. Absent when no
   * terrain of the map glows (then every pixel is as before).
   */
  readonly glow?: Float32Array;
}

/** Kinds whose light the GM and players switch (R9). */
export const LIGHT_KINDS: ReadonlySet<string> = new Set(["campfire", "torch", "walltorch"]);

/**
 * Doors (map-movement M1, D8): an object of kind `door` reads the layout's optional `open` (absent = closed). It is
 * drawn as placed while closed and swung 90 degrees on its hinge (its local left end, `-r` along `rot`) while open.
 */
export interface DoorPaintFields {
  readonly open?: boolean | null;
}

/** Whether an object is a door drawn open (kind `door` with `open: true`). */
export const isOpenDoor = (o: PaintObject): boolean => o.kind === "door" && (o as PaintObject & DoorPaintFields).open === true;

/**
 * Where a door's leaf lies: while open, turned +90 degrees about its hinge, the end at `-half` along `rot` (`half` in
 * the caller's units, squares or pixels). Returns the leaf's centre and rotation; a closed door keeps (x, y, rot).
 */
export const doorLeaf = (x: number, y: number, rot: number, half: number, open: boolean): { x: number; y: number; rot: number } => {
  if (!open) return { x, y, rot };
  const hx = x - half * Math.cos(rot), hy = y - half * Math.sin(rot);
  return { x: hx - half * Math.sin(rot), y: hy + half * Math.cos(rot), rot: rot + Math.PI / 2 };
};

// ---------------------------------------------------------------------------------------------------- noise and random

const hash = (x: number, y: number, s: number): number => {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0; // the board's float multiply, kept for an identical look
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

// ---------------------------------------------------------------------------------------------------- geometry helpers

export const mapPixelSize = (spec: Pick<PaintSpec, "w" | "h">, cell = DEFAULT_CELL): { width: number; height: number } => ({
  width: Math.max(0, Math.floor(spec.w)) * cell,
  height: Math.max(0, Math.floor(spec.h)) * cell,
});

export const unionRect = (a: MapRect, b: MapRect): MapRect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

export const padRect = (r: MapRect, pad: number): MapRect => ({ x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad });

/**
 * The area to repaint after terrain changes in the given squares: noisy edges, shore foam and wall bevels reach
 * about 1.4 squares into the neighbours, so the rectangle is padded by 2.
 */
export const terrainDirtyRect = (squares: MapRect): MapRect => padRect(squares, 2);

const PX_MARGIN = 12; // line widths, drop shadows and shadowBlur, in pixels

/** The rectangle (in squares) an object's drawing can touch, shadow and glow included. */
export const objectBounds = (o: PaintObject, cell = DEFAULT_CELL): MapRect => {
  const s = o.r || 1;
  const m = (PX_MARGIN * pixelScale(cell)) / cell;
  if (o.kind === "hull" && o.points && o.points.length > 2) {
    const xs = o.points.map((p) => p[0]), ys = o.points.map((p) => p[1]);
    const minX = Math.min(...xs), minY = Math.min(...ys);
    return padRect({ x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY }, 0.5 + m);
  }
  let rad: number;
  switch (o.kind) {
    case "tree": case "bush": rad = 1.4 * s; break;
    case "deadtree": rad = 1.6 * s; break;
    case "rock": case "boulder": case "tent": case "pillar": case "statue": rad = 1.1 * s; break;
    case "campfire": rad = 1.4 * s; break;
    case "log": rad = Math.max((o.len || 2.5) / 2, 0.3 * s) + 0.2 * s; break;
    case "crate": case "chest": case "table": rad = 0.9 * s; break;
    case "barrel": rad = 0.4 * s; break;
    case "rubble": rad = 0.8 * s; break;
    case "mast": rad = Math.max((o.span || 4) / 2, 1.4) + 0.4 * s; break;
    case "mushroom": case "bones": rad = 0.4 * s; break;
    case "crystal": rad = 1.6 * s; break;
    case "torch": case "walltorch": rad = 1.8 * s; break;
    // The leaf's whole swing, open or closed, so a toggle repaints both: its far corner is about sqrt(5) r away.
    case "door": rad = 2.4 * s; break;
    default: rad = 1.8 * s;
  }
  rad += m;
  return { x: o.x - rad, y: o.y - rad, w: 2 * rad, h: 2 * rad };
};

const intersects = (a: MapRect, b: MapRect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ---------------------------------------------------------------------------------------------------- preparation

export const prepareMap = (spec: PaintSpec, paint?: PaintedTerrain): PreparedMap => {
  const w = Math.max(0, Math.floor(spec.w)), h = Math.max(0, Math.floor(spec.h));
  const grid = rasterize(spec, 1, paint);
  const fine = rasterize(spec, FF, paint);
  const FW = w * FF, FH = h * FF;
  const edge = new Uint8Array(FW * FH);
  for (let y = 0; y < FH; y++)
    for (let x = 0; x < FW; x++) {
      const t = fine[y][x];
      let e = 0;
      for (let dy = -3; dy <= 3 && !e; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= FH) continue;
        const row = fine[yy];
        for (let dx = -3; dx <= 3; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < FW && row[xx] !== t) { e = 1; break; }
        }
      }
      edge[y * FW + x] = e;
    }
  const crisp = new Set<TerrainId>(["wood"]);
  if (spec.base === "wall" || spec.base === "void") crisp.add("stone");
  const prepared: PreparedMap = { spec, w, h, seed: mapSeed(spec), grid, fine, edge, crisp };
  const glow = glowField(fine, FW, FH);
  return glow ? { ...prepared, glow } : prepared;
};

/** Fine cells a glowing terrain's halo reaches past its edge (3 = three quarters of a square). */
const GLOW_HALO_CELLS = 3;

/** F6: the glow per fine cell (1 on glowing terrain, fading over GLOW_HALO_CELLS), or null when nothing glows. */
const glowField = (fine: TerrainGrid, FW: number, FH: number): Float32Array | null => {
  let any = false;
  for (let y = 0; y < FH && !any; y++) for (let x = 0; x < FW; x++) if (terrainGlows(fine[y][x])) { any = true; break; }
  if (!any) return null;
  const R = GLOW_HALO_CELLS;
  const out = new Float32Array(FW * FH);
  for (let y = 0; y < FH; y++)
    for (let x = 0; x < FW; x++) {
      if (!terrainGlows(fine[y][x])) continue;
      for (let dy = -R; dy <= R; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= FH) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= FW) continue;
          const g = Math.max(0, 1 - Math.hypot(dx, dy) / (R + 1));
          const i = yy * FW + xx;
          if (g > out[i]) out[i] = g;
        }
      }
    }
  return out;
};

// ---------------------------------------------------------------------------------------------------- terrain pixels

/**
 * Terrain edge blending (map editor ME9): along a boundary between two soft terrains (grass, dirt, sand, water, ...)
 * a pixel mixes its colour with the terrains its BLEND_TAPS see, BLEND_REACH square apart around the noisy-displaced
 * point, each tap jittered by a little noise. Walls, void and crisp terrains (wood, stone on a walled map) keep their
 * hard, bevelled edge. Only edge pixels pay for it, and the farthest a tap looks (displacement 0.38 + tap 0.18 +
 * jitter 0.09 = 0.65 square) stays inside the 0.75 square edge band, so the blend fades out before the band ends.
 */
const BLEND_REACH = 0.18;
/** Four taps (a cross); the per-pixel jitter turns their five levels into a fine dither. */
const BLEND_TAPS: readonly (readonly [number, number])[] = [[0, -1], [-1, 0], [1, 0], [0, 1]];
/** The centre counts as one tap of its own terrain: each tap is a fifth of the pixel. */
const BLEND_SHARE = 1 / (BLEND_TAPS.length + 1);

const paintTerrain = (ctx: PaintContext, m: PreparedMap, C: number, x0: number, y0: number, x1: number, y1: number, blend: boolean) => {
  const rw = x1 - x0, rh = y1 - y0;
  if (rw <= 0 || rh <= 0) return;
  const { fine, edge, seed, crisp, spec } = m;
  const FW = m.w * FF, FH = m.h * FF, FC = C / FF;
  const T = (gx: number, gy: number): TerrainId => fine[clamp(Math.floor(gy * FF), 0, FH - 1)][clamp(Math.floor(gx * FF), 0, FW - 1)];
  const wallish = (t: TerrainId) => WALLISH.has(t);
  const img = ctx.createImageData(rw, rh);
  const D = img.data;
  const amp = C * 0.38, fq = 1 / (C * 1.1);
  const bd = BLEND_REACH * C;
  const plankV = !!spec.plankV;
  // Fixed-size details in 48 px pixels: lx / ly are this pixel in those units, so the pattern scales with the cell.
  const S = pixelScale(C);
  const k = 7 * S, k2 = 14 * S;
  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) {
      const lx = px / S, ly = py / S;
      const fx = Math.min(FW - 1, Math.floor(px / FC)), fy = Math.min(FH - 1, Math.floor(py / FC));
      let t: TerrainId;
      let wallEdge = 0, wetEdge = false, rim = false;
      /** Whether this pixel blends, and where its taps centre (the displaced point). */
      let blendHere = false, tapX = 0, tapY = 0;
      if (edge[fy * FW + fx]) {
        const t0 = fine[fy][fx];
        let ox = (fbm(px * fq, py * fq, seed) - 0.5) * 2 * amp, oy = (fbm(px * fq + 31, py * fq + 17, seed) - 0.5) * 2 * amp;
        t = T((px + ox) / C, (py + oy) / C);
        if (crisp.has(t0) || crisp.has(t)) { t = t0; ox = 0; oy = 0; }
        else if (blend && !wallish(t)) { blendHere = true; tapX = px + ox; tapY = py + oy; }
        const s = [T((px + ox + k) / C, (py + oy) / C), T((px + ox - k) / C, (py + oy) / C), T((px + ox) / C, (py + oy + k) / C), T((px + ox) / C, (py + oy - k) / C)];
        const wt = wallish(t);
        if (s.some((u) => wallish(u) !== wt)) wallEdge = 1;
        else {
          const s2 = [T((px + ox + k2) / C, (py + oy) / C), T((px + ox - k2) / C, (py + oy) / C), T((px + ox) / C, (py + oy + k2) / C), T((px + ox) / C, (py + oy - k2) / C)];
          if (s2.some((u) => wallish(u) !== wt)) wallEdge = 2;
        }
        if (WET.has(t) && s.some((u) => !WET.has(u))) wetEdge = true;
        if (t === "wood" && s.some((u) => u !== "wood")) rim = true;
      } else t = fine[fy][fx];
      const P = TERRAIN_PALETTE[t];
      const n = fbm(lx * 0.045, ly * 0.045, seed + 3), n2 = vnoise(lx * 0.22, ly * 0.22, seed + 5);
      let r = P.c[0] + (P.c2[0] - P.c[0]) * n, gg = P.c[1] + (P.c2[1] - P.c[1]) * n, b = P.c[2] + (P.c2[2] - P.c[2]) * n;
      const j = (n2 - 0.5) * P.var;
      r += j; gg += j; b += j;
      if (t === "wood") {
        const along = plankV ? px : py, across = plankV ? py : px;
        const plank = Math.floor(along / (C / 3));
        const seam = along % (C / 3) < 1.6 * S;
        const pv = (hash(plank, Math.floor(across / (C * 2.2)), seed) - 0.5) * 22;
        r += pv; gg += pv * 0.8; b += pv * 0.6;
        if (seam) { r -= 45; gg -= 40; b -= 32; }
      }
      if (t === "stone") {
        const shift = (Math.floor(py / (C / 2)) % 2) * C / 4;
        const bx = (px + shift) % (C / 2), by = py % (C / 2);
        if (bx < 1.5 * S || by < 1.5 * S) { r -= 38; gg -= 38; b -= 36; }
        const sv = (hash(Math.floor((px + shift) / (C / 2)), Math.floor(py / (C / 2)), seed) - 0.5) * 20;
        r += sv; gg += sv; b += sv;
      }
      if (blendHere && wallEdge !== 1) {
        // ME9: mix in the other soft terrains the blend taps see (their base colour with this pixel's noise).
        const cx = tapX + (hash(px, py, seed + 21) - 0.5) * bd, cy = tapY + (hash(py, px, seed + 23) - 0.5) * bd;
        let share = 0, mr = 0, mg = 0, mb = 0;
        for (let q = 0; q < BLEND_TAPS.length; q++) {
          const tx = clamp(Math.floor((cx + BLEND_TAPS[q][0] * bd) / FC), 0, FW - 1), ty = clamp(Math.floor((cy + BLEND_TAPS[q][1] * bd) / FC), 0, FH - 1);
          const u = fine[ty][tx];
          if (u === t || wallish(u) || crisp.has(u)) continue;
          const Q = TERRAIN_PALETTE[u], ju = (n2 - 0.5) * Q.var;
          mr += Q.c[0] + (Q.c2[0] - Q.c[0]) * n + ju; mg += Q.c[1] + (Q.c2[1] - Q.c[1]) * n + ju; mb += Q.c[2] + (Q.c2[2] - Q.c[2]) * n + ju;
          share += BLEND_SHARE;
        }
        if (share > 0) {
          r = r * (1 - share) + mr * BLEND_SHARE; gg = gg * (1 - share) + mg * BLEND_SHARE; b = b * (1 - share) + mb * BLEND_SHARE;
        }
      }
      const wt = wallish(t);
      if (t === "wall" && (lx + ly) % 9 < 1.4 && wallEdge) { r += 70; gg += 64; b += 56; }
      if (wallEdge === 1) { r = wt ? 92 : r * 0.55; gg = wt ? 80 : gg * 0.55; b = wt ? 66 : b * 0.55; }
      else if (wallEdge === 2 && !wt) { r *= 0.8; gg *= 0.8; b *= 0.8; }
      else if (wallEdge === 2 && wt && (lx - ly + 400) % 6 < 1.6) { r += 50; gg += 45; b += 40; }
      if (rim) { r = 70; gg = 44; b = 24; }
      if (wetEdge && t !== "lava") { r = r * 0.4 + 235 * 0.6; gg = gg * 0.4 + 245 * 0.6; b = b * 0.4 + 245 * 0.6; }
      if ((t === "water" || t === "deep") && vnoise(lx * 0.06, ly * 0.2, seed + 9) > 0.72) { r += 18; gg += 22; b += 22; }
      if (t === "lava" && n2 > 0.7) { r = 255; gg = 200; b = 80; }
      const glow = m.glow ? m.glow[fy * FW + fx] : 0;
      if (glow > 0) {
        // F6: a subtle warm glow on glowing terrain, fading into its neighbours.
        r += (255 - r) * GLOW_LIFT[0] * glow; gg += (210 - gg) * GLOW_LIFT[1] * glow; b += (140 - b) * GLOW_LIFT[2] * glow;
      }
      const i = ((py - y0) * rw + (px - x0)) * 4;
      D[i] = clamp(r, 0, 255); D[i + 1] = clamp(gg, 0, 255); D[i + 2] = clamp(b, 0, 255); D[i + 3] = 255;
    }
  ctx.putImageData(img, x0, y0);
};

/** F6: how far a glowing pixel moves towards a warm light, per channel (r, g, b), at full glow. */
const GLOW_LIFT = [0.22, 0.14, 0.06] as const;

const strokeCount: Partial<Record<TerrainId, number>> = { grass: 9, dirt: 4, path: 4, cave: 4, swamp: 5, sand: 3, snow: 2 };

const paintStrokes = (ctx: PaintContext, m: PreparedMap, C: number, sx0: number, sy0: number, sx1: number, sy1: number) => {
  const S = pixelScale(C);
  ctx.lineCap = "round";
  for (let y = sy0; y < sy1; y++)
    for (let x = sx0; x < sx1; x++) {
      const t = m.grid[y][x];
      const R = rng(Math.floor(hash(x, y, m.seed + 101) * 2147483646) + 1);
      const n = strokeCount[t] ?? 0;
      for (let k = 0; k < n; k++) {
        const sx = (x + R()) * C, sy = (y + R()) * C;
        if (t === "grass" || t === "swamp") {
          const l = (3 + R() * 4) * S;
          ctx.strokeStyle = R() < 0.5 ? "rgba(60,92,26,0.55)" : "rgba(190,214,96,0.45)";
          ctx.lineWidth = 1.3 * S;
          ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - 2 * S, sy - l); ctx.moveTo(sx, sy); ctx.lineTo(sx + 2 * S, sy - l * 0.9); ctx.stroke();
        } else {
          ctx.fillStyle = t === "snow" ? "rgba(170,185,200,0.6)" : "rgba(80,66,50,0.45)";
          ctx.beginPath(); ctx.ellipse(sx, sy, (1.5 + R() * 2.5) * S, (1 + R() * 1.8) * S, R() * 3, 0, 7); ctx.fill();
        }
      }
      if (t === "swamp" && R() < 0.3) {
        ctx.fillStyle = "rgba(40,70,50,0.6)";
        ctx.beginPath(); ctx.ellipse((x + R()) * C, (y + R()) * C, C * 0.4, C * 0.25, R() * 3, 0, 7); ctx.fill();
      }
      if ((t === "water" || t === "deep") && R() < 0.35) {
        ctx.strokeStyle = "rgba(220,240,255,0.35)"; ctx.lineWidth = 1.4 * S;
        const wx = (x + R()) * C, wy = (y + R()) * C;
        ctx.beginPath(); ctx.arc(wx, wy, (6 + R() * 6) * S, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
      }
    }
};

// ---------------------------------------------------------------------------------------------------- objects

const TREE_PALETTES: Record<string, readonly [string, string, string]> = {
  green: ["#5f8a2e", "#3f6420", "#8fb84a"],
  dark: ["#3f6a3a", "#2a4a2a", "#6a9a5a"],
  autumn: ["#c98a24", "#9a5f16", "#e8b44a"],
  olive: ["#7d8c2c", "#5a6620", "#a8b84a"],
  pine: ["#2f5a3a", "#1f3f28", "#4f7a52"],
  pink: ["#c87aa0", "#9a4a76", "#eaa8c8"],
};
const RANDOM_TREE = ["green", "green", "dark", "olive", "autumn"] as const;

const paintHull = (ctx: PaintContext, o: PaintObject, C: number, seed: number) => {
  const pts = (o.points ?? []).map((p) => [p[0] * C, p[1] * C] as const);
  const path = () => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); };
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const horiz = maxX - minX >= maxY - minY;
  const S = pixelScale(C);
  ctx.save(); ctx.lineJoin = "round";
  path(); ctx.strokeStyle = "rgba(240,250,255,0.35)"; ctx.lineWidth = C * 0.9; ctx.stroke(); ctx.strokeStyle = "rgba(255,255,255,0.7)"; ctx.lineWidth = C * 0.35; ctx.stroke();
  ctx.fillStyle = "rgba(0,0,0,0.35)"; ctx.translate(8 * S, 10 * S); path(); ctx.fill(); ctx.translate(-8 * S, -10 * S);
  path(); ctx.fillStyle = "#9a6a3c"; ctx.fill();
  ctx.save(); path(); ctx.clip();
  const pw = C / 3;
  for (let k = 0; ; k++) {
    const a = horiz ? minY + k * pw : minX + k * pw;
    if (a > (horiz ? maxY : maxX)) break;
    const v = (hash(k, 3, seed) - 0.5) * 26;
    ctx.fillStyle = `rgb(${154 + v},${108 + v * 0.8},${62 + v * 0.6})`;
    if (horiz) ctx.fillRect(minX, a, maxX - minX, pw - 1.4 * S); else ctx.fillRect(a, minY, pw - 1.4 * S, maxY - minY);
    ctx.fillStyle = "rgba(60,36,18,0.55)";
    for (let q = 0; q < 6; q++) {
      const b = (horiz ? minX : minY) + hash(k, q, seed) * (horiz ? maxX - minX : maxY - minY);
      if (horiz) ctx.fillRect(b, a, 1.4 * S, pw); else ctx.fillRect(a, b, pw, 1.4 * S);
    }
  }
  ctx.restore();
  path(); ctx.strokeStyle = "#4a2c14"; ctx.lineWidth = C * 0.28; ctx.stroke(); ctx.strokeStyle = "#2a170a"; ctx.lineWidth = 2 * S; ctx.stroke();
  ctx.restore();
};

const paintShadow = (ctx: PaintContext, o: PaintObject, C: number) => {
  const x = o.x * C, y = o.y * C, s = (o.r || 1) * C;
  const shade = (rx: number, ry: number) => { ctx.fillStyle = "rgba(10,20,8,0.32)"; ctx.beginPath(); ctx.ellipse(x + rx * 0.25, y + ry * 0.3, rx, ry, 0, 0, 7); ctx.fill(); };
  if (/tree|bush/.test(o.kind)) shade(s * 1.05, s * 0.95);
  else if (/rock|boulder|tent|statue|pillar/.test(o.kind)) shade(s * 0.8, s * 0.6);
};

const canopy = (ctx: PaintContext, C: number, x: number, y: number, rad: number, col: string, dark: string, hi: string, rnd: () => number) => {
  const blobs: [number, number, number][] = [];
  const n = 7 + Math.floor((rad / C) * 4);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.4;
    const d = rad * (0.55 + rnd() * 0.18);
    blobs.push([x + Math.cos(a) * d, y + Math.sin(a) * d, rad * (0.38 + rnd() * 0.12)]);
  }
  blobs.push([x, y, rad * 0.62]);
  const S = pixelScale(C);
  ctx.fillStyle = "#1d2a12"; blobs.forEach(([bx, by, br]) => { ctx.beginPath(); ctx.arc(bx, by, br + 2.4 * S, 0, 7); ctx.fill(); });
  ctx.fillStyle = dark; blobs.forEach(([bx, by, br]) => { ctx.beginPath(); ctx.arc(bx, by, br, 0, 7); ctx.fill(); });
  ctx.fillStyle = col; blobs.forEach(([bx, by, br]) => { ctx.beginPath(); ctx.arc(bx - br * 0.12, by - br * 0.14, br * 0.8, 0, 7); ctx.fill(); });
  ctx.fillStyle = hi; blobs.forEach(([bx, by, br]) => { ctx.beginPath(); ctx.arc(bx - br * 0.25, by - br * 0.3, br * 0.42, 0, 7); ctx.fill(); });
  ctx.strokeStyle = "rgba(25,40,15,0.5)"; ctx.lineWidth = 1.2 * S;
  for (let i = 0; i < n * 2; i++) {
    const a = rnd() * 7, d = rnd() * rad * 0.8;
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, (3 + rnd() * 3) * S, 0.2, 2.6); ctx.stroke();
  }
};

/**
 * A door (map-movement M1): stone jambs at both ends of its opening (2r long along `rot`) and a plank leaf. Closed,
 * the leaf fills the opening; open, it is swung 90 degrees on the hinge jamb (local left), its swing arc drawn faintly.
 */
const paintDoor = (ctx: PaintContext, o: PaintObject, x: number, y: number, s: number, rot: number, S: number) => {
  const open = isOpenDoor(o);
  const t = Math.max(4 * S, s * 0.22);
  ctx.translate(x, y); ctx.rotate(rot);
  if (open) {
    ctx.strokeStyle = "rgba(240,226,190,0.55)"; ctx.lineWidth = 1.4 * S; ctx.setLineDash([4 * S, 4 * S]);
    ctx.beginPath(); ctx.arc(-s, 0, 2 * s, 0, Math.PI / 2); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.save();
  if (open) { ctx.translate(-s, 0); ctx.rotate(Math.PI / 2); ctx.translate(s, 0); }
  ctx.fillStyle = "rgba(0,0,0,0.3)"; ctx.fillRect(-s + 3 * S, -t / 2 + 4 * S, 2 * s, t);
  ctx.fillStyle = "#8a5a2c"; ctx.strokeStyle = "#2e1a0a"; ctx.lineWidth = 2 * S;
  ctx.fillRect(-s, -t / 2, 2 * s, t); ctx.strokeRect(-s, -t / 2, 2 * s, t);
  ctx.strokeStyle = "rgba(46,26,10,0.6)"; ctx.lineWidth = S;
  for (let k = 1; k < 4; k++) { ctx.beginPath(); ctx.moveTo(-s + (k * s) / 2, -t / 2); ctx.lineTo(-s + (k * s) / 2, t / 2); ctx.stroke(); }
  ctx.fillStyle = "#d6b04a"; ctx.beginPath(); ctx.arc(s * 0.72, 0, Math.max(1.5 * S, t * 0.22), 0, 7); ctx.fill();
  ctx.restore();
  const j = t * 1.15;
  ctx.fillStyle = "#8f8b82"; ctx.strokeStyle = "#2a2826"; ctx.lineWidth = 1.6 * S;
  for (const ex of [-s, s]) { ctx.fillRect(ex - j / 2, -j / 2, j, j); ctx.strokeRect(ex - j / 2, -j / 2, j, j); }
};

const isLit = (o: PaintObject, lights: PaintOptions["lights"]) => (lights === "lit" ? true : lights === "unlit" ? false : o.lit !== false);

const paintObject = (ctx: PaintContext, o: PaintObject, C: number, seed: number, lights: PaintOptions["lights"]) => {
  const x = o.x * C, y = o.y * C, s = (o.r || 1) * C;
  const S = pixelScale(C);
  const rnd = rng(Math.floor(o.x * 97 + o.y * 131) + seed);
  const rot = o.rot || 0;
  ctx.save();
  switch (o.kind) {
    case "tree": case "bush": {
      const pal = (o.variant && TREE_PALETTES[o.variant]) || TREE_PALETTES[RANDOM_TREE[Math.floor(rnd() * 5)]];
      canopy(ctx, C, x, y, s * (o.kind === "bush" ? 0.7 : 1), pal[0], pal[1], pal[2], rnd);
      break;
    }
    case "deadtree": {
      ctx.strokeStyle = "#e8e2d4"; ctx.lineCap = "round";
      const br = (bx: number, by: number, a: number, l: number, w: number, d: number): void => {
        if (d > 4 || l < 4 * S) return;
        const ex = bx + Math.cos(a) * l, ey = by + Math.sin(a) * l;
        ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(ex, ey); ctx.stroke();
        br(ex, ey, a - 0.5 + rnd() * 0.3, l * 0.62, w * 0.62, d + 1);
        br(ex, ey, a + 0.4 + rnd() * 0.3, l * 0.6, w * 0.6, d + 1);
      };
      ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = 6 * S;
      for (let i = 0; i < 6; i++) br(x, y, (i / 6) * 6.28 + rnd(), s * 0.55, s * 0.12, 0);
      ctx.fillStyle = "#d8d0c0"; ctx.beginPath(); ctx.arc(x, y, s * 0.14, 0, 7); ctx.fill();
      break;
    }
    case "rock": case "boulder": {
      const n = 7 + Math.floor(rnd() * 4);
      const pts: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.28;
        const d = s * (0.32 + rnd() * 0.16) * (o.kind === "boulder" ? 1.3 : 1);
        pts.push([x + Math.cos(a) * d, y + Math.sin(a) * d * 0.85]);
      }
      ctx.fillStyle = "#5c5e62"; ctx.strokeStyle = "#1e1f22"; ctx.lineWidth = 2.4 * S;
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#8a8c90"; ctx.beginPath(); ctx.moveTo(pts[n - 2][0], pts[n - 2][1]);
      for (let i = n - 1; i < n + 2; i++) ctx.lineTo(pts[i % n][0], pts[i % n][1]);
      ctx.lineTo(x - s * 0.04, y - s * 0.02); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(30,30,34,0.6)"; ctx.lineWidth = 1.2 * S;
      ctx.beginPath(); ctx.moveTo(x - s * 0.1, y - s * 0.12); ctx.lineTo(x + s * 0.06, y + s * 0.1); ctx.stroke();
      break;
    }
    case "tent": {
      ctx.translate(x, y); ctx.rotate(rot);
      const w = s * 1.1, h = s * 0.85;
      ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.fillRect(-w / 2 + 6 * S, -h / 2 + 8 * S, w, h);
      ctx.fillStyle = "#efd9b0"; ctx.strokeStyle = "#5a4126"; ctx.lineWidth = 2.2 * S;
      ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2); ctx.lineTo(w / 2, -h / 2); ctx.lineTo(w / 2, 0); ctx.lineTo(-w / 2, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#cfb489";
      ctx.beginPath(); ctx.moveTo(-w / 2, 0); ctx.lineTo(w / 2, 0); ctx.lineTo(w / 2, h / 2); ctx.lineTo(-w / 2, h / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.lineWidth = 3 * S; ctx.beginPath(); ctx.moveTo(-w / 2 - 3 * S, 0); ctx.lineTo(w / 2 + 3 * S, 0); ctx.stroke();
      break;
    }
    case "campfire": {
      ctx.fillStyle = "rgba(40,30,25,0.55)"; ctx.beginPath(); ctx.arc(x, y, s * 0.75, 0, 7); ctx.fill();
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * 6.28;
        ctx.fillStyle = i % 2 ? "#7a7c80" : "#5c5e62"; ctx.strokeStyle = "#222"; ctx.lineWidth = 1.2 * S;
        ctx.beginPath(); ctx.ellipse(x + Math.cos(a) * s * 0.42, y + Math.sin(a) * s * 0.42, s * 0.11, s * 0.08, a, 0, 7); ctx.fill(); ctx.stroke();
      }
      ctx.fillStyle = "#2a2420"; ctx.beginPath(); ctx.arc(x, y, s * 0.3, 0, 7); ctx.fill();
      if (isLit(o, lights)) {
        const gr = ctx.createRadialGradient(x, y, S, x, y, s * 1.4);
        gr.addColorStop(0, "rgba(255,190,80,0.55)"); gr.addColorStop(1, "rgba(255,140,40,0)");
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, s * 1.4, 0, 7); ctx.fill();
        ctx.fillStyle = "#ff9a2a"; ctx.beginPath(); ctx.arc(x, y, s * 0.17, 0, 7); ctx.fill();
        ctx.fillStyle = "#ffe28a"; ctx.beginPath(); ctx.arc(x, y, s * 0.08, 0, 7); ctx.fill();
      } else {
        ctx.strokeStyle = "#4a3a2c"; ctx.lineWidth = 3 * S;
        ctx.beginPath(); ctx.moveTo(x - s * 0.18, y - s * 0.1); ctx.lineTo(x + s * 0.18, y + s * 0.1); ctx.moveTo(x - s * 0.15, y + s * 0.14); ctx.lineTo(x + s * 0.15, y - s * 0.12); ctx.stroke();
        ctx.fillStyle = "rgba(150,140,130,0.6)"; ctx.beginPath(); ctx.arc(x, y, s * 0.08, 0, 7); ctx.fill();
      }
      break;
    }
    case "log": {
      ctx.translate(x, y); ctx.rotate(rot);
      const l = (o.len || 2.5) * C, w = s * 0.32;
      ctx.fillStyle = "rgba(0,0,0,0.3)"; ctx.fillRect(-l / 2 + 4 * S, -w / 2 + 5 * S, l, w);
      ctx.fillStyle = "#6d4a2c"; ctx.strokeStyle = "#2e1d10"; ctx.lineWidth = 2 * S;
      ctx.beginPath(); ctx.roundRect(-l / 2, -w / 2, l, w, w / 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = "rgba(40,24,12,0.6)"; ctx.lineWidth = 1.3 * S;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath(); ctx.moveTo(-l / 2 + w * 0.4, -w * 0.3 + i * w * 0.2); ctx.lineTo(l / 2 - w * 0.4, -w * 0.28 + i * w * 0.2 + (rnd() - 0.5) * 3 * S); ctx.stroke();
      }
      ctx.fillStyle = "#c99a62"; ctx.beginPath(); ctx.ellipse(l / 2 - w * 0.15, 0, w * 0.2, w * 0.46, 0, 0, 7); ctx.fill(); ctx.stroke();
      break;
    }
    case "crate": case "chest": case "table": {
      ctx.translate(x, y); ctx.rotate(rot);
      const w = s * (o.kind === "table" ? 1.4 : 0.7), h = s * (o.kind === "table" ? 0.8 : o.kind === "chest" ? 0.5 : 0.7);
      ctx.fillStyle = "rgba(0,0,0,0.3)"; ctx.fillRect(-w / 2 + 4 * S, -h / 2 + 5 * S, w, h);
      ctx.fillStyle = o.kind === "chest" ? "#8a5a2a" : "#a77a48"; ctx.strokeStyle = "#3a2412"; ctx.lineWidth = 2 * S;
      ctx.fillRect(-w / 2, -h / 2, w, h); ctx.strokeRect(-w / 2, -h / 2, w, h);
      if (o.kind === "crate") { ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2); ctx.lineTo(w / 2, h / 2); ctx.moveTo(w / 2, -h / 2); ctx.lineTo(-w / 2, h / 2); ctx.stroke(); }
      if (o.kind === "chest") { ctx.fillStyle = "#d6b04a"; ctx.fillRect(-w / 2, -2 * S, w, 4 * S); ctx.fillRect(-3 * S, -h / 2, 6 * S, h); }
      if (o.kind === "table") {
        ctx.strokeStyle = "rgba(58,36,18,0.5)";
        for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2 + (i * h) / 4); ctx.lineTo(w / 2, -h / 2 + (i * h) / 4); ctx.stroke(); }
      }
      break;
    }
    case "barrel": {
      ctx.fillStyle = "rgba(0,0,0,0.3)"; ctx.beginPath(); ctx.arc(x + 4 * S, y + 5 * S, s * 0.34, 0, 7); ctx.fill();
      ctx.fillStyle = "#9a6a3a"; ctx.strokeStyle = "#3a2412"; ctx.lineWidth = 2 * S; ctx.beginPath(); ctx.arc(x, y, s * 0.34, 0, 7); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = "#4a4a4a"; ctx.beginPath(); ctx.arc(x, y, s * 0.24, 0, 7); ctx.stroke();
      break;
    }
    case "pillar": case "statue": {
      ctx.fillStyle = "#9c988e"; ctx.strokeStyle = "#2a2826"; ctx.lineWidth = 2.4 * S; ctx.beginPath(); ctx.arc(x, y, s * 0.42, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#c4c0b6"; ctx.beginPath(); ctx.arc(x - s * 0.08, y - s * 0.08, s * 0.24, 0, 7); ctx.fill();
      if (o.kind === "statue") { ctx.fillStyle = "#7a776e"; ctx.beginPath(); ctx.arc(x, y, s * 0.16, 0, 7); ctx.fill(); ctx.stroke(); }
      break;
    }
    case "rubble": {
      for (let i = 0; i < 9; i++) {
        const a = rnd() * 6.28, d = rnd() * s * 0.6;
        ctx.fillStyle = rnd() < 0.5 ? "#77756e" : "#5a5852"; ctx.strokeStyle = "#26241f"; ctx.lineWidth = 1.2 * S;
        ctx.beginPath(); ctx.ellipse(x + Math.cos(a) * d, y + Math.sin(a) * d, 3 * S + rnd() * s * 0.12, 2 * S + rnd() * s * 0.08, rnd() * 3, 0, 7); ctx.fill(); ctx.stroke();
      }
      break;
    }
    case "mast": {
      ctx.fillStyle = "#5a3a1e"; ctx.strokeStyle = "#2a180a"; ctx.lineWidth = 2 * S; ctx.beginPath(); ctx.arc(x, y, s * 0.2, 0, 7); ctx.fill(); ctx.stroke();
      if (o.sail !== false) {
        ctx.translate(x, y); ctx.rotate(rot);
        const sw = (o.span || 4) * C;
        ctx.fillStyle = "rgba(0,0,0,0.22)"; ctx.beginPath(); ctx.ellipse(10 * S, 10 * S, s * 0.35, sw / 2, 0, 0, 7); ctx.fill();
        const d = C * 0.9;
        ctx.fillStyle = "#f1e6cc"; ctx.strokeStyle = "#7a6440"; ctx.lineWidth = 2 * S;
        ctx.beginPath(); ctx.moveTo(-d * 0.2, -sw / 2); ctx.quadraticCurveTo(d * 1.4, 0, -d * 0.2, sw / 2); ctx.lineTo(-d * 0.6, sw / 2); ctx.quadraticCurveTo(d * 0.5, 0, -d * 0.6, -sw / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = "rgba(122,100,64,0.45)"; ctx.lineWidth = 1.2 * S;
        for (let k = 1; k < 4; k++) { const yy = -sw / 2 + (k * sw) / 4; ctx.beginPath(); ctx.moveTo(-d * 0.55, yy); ctx.lineTo(d * 0.35, yy * 0.92); ctx.stroke(); }
        ctx.fillStyle = "#5a3a1e"; ctx.fillRect(-d * 0.65, -sw / 2 - 3 * S, 5 * S, sw + 6 * S);
      }
      break;
    }
    case "mushroom": {
      ctx.fillStyle = "#b8443a"; ctx.strokeStyle = "#3a1410"; ctx.lineWidth = 1.5 * S; ctx.beginPath(); ctx.arc(x, y, s * 0.22, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#f4e8d8";
      for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(x + (rnd() - 0.5) * s * 0.25, y + (rnd() - 0.5) * s * 0.25, 2 * S, 0, 7); ctx.fill(); }
      break;
    }
    case "crystal": {
      const gr = ctx.createRadialGradient(x, y, S, x, y, s * 1.6);
      gr.addColorStop(0, "rgba(120,200,255,0.55)"); gr.addColorStop(1, "rgba(120,200,255,0)");
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, s * 1.6, 0, 7); ctx.fill();
      ctx.fillStyle = "rgb(120,200,255)"; ctx.beginPath(); ctx.arc(x, y, s * 0.12, 0, 7); ctx.fill();
      break;
    }
    case "torch": case "walltorch": {
      const lit = isLit(o, lights);
      if (lit) {
        const gr = ctx.createRadialGradient(x, y, S, x, y, s * 1.8);
        gr.addColorStop(0, "rgba(255,170,60,0.6)"); gr.addColorStop(1, "rgba(255,170,60,0)");
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, s * 1.8, 0, 7); ctx.fill();
      }
      ctx.fillStyle = "#3a2a1a"; ctx.strokeStyle = "#120c06"; ctx.lineWidth = 1.6 * S;
      ctx.beginPath(); ctx.roundRect(x - s * 0.1, y - s * 0.1, s * 0.2, s * 0.32, 2 * S); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#6a6a6e"; ctx.fillRect(x - s * 0.16, y + s * 0.12, s * 0.32, s * 0.06);
      if (lit) {
        ctx.fillStyle = "#ff9a2a"; ctx.beginPath(); ctx.ellipse(x, y - s * 0.14, s * 0.12, s * 0.17, 0, 0, 7); ctx.fill();
        ctx.fillStyle = "#ffe28a"; ctx.beginPath(); ctx.ellipse(x, y - s * 0.12, s * 0.05, s * 0.08, 0, 0, 7); ctx.fill();
      } else {
        ctx.fillStyle = "#2a2420"; ctx.beginPath(); ctx.arc(x, y - s * 0.12, s * 0.08, 0, 7); ctx.fill();
      }
      break;
    }
    case "door": {
      paintDoor(ctx, o, x, y, s, rot, S);
      break;
    }
    case "bones": {
      ctx.strokeStyle = "#ece4d2"; ctx.lineWidth = 3 * S; ctx.lineCap = "round";
      for (let i = 0; i < 4; i++) {
        const a = rnd() * 6.28;
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * s * 0.3, y + Math.sin(a) * s * 0.3); ctx.lineTo(x - Math.cos(a) * s * 0.3, y - Math.sin(a) * s * 0.3); ctx.stroke();
      }
      break;
    }
    default:
      break;
  }
  ctx.restore();
};

// ---------------------------------------------------------------------------------------------------- entry points

const drawableObjects = (spec: Pick<PaintSpec, "objects">): PaintObject[] =>
  (spec.objects ?? []).filter((o) => o && Number.isFinite(o.x) && Number.isFinite(o.y)).slice(0, MAX_DRAWN_OBJECTS);

const mapSeed = (spec: Pick<PaintSpec, "seed">): number => (spec.seed || 1) | 0;

/** Draws objects in the board's order: hulls, then shadows, then bodies. */
const paintObjects = (ctx: PaintContext, objs: readonly PaintObject[], C: number, seed: number, lights: PaintOptions["lights"]) => {
  for (const o of objs) if (o.kind === "hull" && o.points && o.points.length > 2) paintHull(ctx, o, C, seed);
  for (const o of objs) paintShadow(ctx, o, C);
  for (const o of objs) paintObject(ctx, o, C, seed, lights);
};

/**
 * Draws only a map's objects, over what the canvas already shows: an uploaded image map, which has no painted terrain
 * (plan answers-0101, UL2). The same pictures as on a painted map; the grid and everything else is the caller's.
 */
export const paintObjectsOver = (ctx: PaintContext, spec: Pick<PaintSpec, "objects" | "seed">, opts: Pick<PaintOptions, "cell" | "lights"> = {}): void => {
  ctx.save();
  paintObjects(ctx, drawableObjects(spec), opts.cell ?? DEFAULT_CELL, mapSeed(spec), opts.lights);
  ctx.restore();
};

/**
 * Repaint one rectangle (in squares) of the map: terrain, texture strokes, every object that reaches into it
 * (in the board's order: hulls, shadows, bodies), grid and vignette, clipped to the rectangle. The result is
 * pixel-identical to the same area of paintMap.
 */
export const paintMapRect = (ctx: PaintContext, map: PreparedMap | PaintSpec, rect: MapRect, opts: PaintOptions = {}): void => {
  const m = "fine" in map ? map : prepareMap(map);
  const C = opts.cell ?? DEFAULT_CELL;
  const PW = m.w * C, PH = m.h * C;
  const x0 = clamp(Math.floor(rect.x * C), 0, PW), y0 = clamp(Math.floor(rect.y * C), 0, PH);
  const x1 = clamp(Math.ceil((rect.x + rect.w) * C), 0, PW), y1 = clamp(Math.ceil((rect.y + rect.h) * C), 0, PH);
  if (x1 <= x0 || y1 <= y0) return;
  const area: MapRect = { x: x0 / C, y: y0 / C, w: (x1 - x0) / C, h: (y1 - y0) / C };

  paintTerrain(ctx, m, C, x0, y0, x1, y1, opts.blendEdges !== false);

  ctx.save();
  ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();

  // strokes reach a few pixels past their square: include one square around the rectangle
  paintStrokes(ctx, m, C,
    clamp(Math.floor(area.x) - 1, 0, m.w), clamp(Math.floor(area.y) - 1, 0, m.h),
    clamp(Math.ceil(area.x + area.w) + 1, 0, m.w), clamp(Math.ceil(area.y + area.h) + 1, 0, m.h));
  opts.overTerrain?.(ctx, x0, y0, x1, y1);

  const objs = drawableObjects(m.spec).filter((o) => intersects(objectBounds(o, C), area));
  paintObjects(ctx, objs, C, m.seed, opts.lights);

  if (opts.grid !== false) {
    // One 48 px pixel wide, on whole device pixels: centred half its width past the square's edge.
    const S = pixelScale(C), half = S / 2;
    ctx.strokeStyle = "rgba(20,24,16,0.22)"; ctx.lineWidth = S; ctx.beginPath();
    for (let gx = Math.floor(area.x); gx <= Math.min(m.w, Math.ceil(area.x + area.w)); gx++) { ctx.moveTo(gx * C + half, y0); ctx.lineTo(gx * C + half, y1); }
    for (let gy = Math.floor(area.y); gy <= Math.min(m.h, Math.ceil(area.y + area.h)); gy++) { ctx.moveTo(x0, gy * C + half); ctx.lineTo(x1, gy * C + half); }
    ctx.stroke();
  }
  if (opts.vignette !== false) {
    const vg = ctx.createRadialGradient(PW / 2, PH / 2, Math.min(PW, PH) * 0.45, PW / 2, PH / 2, Math.max(PW, PH) * 0.75);
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,0.35)");
    ctx.fillStyle = vg; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  ctx.restore();
};

/** The same prepared terrain with another object list (an object moved, was added or a light switched). */
export const withObjects = (m: PreparedMap, objects: ReadonlyArray<PaintObject>): PreparedMap => ({ ...m, spec: { ...m.spec, objects } });

/**
 * Paint the whole map at (0, 0). The canvas should be mapPixelSize(spec, cell) big. Returns the prepared map so
 * later dirty-rect repaints can reuse it: withObjects() when only objects change, prepareMap() again when terrain or
 * painted squares change.
 */
export const paintMap = (ctx: PaintContext, spec: PaintSpec, opts: PaintOptions & { paint?: PaintedTerrain } = {}): PreparedMap => {
  const m = prepareMap(spec, opts.paint);
  paintMapRect(ctx, m, { x: 0, y: 0, w: m.w, h: m.h }, opts);
  return m;
};
