# TASK-ME5: draft, then publish

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer ME5 (bead dcm-5rhs.6, epic dcm-5rhs). Builds on ME3 (area ids)
and ME4 (walls, `docs/tasks/TASK-ME4.md`). ME6 (draft bar, editor reads), ME10 (resize, area edits) and ME12 (phone)
build on it.

## What players see

The GM's first edit of a map makes a draft of it. Every later edit writes to the draft. Players, and the GM's play view,
keep reading the published map until the GM clicks Publish. Publish copies the draft over the map in one mutation.
Discard throws the draft away. Deleting a map deletes its draft.

## Data model

A draft is a `combatMaps` row, so it is deleted with its campaign like any map and reuses every child table and loader.

| table | new field | meaning |
|---|---|---|
| `combatMaps` | `draftOf?: Id<"combatMaps">` | set on a draft: the published map it is a draft of. Absent = a published map |
| `combatMaps` | index `by_campaign_draft` (`campaignId`, `draftOf`) | `draftOf: undefined` = the campaign's published maps (lists, the 30-map cap); `draftOf: mapId` = that map's draft (at most one) |
| `combatMapObjects` | `copyOf?: Id<"combatMapObjects">` | on a draft's object: the published object it was copied from. Absent on published objects and on objects drawn in the draft |
| `combatMapWalls` | `copyOf?: Id<"combatMapWalls">` | the same, for wall runs |

All fields are optional (widen only); no migration is needed. A draft row:

- has the same `campaignId` as its map;
- is never live (`live: false`);
- has no `underwater` or `breathCountdownId` (those belong to the scene);
- has every other field copied from its map when it is created.

Its children use the draft's id as `mapId`:

- objects and walls, each with `copyOf`;
- painted cells of every layer but fog.

A draft never has tokens, fog marks or explored rows. Those are live play.

## Functions

`convex/combatMapDraft.ts` (new). Each function is GM only and takes the published map's id or the draft's.

| function | what |
|---|---|
| `status({ mapId })` | `{ draftId, mapId, since }` or null (no draft, or the map is gone). `mapId` is the published map's id; `since` is when the draft was created |
| `publish({ mapId })` | `{ published }`. Copies the draft over the map and deletes the draft. Without a draft it does nothing (`published: false`) |
| `discard({ mapId })` | `{ discarded }`. Deletes the draft and its rows. Without a draft it does nothing |

If the draft's map was deleted, `publish` and `discard` fail with `COMBAT_MAP_NOT_FOUND`. So does every edit naming that
draft's id.

Reading the draft (GM). `mapId` and `_id` stay the published map's id, so the client keeps one map id:

- `combatMaps.get({ mapId, draft: true })` returns the draft's layout, marked `draft: true`. `name` and `live` come from
  the published map. Without `draft`, or when there is no draft, it returns the published layout.
- `combatMapWalls.list({ mapId?, draft: true })` returns the draft's wall runs. Players always get the published runs.
- `combatMapStyle.spriteSources({ mapId, draft: true })` reads the draft's objects. Players always get the published map.

### Edits that write to the draft (`convex/lib/combatMapDraft.ts`: `editDraft`, `editObject`, `editWall`)

- `combatMapEdit`: `paintCells`, `clearPaint`, `addObject`, `moveObject`, `removeObject`, `setObjectSight`,
  `updateObject`.
- `combatMapWalls`: `add`, `update`, `moveVertex`, `split`, `remove`.

An edit may name:

- a map by its published id or its draft's id;
- an object or wall run by its draft id or by its published id. A published id reaches its copy through `copyOf`.

The first edit creates the draft, inside the same transaction, so an edit that is refused creates no draft. If an object
was removed in the draft, an edit naming its published id gets `COMBAT_OBJECT_NOT_FOUND` (`COMBAT_WALL_NOT_FOUND` for a
run). `split` returns `first` as the id the caller named.

### What stays live

- `combatMapWalls.setRevealed` is live play. It changes the published run and that run's copy in the draft together,
  and never creates a draft.
