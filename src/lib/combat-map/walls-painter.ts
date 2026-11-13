// Drawn walls on the map (plan map-editor, tracer ME7): ME1's wall runs (src/lib/domain/combat-map/walls.ts, stored by
// ME4 in combatMapWalls) painted over a Classic, Sprites or uploaded-image map.
//
// Pure TypeScript drawing into a given 2D context (PaintContext: a page canvas's or an OffscreenCanvas's), no React and
// no DOM lookups, so the phone app (ME12) and a worker can use it as well. Deterministic: the same runs and options
// always make the same calls. Vector only (no putImageData), drawn with an identity transform at `cell` pixels per
// square; every fixed pixel size is x pixelScale(cell) (HD1), so a canvas painted at cell 96 (render scale 2) is the
// 48 px picture, only sharper.
//
// What each kind looks like (the user's six kinds, ME1):
//   wall     a thick band in its style (stone, wood, cave, hedge; absent = dark rock like a painted wall square).
//   door     stone jambs at both ends of each segment and a plank leaf between them, as the door object (painter.ts).
//            Closed: the leaf fills the opening. Open: the leaf swung 90 degrees about the run's first point, to the
//            left as drawn, with its swing arc drawn faintly.
//   window   the band's frame with pale glass in it and a mullion at every point and segment middle.
//   secret   the GM's view (`kind: "secret"`, not revealed): the band drawn dashed, a violet line along it. Revealed:
//            a door. Players never get an unrevealed one (ME4 sends it as `kind: "wall"`), so they see a plain wall.
//   low      the band at about half its width, with a row of capstones along it.
//   oneway   the band with a pale strip along its open side and chevrons on that side pointing at it (sight passes
//            from there).
//
// Looks: "classic" is flat ink with a hard drop shadow (the Classic objects' shadow, 3 x 4 px); "sprites" adds a soft
// shadow along the sprites' light (sprites/shadows.ts SHADOW_DIR) and more surface detail (bricks, planks, leaves).
// Uploaded image maps use "classic" (clean lines over a picture).

import type { WallRun } from "../domain/combat-map/walls";
import { DEFAULT_CELL, pixelScale, type MapRect, type PaintContext } from "./painter";
import { rng } from "./raster";

/** A wall run as the map draws it: ME1's run plus ME4's optional `style`. */
export type PaintWall = WallRun & { readonly style?: string | null };

export type WallLook = "classic" | "sprites";

export interface WallPaintOptions {
  /** Pixels per square (default 48). */
  readonly cell?: number;
  /** Default "classic". */
  readonly look?: WallLook;
  /** The map point, in squares, at the context's pixel (0, 0) (an overlay canvas cropped to wallBounds). Default (0, 0). */
  readonly origin?: { readonly x: number; readonly y: number };
}

/** How far a run's drawing reaches past its points, in squares (half the band, shadow, one-way chevrons, jambs). */
export const WALL_MARGIN = 0.5;

/** Band width of a wall, in squares (about 10 px at 48 px squares). */
const BAND = 0.2;
/** A low wall's band, as a share of BAND. */
const LOW_SHARE = 0.55;
/** A door leaf's thickness, as a share of BAND; its jambs' side. */
const LEAF_SHARE = 0.62;
const JAMB_SHARE = 1.15;
/** Secret door dash and gap, in squares. */
const SECRET_DASH = [0.3, 0.14] as const;
/** Spacing of joints, capstones and chevrons along a run, in squares. */
const STEP = 0.5;
/** Sprites look: shadow length and blur, in squares (a tall sprite's, sprites/shadows.ts). */
const SOFT_SHADOW = { offset: 0.16, blur: 0.1, rgba: "rgba(12,18,10,0.42)" } as const;
/** Light direction of the Sprites shadows (sprites/shadows.ts SHADOW_DIR). */
const SHADOW_DIR = Math.SQRT1_2;

type Palette = { readonly fill: string; readonly edge: string; readonly detail: string; readonly lumps: number };

