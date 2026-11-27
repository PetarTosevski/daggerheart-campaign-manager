// Area textures on a Classic map (RB19, answer E6 "Classic maps allow textured areas", dcm-6p93).
//
// The Classic painter (painter.ts) draws terrain by its class only. An area that carries a texture ref (built-in or
// uploaded) draws that texture over its own squares, composited exactly as the sprite painter composites an area
// texture (sprites/terrain.ts: world-space tiles, seeded rotation, noisy feathered edges, the wall rim), then the
// Classic objects, grid and vignette on top. Nothing else changes: other squares keep their Classic pixels (no
// setting textures, no texture cells), and a map with no textured area paints exactly as before (no hook is passed).
//
// The textures are plain data (`ClassicTextures`: the resolved art per area and the loaded tile pixels by URL), so the
// paint worker (paint-worker.ts) gets them in its job and paints the same pixels as the main thread. The page loads
// the pixels with the sprite loader (`loadClassicTextures(arts, spriteImages(), cell)`); a texture still loading draws
// the area's Classic terrain until it arrives.

import { DEFAULT_CELL, paintMap, prepareMap, type PaintContext, type PaintOptions, type PreparedMap } from "./painter";
import { areaHits, isTerrain, paintKey, type PaintSpec, type PaintedTerrain } from "./raster";
import { TEXTURE_SQUARES } from "../sprite-packs/catalog/index";
import type { SpriteArt } from "./sprites/loader";
import { refTextureArt, type TextureArt, type UploadedSprites } from "./sprites/resolve";
import { compositeTextures, loadTiles, sourceEdges, type SpritePaintArea, type TexturePlan } from "./sprites/terrain";

/** Per layout area (same order): the texture it draws, or null (none, broken ref, not a texture). */
export type AreaTextureArts = ReadonlyArray<TextureArt | null>;

/** What the Classic painter needs to draw area textures. Structured-cloneable (the paint worker gets it). */
export interface ClassicTextures {
  readonly arts: AreaTextureArts;
  /** Tile pixels (RGBA, textureTileSize(cell) square) by URL; a URL without pixels draws its area Classic. */
  readonly tiles: Readonly<Record<string, Uint8ClampedArray>>;
}

/** A prepared Classic map's texture plan, reused across dirty-rect repaints. */
export interface TexturedPrepared {
  readonly plan: TexturePlan;
  readonly textures: ClassicTextures;
}

/** Pixels per side of one texture tile at `cell` pixels per square (the sprite painter's tile). */
export const textureTileSize = (cell: number): number => Math.max(1, Math.round(TEXTURE_SQUARES * cell));

/** Each area's texture art, or null when no area of the layout draws a texture (then the map paints as before). */
export function areaTextureArts(areas: ReadonlyArray<SpritePaintArea> | undefined, uploaded: UploadedSprites): AreaTextureArts | null {
  const arts = (areas ?? []).map((a) => (a && isTerrain(a.terrain) && a.texture ? refTextureArt(a.texture, uploaded) : null));
  return arts.some((a) => a !== null) ? arts : null;
}

/** The distinct texture URLs of the areas. */
export function textureUrls(arts: AreaTextureArts): string[] {
  return [...new Set(arts.flatMap((a) => (a ? [a.url] : [])))];
}

/** The textures with the tile pixels `art` has loaded at `cell` (asking starts the loads of the others). */
export function loadClassicTextures(arts: AreaTextureArts, art: Pick<SpriteArt, "texture">, cell: number): ClassicTextures {
  const size = textureTileSize(cell);
  const tiles: Record<string, Uint8ClampedArray> = {};
  for (const url of textureUrls(arts)) {
    const data = art.texture(url, size);
    if (data) tiles[url] = data;
  }
  return { arts, tiles };
}

/**
 * Which fine cell draws which area texture, as the sprite painter plans an area texture (planTextures): the last area
 * that covers the cell, only where its terrain is the cell's terrain and no hand-painted terrain covers the square.
 * Every other cell is source 0 (its Classic pixels).
 */
