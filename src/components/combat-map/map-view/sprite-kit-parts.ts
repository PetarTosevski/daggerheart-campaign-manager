/**
 * The sprite kit (SW6): everything on the Combat Map that reads the built-in sprite packs (their manifest and catalog,
 * about 300 KB): the sprite painter and its image loader, the art of an area's texture, and a sprite's traits and name.
 * Loaded through sprite-kit.ts only, when a map on screen uses sprites; a static import of this module puts the packs
 * back on the page's first load.
 */

export { areaTextureArts } from "@/lib/combat-map/classic-texture-paint";
export { spriteImages } from "@/lib/combat-map/sprites/loader";
export { mapUrls, objectBounds, paintMap, paintMapRect, prepareMap, withObjects } from "@/lib/combat-map/sprites/painter";
export { spriteMove, spriteTraits } from "@/lib/sprite-packs/traits";
export { spriteName } from "../editor/sprite-palette";