- `combatMapStyle.setStyle` and `setSetting` change the published map and its draft together, and never create a draft.
  The generator reads style and setting from the published map (`combatMapGenerate.context`), so a style switch that
  waited for Publish would make Generate ignore it.
- `combatMaps.rename` and `setLive` act on the published map only. `setGrid` changes the published map, and also the
  draft's image grid and size.
- `combatMaps.attachImage` onto a map replaces its whole layout, so it discards that map's draft.
- `combatVision` (fog, doors, lights), tokens and areas are unchanged. `loadCombatMap` refuses a draft's id
  (`COMBAT_MAP_NOT_FOUND`), so none of them can touch a draft by its map id.

### Publish (`publishDraft`), in one mutation

- **Map fields.** `w`, `h`, `base`, `plankV`, `areas`, `style`, `setting`, `settingPicked` and `texturePalette` come
  from the draft. A field the draft lacks is removed from the map. `updatedAt` moves on.
- **Map fields that stay.** `image`, `source`, `prompt`, `seed`, `name` and `live` stay the map's. The image file
  belongs to the published map, and only the generator writes the others.
- **Objects and walls.**
  - A copy rewrites its original in place, with the same id, so the ids players and the play view hold stay valid.
  - A row drawn in the draft moves onto the map and keeps its id, so the id `addObject` or `add` returned stays valid.
  - An original whose copy was removed in the draft is deleted.
  - The copies' own ids end with the draft, so the editor's undo history should end at Publish (ME6).
  - A door's `open` and a secret door's `revealed` are live play. A copy takes them from its original, so a door
    opened or revealed during play while the draft was open stays that way.
- **Painted cells.**
  - Every layer but fog is replaced by the draft's. A tile both maps hold is rewritten in place, and only when it
    differs.
  - Fog marks stay. On a new size they are recut (`recutTile`): each row is cut or padded on the right, and rows past
    the new height are cleared.
- **Size change.**
  - Tokens outside a smaller map move onto its edge, keeping their size.
  - Explored rows are deleted. Their bitmap is per map size.

## The 30-map cap and lists

`assertCanAddMap`, `combatMaps.list` and the "next live map" after a delete read `by_campaign_draft` with
`draftOf: undefined`. So a draft never counts toward `MAX_COMBAT_MAPS` and is never listed. Every player read follows
the live map (`liveCombatMap`), and a draft is never live.

## Deleting

- `combatMaps.remove` deletes the map's draft and up to 1000 of the draft's rows in the same transaction. A scheduled
  `combatMaps.deleteChildren` deletes the rest.
- `discard` and `publish` delete the draft the same way.
- The campaign purge reads `by_campaign_updated`, which includes drafts, and deletes their children through
  `deleteMapChildren`.

## ME4 follow-ups done here

- `combatMaps.duplicate` copies the published walls with their open and revealed state. It never copies the draft.
- `adminExport` exports `combatMapWalls`. Drafts are `combatMaps` rows, so they are exported too.
  `tests/convex/admin-export.test.ts` failed on master without this.

## Files outside ME5's `owns`

| file | why |
|---|---|
| `convex/lib/combatMaps.ts` | `loadCombatMap` refuses a draft's id, so tokens, fog, generate, setLive, rename and remove can never act on a draft. `assertCanAddMap` counts published maps only, an acceptance item |
| `convex/adminExport.ts` | `combatMapWalls` added to `EXPORTED_TABLES` (the ME4 follow-up) |
| `tests/convex/helpers.ts` | `publishingDrafts(gm, t)`: a GM client that publishes every draft after each edit (`combatMapEdit`, `combatMapWalls`), in the style of `handingBack` |
| `tests/convex/combat-map-edit.test.ts`, `combat-map-edit-sprites.test.ts`, `combat-map-walls.test.ts`, `combat-maps-size.test.ts`, `combat-vision.test.ts`, `combat-doors.test.ts`, `cloaked-move.test.ts`, `rules-map-movement.test.ts`, `lane4-e4-areas-light.test.ts`, `authz/combat.test.ts` (one test) | one line each: the GM client is wrapped in `publishingDrafts`. These tests check an edit's effect on the published map (vision, movement, what players read), and their assertions are unchanged |