/** Colours per style; `lumps` > 0 draws the band as a row of blobs (cave rock, hedge bushes) of that extra size. */
const STYLES: Readonly<Record<string, Palette>> = {
  // The painted wall square's dark rock (raster.ts TERRAIN_PALETTE.wall) with a lighter rim.
  default: { fill: "#3a3532", edge: "#141210", detail: "rgba(255,240,220,0.16)", lumps: 0 },
  // Dressed stone, lighter than a stone floor (raster.ts TERRAIN_PALETTE.stone) so it stands out on one.
  stone: { fill: "#b0a99c", edge: "#2a2826", detail: "#6e695f", lumps: 0 },
  // The door object's planks.
  wood: { fill: "#8a5a2c", edge: "#2e1a0a", detail: "rgba(46,26,10,0.6)", lumps: 0 },
  // The rock object's greys.
  cave: { fill: "#5c5e62", edge: "#1e1f22", detail: "#8a8c90", lumps: 0.45 },
  // A dark green close to the Classic trees.
  hedge: { fill: "#3f6b2e", edge: "#1c3314", detail: "#6f9a45", lumps: 0.7 },
};

const LEAF = { fill: "#8a5a2c", edge: "#2e1a0a", seam: "rgba(46,26,10,0.6)", knob: "#d6b04a" } as const;
const JAMB = { fill: "#8f8b82", edge: "#2a2826" } as const;
const GLASS = "rgba(170,212,236,0.92)";
const GLINT = "rgba(255,255,255,0.75)";
const ONEWAY_STRIP = "rgba(214,236,255,0.92)";
const ONEWAY_CHEVRON = "#f0c060";
const SECRET_LINE = "rgba(206,160,255,0.95)";
const SWING = "rgba(240,226,190,0.55)";
const HARD_SHADOW = "rgba(0,0,0,0.3)";
const BEVEL = "rgba(255,248,230,0.22)";

type Pt = { readonly x: number; readonly y: number };
type Seg = { readonly a: Pt; readonly b: Pt; readonly len: number; readonly ux: number; readonly uy: number };
type Lump = { readonly x: number; readonly y: number; readonly r: number };

/** How a run is drawn: a band (wall-like kinds) or a door. */
type Shape = {
  readonly run: PaintWall;
  readonly role: "band" | "door";
  readonly kind: "wall" | "window" | "secret" | "low" | "oneway" | "door";
  readonly pts: readonly Pt[];
  readonly segs: readonly Seg[];
  readonly pal: Palette;
  readonly styled: boolean;
  /** Band width in pixels. */
  readonly width: number;
  readonly lumps: readonly Lump[];
  readonly dashed: boolean;
};

const palette = (style: string | null | undefined): { pal: Palette; styled: boolean } =>
  style != null && style in STYLES && style !== "default" ? { pal: STYLES[style]!, styled: true } : { pal: STYLES.default!, styled: false };

/** The kind a run is drawn as: a revealed secret door is a door; an unknown kind is not drawn. */
const drawnKind = (run: PaintWall): Shape["kind"] | null => {
  switch (run.kind) {
    case "wall": case "window": case "low": case "oneway": case "door":
      return run.kind as Shape["kind"];
    case "secret":
      return run.revealed === true ? "door" : "secret";
    default:
      return null;
  }
};

/** The run's valid points in pixels and its non-zero segments. */
const geometry = (run: PaintWall, C: number, ox: number, oy: number): { pts: Pt[]; segs: Seg[] } => {
  const pts: Pt[] = [];
  for (const p of run.points) {
    const x = p[0], y = p[1];
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    const q = { x: (x - ox) * C, y: (y - oy) * C };
    const last = pts[pts.length - 1];
    if (last === undefined || last.x !== q.x || last.y !== q.y) pts.push(q);
  }
  const segs: Seg[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segs.push({ a, b, len, ux: (b.x - a.x) / len, uy: (b.y - a.y) / len });
  }
  return { pts, segs };
};

/** A seed from the run's points, so a run's blobs stay put however the list is ordered. */
const runSeed = (run: PaintWall): number => {
  let h = 17;
  for (const p of run.points) h = (Math.imul(h, 31) + Math.round((p[0] ?? 0) * 97 + (p[1] ?? 0) * 131)) | 0;
  return h;
};

/** Blobs along the band (cave, hedge): about three per square, radius half the band plus up to `extra` of it. */
const lumpsOf = (segs: readonly Seg[], width: number, extra: number, C: number, seed: number): Lump[] => {
  if (extra <= 0) return [];
  const rnd = rng(seed);
  const out: Lump[] = [];
  const step = 0.3 * C;
  for (const s of segs) {
    const n = Math.max(1, Math.round(s.len / step));
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * s.len;
      const r = (width / 2) * (1 + extra * rnd());
      const off = (rnd() - 0.5) * width * 0.3;
      out.push({ x: s.a.x + s.ux * t - s.uy * off, y: s.a.y + s.uy * t + s.ux * off, r });
    }
  }
  return out;
};

