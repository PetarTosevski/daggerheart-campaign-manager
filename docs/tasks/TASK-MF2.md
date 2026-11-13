# TASK-MF2: Generate with a draft, Huge maps everywhere

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer MF2 (wave 6), beads dcm-5rhs.7 and dcm-5rhs.4 (epic dcm-5rhs).
Builds on ME5 (drafts, `docs/tasks/TASK-ME5.md`), ME3 (area ids) and ME2 (64 x 64 bounds, `docs/tasks/TASK-ME2.md`).

## 1. Generate on a map with an open draft (dcm-5rhs.7, user 2026-11-13)

When the GM generates on a map that has a draft, they choose:

- **Discard the draft**: the draft and its rows are deleted, then the layout replaces the published map as before.
- **Generate into the draft**: the layout (size, base, planks, areas, objects; the draft's painted cells are cleared)
  goes into the draft. Players keep the published map until Publish.

The Scene card asks only when the map has a draft (`combatMapDraft.status`). Without a draft nothing changes.

### Server (`convex/combatMapGenerate.ts`)

- `generate` takes `target?: "published" | "draft"`.
  - While the map has a draft and `target` is absent, it refuses with `COMBAT_MAP_HAS_DRAFT`. The check runs in
    `context`, before any API call.
  - `save` checks again against the draft it finds then. A draft started while Claude was drawing still needs a choice,
    so the published map is never written under a draft.
- `target: "draft"`:
  - The draft is made when there is none (`ensureDraft`).
  - The draft's objects and painted cells are replaced and its fields are set: `w`, `h`, `base`, `plankV`, `areas` (with
    ids) and `seed`. Its wall runs stay, as a generation keeps a map's walls today.
  - Style and setting are live (ME5), so the resolved `setting` and `settingPicked` go to the map and its draft
    together.
  - `source: "generated"` and `prompt` go to the published map. Publish leaves those alone, players do not draw them,
    and the Scene card reads them there. The published `seed` stays: it varies the painted terrain players see. The
    name stays.
  - The map's `updatedAt` moves on, so Stop and the overtaking fence work as before.
  - On an uploaded image map, `target: "draft"` is `INVALID`. Publish keeps the map's image (ME5), so a generated draft
    could not replace it. Discard the draft to generate over the image.
- `target: "published"`: the draft is deleted (`deleteDraftRows`, the rest scheduled through
  `combatMaps.deleteChildren`). Then the layout is saved as before: the image is deleted, the layout replaced, tokens
  clamped, and fog and explored areas cleared.
- New code: `COMBAT_MAP_HAS_DRAFT` (`src/lib/errors/combatMap.ts`), plus its entry in the refusal table
  (`src/lib/errors/refusals.ts`).

### Client (`src/components/combat-map/generate/scene-panel.tsx`)

- Generate, Regenerate and Another version on a map with a draft show an inline choice: "Discard the draft",
  "Generate into the draft" and Cancel.
- If the server answers `COMBAT_MAP_HAS_DRAFT` because a draft started after the click, the same choice appears.
- "Generate new map" makes a fresh map, so it never asks.

## 2. 64 x 64 from every create path (ME2b, dcm-5rhs.4)

- `MAP_SIZES.huge` is 64 x 48 (`convex/lib/combatMaps.ts`). `sizeValidator` gains `"huge"` in `convex/combatMaps.ts`
  (`create`, `attachImage`) and in `convex/combatMapGenerate.ts`. These are args validators and the change only widens
  them.
- `src/components/combat-map/maps/sizes.ts` (new) holds the client's presets. The New-map dialog, the Scene card and
  the image upload's `size` read it. Huge is the fourth size.
- Bounds have one source: `MAP_W_MIN` / `MAP_W_MAX` / `MAP_H_MIN` / `MAP_H_MAX` in
  `src/lib/domain/combat-map/spec-constants.ts` are 12 / 64 / 10 / 64. `convex/lib/combatMaps.ts` `MIN_MAP_W` and the
  other server bounds are these constants, because convex imports the domain and not the other way round. So the
  generator's spec (`clean`, `layoutSchema`), `imageMapSize` (`attachImage`, `setGrid`) and `assertMapSize` agree.
- `src/lib/combat-map/fallback-layout.ts` clamps to the same constants.
- The `COMBAT_MAP_SIZE` text now reads "12 to 64 squares wide and 10 to 64 squares tall".
- Stale comments fixed: `convex/combatMaps.ts` (`setGrid`, `create`), `map-view/grid.ts`, `spec.ts` (`clean`) and
  `convex/lib/combatMovement.ts` (8 tiles, not 4).

The ME2 risk is still open: a 64 x 64 vision query was not timed on a local backend. It needs a running backend, and
this tracer runs no e2e.

## Tests

- `tests/convex/combat-map-generate-draft.test.ts` (new):
  - With a draft and no choice: `COMBAT_MAP_HAS_DRAFT` before any fetch, and nothing changes.
  - Without a draft: no choice is needed.
  - Discard the draft: the draft is gone and the layout is on the published map.
  - Generate into the draft:
    - what players draw is unchanged;
    - the draft holds the new layout with area ids;
    - after Publish, the new layout is on the map and the old crate is gone.
  - Generate into the draft with no draft starts one.
  - Over an image: generating into the draft is `INVALID`, and Discard replaces the image.
  - A draft started while Claude draws: refused at save, published map untouched.
  - A player is `FORBIDDEN` for either target.
  - Huge generates 64 x 48.
- `tests/convex/combat-maps.test.ts`:
  - `create` makes a Huge 64 x 48 map.
  - Attaching a Huge image fits 64 squares across.
  - The old `{ w: 44, h: 32 }` clamps are now 64 x 64 (`setGrid`, `imageMapSize`).
- `tests/unit/spec-constants-bounds.test.ts` (new):
  - The server bounds equal spec-constants.
  - Every preset passes `assertMapSize`.
  - The client presets equal `MAP_SIZES`.
  - `clean` keeps 64 x 64 and clamps past it.
  - The image grid reaches 64 x 64.
  - The keyword layout draws 64 x 48 in four scene kinds and clamps to the bounds.
- `tests/unit/combat-map-spec.test.ts`: the clamp cases follow the new bounds.

## Follow-ups

- Phone (`apps/mobile`, not owned here):
  - Its size lists have no Huge.
  - Its `generate` sends no `target`. On a map with a draft it gets `COMBAT_MAP_HAS_DRAFT` ("Discard it or generate
    into it"). It can Discard from its draft bar (ME12) and generate again, but it cannot generate into the draft.
- The editor's undo history names the draft's objects. Generate into the draft replaces them, so the history should end
  then, as at Publish. MF1 ends the history when another tab publishes or discards, and the same hook should cover this.
- `tests/convex/combat-map-edit.test.ts:199` still says a 44 x 32 map comes only from an image. That file is MF1's.
- The keyword layout's object counts do not scale with the map: a Huge keyword map is sparse.
