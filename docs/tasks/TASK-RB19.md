# TASK-RB19: Classic maps allow textured areas

Status: Review. Bead dcm-6p93 (split from dcm-5rhs.30 by RB16, `docs/tasks/TASK-RB16.md`). Plan
`.omc/plans/ready-batch-1126.yaml`, tracer RB19. User answer E6 2026-11-14 (`.omc/plans/overnight-questions.md`):
"Classic maps allow textured areas".

## What changed

- **Classic painter hook** (`src/lib/combat-map/painter.ts`): `PaintOptions.overTerrain(ctx, x0, y0, x1, y1)`, called
  in `paintMapRect` after the terrain and its strokes, before the objects, grid and vignette. Absent, nothing changes:
  a Classic map without a textured area paints the same calls and pixels as before (existing painter tests unchanged).
- **Area textures on Classic** (`src/lib/combat-map/classic-texture-paint.ts`, new): reuses the sprite painter's
  texture compositing (`sprites/terrain.ts`: `loadTiles`, `compositeTextures`, `sourceEdges`; `sprites/resolve.ts`:
  `refTextureArt`), unmodified. `planAreaTextures` plans only area textures (as `planTextures` plans an area texture:
  last covering area, its terrain must be the cell's, hand-painted terrain wins); every other cell keeps its Classic
  pixels (no setting textures, no texture cells, no glow lift). `withTextures(opts, prepared, textured)` adds the
  `overTerrain` hook that reads the rectangle back, composites and writes it; `paintTexturedMap` paints a whole map.
  The textures are plain data (`ClassicTextures`: resolved art per area + loaded tile pixels by URL).
- **Paint worker** (`paint-worker.ts`, `paint-worker-client.ts`): the job may carry `textures`; the worker has no image
  loader, so the page sends the tile pixels it has (`Uint8ClampedArray`, structured clone) and the worker paints the
  same pixels as the main thread. A job without textures paints with `paintMap` as before.
- **Paint spec** (`map-view/paint-spec.ts`): `toPaintSpec` returns `ClassicPaintSpec` (areas typed with their
  `texture` ref; they always passed through whole).
- **Map canvas** (`map-view/map-canvas.tsx`): a Classic map with a textured area resolves the textures (uploaded ones
  through `combatMapStyle.spriteSources`, now read for any non-image map with uploaded refs), loads the tiles with the
  sprite loader (`spriteImages().texture`), and passes them to the worker / main-thread paint and the dirty-rect
  repaints. The texture URLs and which tiles have loaded are part of the terrain structure; an arriving texture
  repaints the whole map (subscription to the sprite loader, per frame).
- **Areas tool** (`editor/area-tools.tsx`): the Texture picker shows on Classic maps too (not on uploaded-image maps).
  On Classic its list is the built-in textures of the setting the map would draw in (`paintSetting`) and common, plus
  the campaign's uploaded textures (`spriteSources`, draft). Picking one sends the texture and its terrain class in one
  step, as on Sprites.
- **Server** (`convex/combatMapAreaEdit.ts`): `setTexture` and `insert` accept a texture on a Classic map; an
  uploaded-image map still refuses one (INVALID). The texture itself is checked as before (SPRITE_UNKNOWN /
  SPRITE_NOT_FOUND / INVALID).

## Tests

- `tests/unit/classic-texture-paint.test.ts`: the Classic spec carries the texture; texture resolution (built-in,
  uploaded, broken); no-texture paint identical to `paintMap`; the texture is composited over the area and the rest
  stays Classic, with the Classic call sequence around it; loading texture = Classic pixels; painted terrain keeps
  Classic; a rect repaint matches the full paint; the worker paints the main thread's pixels; the client posts
  textures only when present.
- `tests/unit/classic-texture-area-tools.test.tsx`: the picker shows on Classic (built-in + uploaded), picking sends
  texture + terrain, the area's texture shows picked, no picker on an image map.
- `tests/convex/map-editor-classic-texture.test.ts`: setTexture / insert accept a texture on a Classic map;
  SPRITE_UNKNOWN for a bad key; INVALID on an uploaded-image map.

## Open (outside owns)

- `tests/convex/combat-map-area-edit.test.ts` line 144 ("texture: Sprites maps only ...") still expects INVALID for a
  texture on a Classic map and now fails: that line should expect "ok" (or go; the new convex test covers Classic) and
  the test title should drop "Sprites maps only".
- Classic map thumbnails (`src/components/combat-map/maps/thumbnail.tsx`) do not draw area textures.
- The phone's Classic renderer (`apps/mobile/src/features/combat-map/paint-classic-frame.ts` and friends) does not
  draw area textures: follow-up bead.
- Glowing textures (F6) do not lift their pixels or light squares on Classic maps (vision's `glowingSquares` runs on
  Sprites maps only).