const shapeOf = (run: PaintWall, C: number, ox: number, oy: number): Shape | null => {
  const kind = drawnKind(run);
  if (kind === null) return null;
  const { pts, segs } = geometry(run, C, ox, oy);
  if (segs.length === 0) return null;
  const { pal, styled } = palette(run.style);
  const band = BAND * C;
  const width = kind === "low" ? band * LOW_SHARE : band;
  const dashed = kind === "secret";
  const lumps = kind === "door" || kind === "window" || dashed ? [] : lumpsOf(segs, width, pal.lumps, C, runSeed(run));
  return { run, role: kind === "door" ? "door" : "band", kind, pts, segs, pal, styled, width, lumps, dashed };
};

// ---------------------------------------------------------------------------------------------------- primitives

const polyline = (ctx: PaintContext, pts: readonly Pt[]) => {
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
};

const line = (ctx: PaintContext, x0: number, y0: number, x1: number, y1: number) => {
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
};

/** A rectangle along direction (ux, uy): from `a` for `len` pixels, `w` wide, centred on the line. */
const bar = (ctx: PaintContext, ax: number, ay: number, ux: number, uy: number, len: number, w: number) => {
  const nx = -uy * (w / 2), ny = ux * (w / 2);
  const bx = ax + ux * len, by = ay + uy * len;
  ctx.beginPath();
  ctx.moveTo(ax + nx, ay + ny); ctx.lineTo(bx + nx, by + ny); ctx.lineTo(bx - nx, by - ny); ctx.lineTo(ax - nx, ay - ny);
  ctx.closePath();
};

/** Positions along a segment every `step` pixels, half a step in from its start. */
const along = (s: Seg, step: number): number[] => {
  const out: number[] = [];
  for (let t = step / 2; t < s.len; t += step) out.push(t);
  return out;
};

/** The band's outline (or fill) at `extra` pixels wider than the band: the run stroked, then its blobs. */
const bandPath = (ctx: PaintContext, sh: Shape, colour: string, extra: number, C: number) => {
  ctx.strokeStyle = colour; ctx.fillStyle = colour;
  ctx.lineWidth = sh.width + extra * 2;
  ctx.lineCap = sh.kind === "window" ? "butt" : "round";
  ctx.lineJoin = "round";
  if (sh.dashed) ctx.setLineDash([SECRET_DASH[0] * C, SECRET_DASH[1] * C]);
  polyline(ctx, sh.pts); ctx.stroke();
  if (sh.dashed) ctx.setLineDash([]);
  for (const l of sh.lumps) { ctx.beginPath(); ctx.arc(l.x, l.y, l.r + extra, 0, Math.PI * 2); ctx.fill(); }
};

/** A door's leaf on segment `s`: closed along it, open swung 90 degrees about `s.a` to the left as drawn. */
const leafOf = (s: Seg, open: boolean): { ux: number; uy: number } => (open ? { ux: s.uy, uy: -s.ux } : { ux: s.ux, uy: s.uy });

// ---------------------------------------------------------------------------------------------------- passes

const outlineWidth = (S: number) => 1.6 * S;

/** Shadows of every band and door leaf: a hard 3 x 4 px drop (classic) or a soft one along the light (sprites). */
const paintShadows = (ctx: PaintContext, shapes: readonly Shape[], look: WallLook, C: number, S: number) => {
  ctx.save();
  let dx: number, dy: number;
  if (look === "sprites") {
    // The canvas shadow of a shape drawn far off the picture, so only its blurred shadow lands (as sprites/shadows.ts).
    const shift = 4096 * S;
    const len = SOFT_SHADOW.offset * C;
    ctx.shadowColor = SOFT_SHADOW.rgba; ctx.shadowBlur = SOFT_SHADOW.blur * C;
    ctx.shadowOffsetX = shift + SHADOW_DIR * len; ctx.shadowOffsetY = SHADOW_DIR * len;
    dx = -shift; dy = 0;
  } else {
    dx = 3 * S; dy = 4 * S;
  }
  const colour = look === "sprites" ? "#000" : HARD_SHADOW;
  ctx.translate(dx, dy);
  for (const sh of shapes) {
    if (sh.role === "band") { bandPath(ctx, sh, colour, outlineWidth(S), C); continue; }
    ctx.fillStyle = colour;
    for (const s of sh.segs) {
      const leaf = leafOf(s, sh.run.open === true);
      bar(ctx, s.a.x, s.a.y, leaf.ux, leaf.uy, s.len, sh.width * LEAF_SHARE);
      ctx.fill();
    }
  }
  ctx.restore();
};

