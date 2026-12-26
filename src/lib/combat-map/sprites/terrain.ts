// Sprite painter terrain (sprite packs P6, D6): pack textures tiled in world space over the Classic terrain.
//
// - Which texture: a texture cell (layer "texture") wins, then the texture of the area that painted the square, then
//   the textures of the square's Classic terrain class in the setting and in common (resolve.ts). A class with
//   several textures mixes them by a seeded low-frequency noise mask, with soft transitions.
// - Tiling: one swatch covers TEXTURE_SQUARES x TEXTURE_SQUARES squares, sampled at world coordinates, so tiles line
//   up across the whole map and every repaint of a rectangle gives the same pixels. Rotatable textures get a seeded
//   rotation / flip per tile, cross-faded with their neighbours' orientation near the tile edges, so the seams of
//   rotated tiles do not show. A faint low-frequency brightness variation hides the repeat of single textures.
// - Boundaries: the noisy edge displacement of the Classic painter (same noise, so textured and Classic edges agree)
//   plus a feather of about 0.35 square (nine jittered taps). Terrains without a texture (wall, void, ... when the packs have
//   none) keep the Classic pixels already painted underneath and are feathered the same way. Texture-to-texture
//   boundaries inside one terrain class (a painted moss patch on grass, an area texture on its own class) get the same
//   noisy, feathered edge (followups-8 I4, dcm-bxp.85); only class edges get the wall rim.

import { terrainGlows } from "../../domain/combat-map/light";
import type { PreparedMap } from "../painter";
import { areaHits, isTerrain, paintKey, rasterize, type PaintSpec, type PaintedTerrain, type TerrainId } from "../raster";
import { BUILTIN_LOOKUP, builtinSpriteUrl } from "../../sprite-packs/builtin/index";
import { catalogEntries } from "../../sprite-packs/catalog/index";
import { textureCandidates } from "../../sprite-packs/mapping";
import { COMMON_FOLDER } from "../../sprite-packs/settings";
import type { SpriteRef } from "../../sprite-packs/traits";
import { mixWinner, sourceEdges, type SpritePaintArea, type TexturePlan, type TextureSource } from "./composite";
import { refTextureArt, terrainTextures, type TextureArt, type UploadedSprites } from "./resolve";

export * from "./composite";

// ------------------------------------------------------------------------------------------- glowing terrain (F6)
// A texture whose light trait is not none glows (followups-5 F6, dcm-bxp.91): the painter lifts its pixels a little,
// and vision lights each square it covers as a faint glow. Squares without a texture glow when their Classic terrain
// does (lava). Pure, so the server (convex/lib/combatVision.ts) and the browser decide the same squares.

let builtinGlowUrls: ReadonlySet<string> | undefined;

/**
 * The URLs of the built-in glowing textures (catalog light not none, with a file in the pack). Built on first use
 * (dcm-uh6r), so a Convex function that loads the vision engine without painting pays nothing for it.
 */
function glowUrls(): ReadonlySet<string> {
  builtinGlowUrls ??= new Set(
    catalogEntries().flatMap((e) => {
      if (e.category !== "texture" || e.light === "none") return [];
      const art = BUILTIN_LOOKUP.get(e.key)?.art;
      return art ? [builtinSpriteUrl(art)] : [];
    }),
  );
  return builtinGlowUrls;
}

/** The uploaded-sprite fields glow reads: the client's `UploadedSprite` and the server's row both have them. */
export type GlowUpload = { readonly category: string; readonly light: string; readonly url?: string | null };
export type GlowUploads = ReadonlyMap<string, GlowUpload>;

/** Whether an explicit texture ref glows; null when it is not a drawable texture (the square then falls back). */
function refGlows(ref: SpriteRef, uploaded: GlowUploads): boolean | null {
  if ("builtin" in ref) {
    const found = BUILTIN_LOOKUP.get(ref.builtin);
    if (!found || !found.art || found.entry.category !== "texture") return null;
    return found.entry.light !== "none";
  }
  const row = uploaded.get(ref.uploaded);
  if (!row || row.category !== "texture" || row.url === null) return null;
  return row.light !== "none";
}

/** Glow per texture of a terrain class's mix, in `terrainTextures` order (the setting's, then common's). */
function mappedGlows(terrain: TerrainId, setting: string): boolean[] {
  const out: boolean[] = [];
  const seen = new Set<string>();
  for (const folder of [setting || COMMON_FOLDER, COMMON_FOLDER]) {
    for (const entry of textureCandidates(terrain, folder)) {
      if (seen.has(entry.key)) continue;
      seen.add(entry.key);
      if (BUILTIN_LOOKUP.get(entry.key)?.art) out.push(entry.light !== "none");
    }
  }
  return out;
}

/**
 * The squares of a Sprites map that glow (F6), as "x,y" keys, decided at each square's centre the way the painter
 * draws it: a texture cell, else the texture of the area that painted the square, else the mix of its terrain class
 * in the setting (the variant drawn at the centre), else the Classic terrain (lava glows). Vision's `prepareMap` takes
 * the result as `glow`.
 */