## Tests

`tests/convex/combat-map-draft.test.ts`:

- A player watching the map sees no change until Publish. The test uses two identities: GM and player. It checks:
  - `combatMaps.live`, `combatMapWalls.list` and `spriteSources`;
  - the player's vision, through `playerView` with a wall between Ash and a Goblin;
  - the GM's play view.
  After Publish everything lands at once. A moved object keeps its id, a new one keeps the id `addObject` returned, and
  a removed one is gone. Nothing is left on the draft's id.
- The first edit copies objects, walls and non-fog cells, never tokens, fog or `underwater`. There is one draft per
  map, reached by the published id or the draft's. An object removed in the draft is `COMBAT_OBJECT_NOT_FOUND`.
  Publish leaves fog and tokens alone.
- A door opened and a secret door revealed in play while a draft is open stay open and revealed after Publish.
  `setRevealed` reaches the draft's copy and never creates a draft.
- Style and setting change the published map and the draft together.
- Lists and the cap: with 29 maps and 29 drafts, a 30th map fits and a 31st (create or duplicate) gets
  `COMBAT_MAP_LIMIT`. `list` returns exactly the 30 published maps.
- Refusals on a draft's id:
  - player reads (`combatMapWalls.list`, `spriteSources`): `COMBAT_MAP_NOT_FOUND`;
  - `setLive`, `rename`, `remove`, `combatTokens.addCustom` and `paintFog`: `COMBAT_MAP_NOT_FOUND`;
  - `publish`, `discard` and `status` for a player: `FORBIDDEN`.
- Discard: the draft and its rows are gone and the map is as published. A second Discard or Publish does nothing.
- Deleting a map deletes its draft. Publish afterwards is `COMBAT_MAP_NOT_FOUND`. A draft orphaned by a raw delete
  cannot be published, discarded or edited (`COMBAT_MAP_NOT_FOUND`), and `status` and `get` return null.
- Publishing a smaller draft clamps a token to (19, 14), recuts the fog and deletes explored rows.
- On an image map, the draft shows the published image and `setGrid` reaches the draft. A new image over the map
  discards the draft.
- `recutTile` unit cases.
- `duplicate` copies the walls, never the draft.

`tests/convex/authz/combat-maps.entries.ts`: `combatMapDraft.status`, `publish` and `discard` for every role of the gm
access class.

## Follow-ups

- `combatMapGenerate.save` writes the published map even while a draft is open. The draft is then stale, and Publish
  would put the old layout back. Generate should probably discard the draft, as `attachImage` does, or write into it.
  This is a product question. `convex/combatMapGenerate.ts` is outside ME5's `owns`.
- ME6: the editor reads with `draft: true`, both `combatMaps.get` and `combatMapWalls.list`, and the optimistic
  updates in `use-edit-mutations.ts` must write to that query key. Until ME6 lands, the website editor's edits go to
  the draft but the GM's board shows the published map, and nothing can publish. Merge ME6 soon after ME5. The e2e
  edit specs (ME13) need the draft flow.
- ME6: end the undo history at Publish and Discard. The copies' ids end with the draft.
- ME8: `combatVision.toggleDoor` with a draft run's id switches the draft row, and Publish keeps the published `open`.
  Opening doors "from the editor" should use the published id.
- ME10: `combatMapAreaEdit` should use `editDraft` from `convex/lib/combatMapDraft.ts`. A resize should shift fog
  marks by the anchor before Publish recuts them. `recutTile` keeps the top-left.
- ME12: the phone editor writes the same mutations, so it gets drafts for free. It needs `combatMapDraft.publish` and
  `discard`.
- `docs/data-model.md`: the orchestrator adds the fields and index above.