/**
 * Sprites look: a light bevel on the band's lit (upper left) edge, so it reads as raised. Not on glass, dashed
 * secret doors or blobby bands (cave, hedge: their own highlights).
 */
const paintBevel = (ctx: PaintContext, sh: Shape) => {
  if (sh.kind === "window" || sh.dashed || sh.lumps.length > 0) return;
  const o = sh.width * 0.2;
  ctx.save();
  ctx.translate(-o, -o);
  ctx.strokeStyle = BEVEL; ctx.lineWidth = sh.width * 0.3; ctx.lineCap = "round"; ctx.lineJoin = "round";
  polyline(ctx, sh.pts); ctx.stroke();
  ctx.restore();
};

/** Surface detail of a band in its style (joints, planks, rock and leaf highlights). */
const paintStyleDetail = (ctx: PaintContext, sh: Shape, look: WallLook, C: number, S: number) => {
  const style = sh.styled ? (sh.run.style as string) : "default";
  const half = sh.width / 2;
  ctx.strokeStyle = sh.pal.detail; ctx.fillStyle = sh.pal.detail; ctx.lineWidth = 1.2 * S; ctx.lineCap = "butt";
  switch (style) {
    case "stone":
      for (const s of sh.segs) {
        for (const [i, t] of along(s, STEP * C).entries()) {
          const x = s.a.x + s.ux * t, y = s.a.y + s.uy * t;
          if (look === "sprites") {
            // Bricks: joints on alternate halves, a quarter step apart, and the course line along the middle.
            const o = i % 2 === 0 ? 0 : (STEP * C) / 4;
            line(ctx, x + s.ux * o, y + s.uy * o, x + s.ux * o - s.uy * half, y + s.uy * o + s.ux * half);
            line(ctx, x - s.ux * o, y - s.uy * o, x - s.ux * o + s.uy * half, y - s.uy * o - s.ux * half);
          } else {
            line(ctx, x - s.uy * half, y + s.ux * half, x + s.uy * half, y - s.ux * half);
          }
        }
        if (look === "sprites") line(ctx, s.a.x, s.a.y, s.b.x, s.b.y);
      }
      break;
    case "wood":
      for (const s of sh.segs) {
        const offs = look === "sprites" ? [-half / 3, half / 3] : [0];
        for (const o of offs) line(ctx, s.a.x - s.uy * o, s.a.y + s.ux * o, s.b.x - s.uy * o, s.b.y + s.ux * o);
        if (look === "sprites") {
          for (const t of along(s, 2 * STEP * C)) {
            const x = s.a.x + s.ux * t, y = s.a.y + s.uy * t;
            line(ctx, x - s.uy * half, y + s.ux * half, x + s.uy * half, y - s.ux * half);
          }
        }
      }
      break;
    case "cave":
      if (look === "sprites") {
        for (const l of sh.lumps) { ctx.beginPath(); ctx.arc(l.x - l.r * 0.3, l.y - l.r * 0.3, l.r * 0.35, 0, Math.PI * 2); ctx.fill(); }
      }
      break;
    case "hedge":
      for (const l of sh.lumps) {
        ctx.beginPath();
        if (look === "sprites") ctx.arc(l.x, l.y, l.r * 0.6, Math.PI * 1.1, Math.PI * 1.7);
        else ctx.arc(l.x - l.r * 0.25, l.y - l.r * 0.25, l.r * 0.22, 0, Math.PI * 2);
        if (look === "sprites") ctx.stroke(); else ctx.fill();
      }
      break;
    default:
      // A faint ridge along dark rock (sprites only; Classic stays flat ink).
      if (look === "sprites" && sh.kind !== "window") {
        ctx.lineWidth = Math.max(S, sh.width * 0.18); ctx.lineCap = "round"; ctx.lineJoin = "round";
        polyline(ctx, sh.pts); ctx.stroke();
      }
      break;
  }
};