export function glowingSquares(
  spec: Pick<PaintSpec, "w" | "h" | "seed" | "base"> & { readonly areas?: ReadonlyArray<SpritePaintArea> },
  paint: PaintedTerrain | undefined,
  textures: Readonly<Record<string, SpriteRef>> | undefined,
  setting: string,
  uploaded: GlowUploads,
): string[] {
  const w = Math.max(0, Math.floor(spec.w)), h = Math.max(0, Math.floor(spec.h));
  const seed = (spec.seed || 1) | 0;
  const grid = rasterize({ w, h, base: spec.base, areas: spec.areas }, 1, paint);
  const areas = spec.areas ?? [];
  const areaGlow = areas.map((a) => (a && isTerrain(a.terrain) && a.texture ? refGlows(a.texture, uploaded) : null));
  const anyAreaTexture = areaGlow.some((g) => g !== null);
  const mapped = new Map<TerrainId, boolean[]>();
  const out: string[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const key = paintKey(x, y);
      const t = grid[y]![x]!;
      const cell = textures?.[key];
      let glow = cell ? refGlows(cell, uploaded) : null;
      if (glow === null && anyAreaTexture && !(paint && isTerrain(paint[key]))) {
        for (let i = areas.length - 1; i >= 0; i--) {
          const a = areas[i];
          if (!a || !isTerrain(a.terrain) || !areaHits(a, x + 0.5, y + 0.5, w, h)) continue;
          if (a.terrain === t && areaGlow[i] !== null) glow = areaGlow[i]!;
          break;
        }
      }
      if (glow === null) {
        let list = mapped.get(t);
        if (!list) mapped.set(t, (list = mappedGlows(t, setting)));
        if (list.length === 0) glow = terrainGlows(t);
        else if (!list.some(Boolean)) glow = false;
        else glow = list.length === 1 ? list[0]! : list[mixWinner(list.length, x + 0.5, y + 0.5, seed)]!;
      }
      if (glow) out.push(key);
    }
  return out;
}

// ------------------------------------------------------------------------------------------------------- planning

/**
 * Which texture every fine cell draws. `prepared` is the Classic preparation of the same layout (its fine terrain
 * grid); `textures` the hand-painted texture cells by square key.
 */
export function planTextures(
  prepared: PreparedMap,
  areas: ReadonlyArray<SpritePaintArea>,
  paint: PaintedTerrain | undefined,
  textures: Readonly<Record<string, SpriteRef>> | undefined,
  setting: string,
  uploaded: UploadedSprites,
): TexturePlan {
  const { w, h, fine } = prepared;
  const ff = w > 0 ? Math.round((fine[0]?.length ?? 0) / w) || 1 : 1;
  const fw = w * ff, fh = h * ff;
  const cells = new Uint16Array(fw * fh);
  const sources: TextureSource[] = [{ key: "", arts: [] }];
  const index = new Map<string, number>();
  const sourceOf = (key: string, make: () => readonly TextureArt[]): number => {
    const known = index.get(key);
    if (known !== undefined) return known;
    const arts = make();
    const i = arts.length === 0 ? 0 : sources.push({ key, arts }) - 1;
    index.set(key, i);
    return i;
  };
  const explicit = (ref: SpriteRef): number => {
    const art = refTextureArt(ref, uploaded);
    return art ? sourceOf(`e:${art.url}`, () => [art]) : -1;
  };
  const mapped = (t: TerrainId) => sourceOf(`m:${t}`, () => terrainTextures(t, setting));

  // The area that painted each fine cell, only needed when some area carries a texture.
  const areaTex = areas.map((a) => (a && isTerrain(a.terrain) && a.texture ? explicit(a.texture) : -1));
  let winner: Int16Array | null = null;
  if (areaTex.some((s) => s > 0)) {
    winner = new Int16Array(fw * fh).fill(-1);
    areas.forEach((a, i) => {
      if (!a || !isTerrain(a.terrain)) return;
      for (let y = 0; y < fh; y++) {
        const cy = (y + 0.5) / ff;
        for (let x = 0; x < fw; x++) if (areaHits(a, (x + 0.5) / ff, cy, w, h)) winner![y * fw + x] = i;
      }
    });
  }
  const cellTex = new Map<string, number>();
  for (const key of Object.keys(textures ?? {})) {
    const s = explicit(textures![key]!);
    if (s > 0) cellTex.set(key, s);
  }

  for (let y = 0; y < fh; y++) {
    const row = fine[y]!;
    const sy = Math.floor(y / ff);
    for (let x = 0; x < fw; x++) {
      const sx = Math.floor(x / ff);
      const key = paintKey(sx, sy);
      const t = row[x]!;
      let s = cellTex.get(key) ?? -1;
      if (s < 0 && winner && !(paint && isTerrain(paint[key]))) {
        const a = winner[y * fw + x]!;
        if (a >= 0 && areaTex[a]! > 0 && areas[a]!.terrain === t) s = areaTex[a]!;
      }
      cells[y * fw + x] = s > 0 ? s : mapped(t);
    }
  }
  const tedge = sourceEdges(cells, fw, fh);
  // F6: the glowing textures among the sources (built-in by catalog light, uploaded by the row's light).
  const glow = new Set<string>();
  for (const s of sources) for (const a of s.arts) if (glowUrls().has(a.url)) glow.add(a.url);
  for (const row of uploaded.values()) if (row.category === "texture" && row.light !== "none" && row.url !== null) glow.add(row.url);
  return glow.size === 0 ? { ff, fw, fh, cells, sources, tedge } : { ff, fw, fh, cells, sources, tedge, glow };
}
