# TASK-SW6: the Combat Map loads less JavaScript first

Status: Review. Plan: `.omc/plans/solid-website.yaml`, tracer SW6, bead dcm-xgbe. Branch `sw6-combat-map-js` from
master 09661648.

## SW6: Combat Map initial JS (2026-12-26)

`bundle.mjs` before and after, in the same worktree (byte counts do not depend on load). Raw / gzip KB of initial JS.

| Route | Before | After | Change (raw / gzip) |
|---|---:|---:|---:|
| `/campaigns/[id]/combat-map` | 2,792 / 965 | **1,416 / 563** | −1,376 / −402 |
| `/campaigns/[id]/combat-map/packs` | 968 / 381 | **915 / 362** | −53 / −19 |
| `/campaigns/[id]/adversaries` | 1,040 / 401 | 1,051 / 407 | +11 / +6, not loaded (below) |
| every other route | | | within 0.6 KB |

**Adversaries is a counting artefact.** The encounter tracker's lazy map can start the paint worker. The worker's chunks
belong to no async group in the analyzer's output, so `bundle.mjs` counts them as initial; before, they shared chunks
with the lazy map. In a browser the route's hard load (67 scripts) did not fetch the worker's file.

### What loads when

| Chunk | About | Loaded |
|---|---|---|
| Sprite kit (`map-view/sprite-kit-parts.ts`: built-in manifest 191 KB, catalog, sprite painter and loader) | 330 KB | with the first map that uses sprites: the Sprites style, an object's own sprite, an area texture, or a Sprites map's thumbnail in the GM's list. Never for Classic maps without them |
| HUD rules parts (`hud/rules-parts.ts`: hand, action ring, pickers, result, hit window, death move, ally picks, Areas, sheets, Contest, the phone's Attack tab) | 850 KB | when the HUD shell mounts, beside the map's queries. **Every player and GM in Play still downloads it**; it no longer holds up hydration and the map |
| Sprite packs screen (`packs/screen.tsx`) | 53 KB | on its own route |
| Stat block panel, Dice pop-over, the GM's Edit mode | as before | when first opened; their "Try again" now works (`lazyPart`, `lazyEditPart`) |

- **No flash of missing art.** `useSpriteReady` holds a layout that needs the kit back on the board: "Loading the map…" on
  a first load, the same map's last picture plus "Loading the sprites…" when it becomes a Sprites map on screen. Canvas,
  light switches and difficult terrain therefore never see such a layout without the kit. If the kit fails, the map is
  drawn Classic with an alert and "Try again".
- **Prompts.** The rules parts load without waiting for a click. A click before they are there keeps its request in the
  existing store: "Loading the actions…", then the ring opens; Escape takes it back. A failed load is retried after 2, 5
  and 10 s (as `PartBoundary`), then shows an alert with "Try again".
- **`lazy-chunk.tsx`**: one small store per chunk around a plain `import()`, since React.lazy keeps a rejected import.
- **CSS stays with the page** (`hud/part-styles.ts`), in the order it had, so the cascade between the parts, tablet and
  phone sheets does not depend on which chunk arrives first.
- **Splits behind it:** `sprites/composite.ts` and `classic-texture-core.ts` paint textures without the packs, so the
  paint worker drops the manifest too; `editor/edit-core.ts` is `edit-model.ts` without its two catalog lookups. The old
  modules re-export everything (Convex, the phone app and tests import them).

- **zod is off the route** (88 / 27 KB with the layout schemas): `lib/domain/combat-map/vision.ts` takes `isTerrain` and the
  sight-blocking terrains from `spec-constants.ts` (`spec.ts` still exports them), and the token conditions come from
  `validation/character-constants.ts`.

### Tried or measured, and left

- **The editor's undo history** (33 / 12 KB, `editor/editor-state.tsx`): the page mounts its provider and
  `classic-texture-area-tools.test.tsx` mocks `useEditHistory` in that module, so a split needs the page and that test.
- **The GM's request queue** (52 / 20 KB) stays: "Waiting on you" is on screen at once and time-critical.
- **Single HUD parts** save 0-28 KB each: they share the rules engine, which is why they are one chunk.