/** What marks the kind on top of the band: glass, capstones, the one-way side, the secret line. */
const paintKindGlyph = (ctx: PaintContext, sh: Shape, look: WallLook, C: number, S: number) => {
  const half = sh.width / 2;
  switch (sh.kind) {
    case "window": {
      ctx.strokeStyle = GLASS; ctx.lineWidth = sh.width * 0.5; ctx.lineCap = "butt"; ctx.lineJoin = "miter";
      polyline(ctx, sh.pts); ctx.stroke();
      if (look === "sprites") {
        ctx.strokeStyle = GLINT; ctx.lineWidth = S;
        for (const s of sh.segs) {
          const t = s.len * 0.3, x = s.a.x + s.ux * t, y = s.a.y + s.uy * t, g = Math.min(s.len * 0.2, 0.25 * C);
          line(ctx, x, y, x + s.ux * g, y + s.uy * g);
        }
      }
      // Mullions: at every point and in the middle of every segment.
      ctx.strokeStyle = sh.pal.edge; ctx.lineWidth = outlineWidth(S);
      const tick = (x: number, y: number, ux: number, uy: number) => line(ctx, x - uy * half, y + ux * half, x + uy * half, y - ux * half);
      for (const s of sh.segs) {
        tick(s.a.x, s.a.y, s.ux, s.uy);
        tick(s.a.x + (s.ux * s.len) / 2, s.a.y + (s.uy * s.len) / 2, s.ux, s.uy);
      }
      const last = sh.segs[sh.segs.length - 1]!;
      tick(last.b.x, last.b.y, last.ux, last.uy);
      break;
    }
    case "low": {
      // Capstones: a row of small stones along the top of the low wall.
      ctx.fillStyle = sh.pal.edge;
      for (const s of sh.segs) {
        for (const t of along(s, (STEP * C) / 2)) {
          ctx.beginPath(); ctx.arc(s.a.x + s.ux * t, s.a.y + s.uy * t, Math.max(S, sh.width * 0.22), 0, Math.PI * 2); ctx.fill();
        }
      }
      break;
    }
    case "oneway": {
      // The open side (ME1: left as drawn on screen unless side is "right"): a pale strip and chevrons pointing at the wall.
      const sign = sh.run.side === "right" ? -1 : 1;
      const strip = Math.max(2 * S, sh.width * 0.24);
      const reach = half + outlineWidth(S);
      for (const s of sh.segs) {
        const nx = s.uy * sign, ny = -s.ux * sign;
        const o = half - strip / 2;
        ctx.strokeStyle = ONEWAY_STRIP; ctx.lineWidth = strip; ctx.lineCap = "butt";
        line(ctx, s.a.x + nx * o, s.a.y + ny * o, s.b.x + nx * o, s.b.y + ny * o);
        for (const t of along(s, STEP * C)) {
          const x = s.a.x + s.ux * t, y = s.a.y + s.uy * t;
          const tip = reach + 0.04 * C, arm = reach + 0.16 * C, w = 0.08 * C;
          const path = () => {
            ctx.beginPath();
            ctx.moveTo(x + nx * arm - s.ux * w, y + ny * arm - s.uy * w);
            ctx.lineTo(x + nx * tip, y + ny * tip);
            ctx.lineTo(x + nx * arm + s.ux * w, y + ny * arm + s.uy * w);
            ctx.stroke();
          };
          ctx.lineCap = "round"; ctx.lineJoin = "round";
          ctx.strokeStyle = sh.pal.edge; ctx.lineWidth = 3.2 * S; path();
          ctx.strokeStyle = ONEWAY_CHEVRON; ctx.lineWidth = 1.6 * S; path();
        }
      }
      break;
    }
    case "secret": {
      // GM only: the dashed band plus a solid violet line, so the run reads as one secret door.
      ctx.strokeStyle = SECRET_LINE; ctx.lineWidth = 1.6 * S; ctx.lineCap = "round"; ctx.lineJoin = "round";
      polyline(ctx, sh.pts); ctx.stroke();
      break;
    }
    default:
      break;
  }
};

