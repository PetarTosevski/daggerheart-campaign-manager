/**
 * The board's size presets as the create dialog, the Scene card and the image upload offer them (convex/lib/combatMaps.ts
 * `MAP_SIZES`, which the server's `size` argument reads). Huge reaches the 64-square width (map editor ME2b).
 */
export const MAP_SIZE_PRESETS = [
  { key: "small", label: "Small", w: 22, h: 15 },
  { key: "medium", label: "Medium", w: 30, h: 20 },
  { key: "large", label: "Large", w: 40, h: 27 },
  { key: "huge", label: "Huge", w: 64, h: 48 },
] as const;

export type MapSizeKey = (typeof MAP_SIZE_PRESETS)[number]["key"];