export function planAreaTextures(prepared: PreparedMap, arts: AreaTextureArts, paint: PaintedTerrain | undefined): TexturePlan {
  const { w, h, fine } = prepared;
  const areas = (prepared.spec.areas ?? []) as ReadonlyArray<SpritePaintArea>;
  const ff = w > 0 ? Math.round((fine[0]?.length ?? 0) / w) || 1 : 1;
  const fw = w * ff, fh = h * ff;
  const cells = new Uint16Array(fw * fh);
  const sources: { key: string; arts: readonly TextureArt[] }[] = [{ key: "", arts: [] }];
  const index = new Map<string, number>();
  const areaSource = areas.map((a, i) => {
    const art = arts[i];
    if (!a || !isTerrain(a.terrain) || !art) return 0;
    const known = index.get(art.url);
    if (known !== undefined) return known;
    const s = sources.push({ key: `e:${art.url}`, arts: [art] }) - 1;
    index.set(art.url, s);
    return s;
  });
  if (sources.length > 1) {
    const winner = new Int16Array(fw * fh).fill(-1);
    areas.forEach((a, i) => {
      if (!a || !isTerrain(a.terrain)) return;
      for (let y = 0; y < fh; y++) {
        const cy = (y + 0.5) / ff;
        for (let x = 0; x < fw; x++) if (areaHits(a, (x + 0.5) / ff, cy, w, h)) winner[y * fw + x] = i;
      }
    });
    for (let y = 0; y < fh; y++) {
      const row = fine[y]!;
      const sy = Math.floor(y / ff);
      for (let x = 0; x < fw; x++) {
        const a = winner[y * fw + x]!;
        if (a < 0 || areaSource[a]! === 0 || areas[a]!.terrain !== row[x]) continue;
        if (paint && isTerrain(paint[paintKey(Math.floor(x / ff), sy)])) continue;
        cells[y * fw + x] = areaSource[a]!;
      }
    }
  }
  return { ff, fw, fh, cells, sources, tedge: sourceEdges(cells, fw, fh) };
}

/** The texture plan of a prepared Classic map, or null when it has no textures. */
export function prepareTextures(prepared: PreparedMap, textures: ClassicTextures | undefined, paint: PaintedTerrain | undefined): TexturedPrepared | null {
  if (!textures || !textures.arts.some((a) => a !== null)) return null;
  return { plan: planAreaTextures(prepared, textures.arts, paint), textures };
}

const artOf = (tiles: ClassicTextures["tiles"]): SpriteArt => ({
  sprite: () => null,
  shadow: () => null,
  texture: (url) => tiles[url] ?? null,
});

/**
 * The Classic painter's options with the area textures composited over the terrain (PaintOptions.overTerrain). With
 * no textures the options come back unchanged, so the pixels are the Classic painter's.
 */
export function withTextures(opts: PaintOptions, prepared: PreparedMap, textured: TexturedPrepared | null): PaintOptions {
  if (textured === null) return opts;
  const { plan, textures } = textured;
  const overTerrain = (ctx: PaintContext, x0: number, y0: number, x1: number, y1: number) => {
    const cell = opts.cell ?? DEFAULT_CELL;
    const tiles = loadTiles(plan, artOf(textures.tiles), cell, prepared.seed);
    if (!tiles.some((t) => t.length > 0)) return;
    const img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
    if (compositeTextures(img.data, x0, y0, x1 - x0, y1 - y0, prepared, plan, tiles, cell)) ctx.putImageData(img, x0, y0);
  };
  return { ...opts, overTerrain };
}

/**
 * The whole Classic map with its area textures (paintMap when `textures` is absent). Returns the prepared map and its
 * texture plan for later dirty-rect repaints (paintMapRect(ctx, prepared, rect, withTextures(opts, prepared, textured))).
 */
export function paintTexturedMap(
  ctx: PaintContext,
  spec: PaintSpec,
  opts: PaintOptions & { paint?: PaintedTerrain; textures?: ClassicTextures },
): { prepared: PreparedMap; textured: TexturedPrepared | null } {
  const { textures, ...rest } = opts;
  if (!textures) return { prepared: paintMap(ctx, spec, rest), textured: null };
  const prepared = prepareMap(spec, rest.paint);
  const textured = prepareTextures(prepared, textures, rest.paint);
  paintMap(ctx, spec, withTextures(rest, prepared, textured));
  return { prepared, textured };
}