/** A door run (or a revealed secret door): per segment a plank leaf and two jambs, as the door object. */
const paintDoorRun = (ctx: PaintContext, sh: Shape, S: number) => {
  const open = sh.run.open === true;
  const t = sh.width * LEAF_SHARE;
  const j = sh.width * JAMB_SHARE;
  const jamb = sh.styled ? { fill: sh.pal.fill, edge: sh.pal.edge } : JAMB;
  for (const s of sh.segs) {
    if (open) {
      const a0 = Math.atan2(s.uy, s.ux);
      ctx.strokeStyle = SWING; ctx.lineWidth = 1.4 * S; ctx.setLineDash([4 * S, 4 * S]);
      ctx.beginPath(); ctx.arc(s.a.x, s.a.y, s.len, a0 - Math.PI / 2, a0); ctx.stroke(); ctx.setLineDash([]);
    }
    const leaf = leafOf(s, open);
    ctx.fillStyle = LEAF.fill; ctx.strokeStyle = LEAF.edge; ctx.lineWidth = 2 * S; ctx.lineJoin = "miter";
    bar(ctx, s.a.x, s.a.y, leaf.ux, leaf.uy, s.len, t); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = LEAF.seam; ctx.lineWidth = S; ctx.lineCap = "butt";
    for (let k = 1; k < 4; k++) {
      const x = s.a.x + leaf.ux * ((k * s.len) / 4), y = s.a.y + leaf.uy * ((k * s.len) / 4);
      line(ctx, x - leaf.uy * (t / 2), y + leaf.ux * (t / 2), x + leaf.uy * (t / 2), y - leaf.ux * (t / 2));
    }
    ctx.fillStyle = LEAF.knob;
    ctx.beginPath(); ctx.arc(s.a.x + leaf.ux * s.len * 0.86, s.a.y + leaf.uy * s.len * 0.86, Math.max(1.5 * S, t * 0.22), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = jamb.fill; ctx.strokeStyle = jamb.edge; ctx.lineWidth = outlineWidth(S);
    for (const p of [s.a, s.b]) {
      bar(ctx, p.x - (s.ux * j) / 2, p.y - (s.uy * j) / 2, s.ux, s.uy, j, j); ctx.fill(); ctx.stroke();
    }
  }
};

// ---------------------------------------------------------------------------------------------------- entry points

/**
 * The squares the runs' drawing covers (points, WALL_MARGIN around them, an open door's swung leaf), snapped outwards
 * to whole squares, or null when nothing is drawn. Clip it to the map for an overlay canvas.
 */
export const wallBounds = (walls: readonly PaintWall[]): MapRect | null => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const take = (x: number, y: number, r: number) => {
    x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r);
  };
  for (const run of walls) {
    const sh = shapeOf(run, 1, 0, 0);
    if (sh === null) continue;
    for (const p of sh.pts) take(p.x, p.y, WALL_MARGIN);
    // An open door's leaf (and swing arc) reaches its segment's length from the hinge.
    if (sh.role === "door" && run.open === true) for (const s of sh.segs) take(s.a.x, s.a.y, s.len + WALL_MARGIN);
  }
  if (x0 === Infinity) return null;
  const x = Math.floor(x0), y = Math.floor(y0);
  return { x, y, w: Math.ceil(x1) - x, h: Math.ceil(y1) - y };
};

/**
 * Paints the runs: every shadow, then every band's outline and fill (so runs meeting at a corner join without a seam),
 * its style detail and kind glyph, and the doors on top. Unknown kinds and runs with fewer than two distinct points
 * are skipped. Leaves the context's state as it found it.
 */
export const paintWalls = (ctx: PaintContext, walls: readonly PaintWall[], opts: WallPaintOptions = {}): void => {
  const C = opts.cell ?? DEFAULT_CELL;
  const S = pixelScale(C);
  const look = opts.look ?? "classic";
  const ox = opts.origin?.x ?? 0, oy = opts.origin?.y ?? 0;
  const shapes: Shape[] = [];
  for (const run of walls) {
    const sh = shapeOf(run, C, ox, oy);
    if (sh !== null) shapes.push(sh);
  }
  if (shapes.length === 0) return;
  const bands = shapes.filter((sh) => sh.role === "band");
  ctx.save();
  paintShadows(ctx, shapes, look, C, S);
  for (const sh of bands) bandPath(ctx, sh, sh.pal.edge, outlineWidth(S), C);
  for (const sh of bands) bandPath(ctx, sh, sh.pal.fill, 0, C);
  if (look === "sprites") for (const sh of bands) paintBevel(ctx, sh);
  for (const sh of bands) {
    paintStyleDetail(ctx, sh, look, C, S);
    paintKindGlyph(ctx, sh, look, C, S);
  }
  for (const sh of shapes) if (sh.role === "door") paintDoorRun(ctx, sh, S);
  ctx.restore();
};
