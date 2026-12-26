// Area textures on a Classic map (RB19), resolved from their refs: which art each area draws. This half reads the
// built-in packs (sprites/resolve.ts); the painting itself, which needs only the resolved art, is classic-texture-core.ts.

import type { AreaTextureArts } from "./classic-texture-core";
import { isTerrain } from "./raster";
import type { SpritePaintArea } from "./sprites/composite";
import { refTextureArt, type UploadedSprites } from "./sprites/resolve";

export * from "./classic-texture-core";

/** Each area's texture art, or null when no area of the layout draws a texture (then the map paints as before). */
export function areaTextureArts(areas: ReadonlyArray<SpritePaintArea> | undefined, uploaded: UploadedSprites): AreaTextureArts | null {
  const arts = (areas ?? []).map((a) => (a && isTerrain(a.terrain) && a.texture ? refTextureArt(a.texture, uploaded) : null));
  return arts.some((a) => a !== null) ? arts : null;
}
