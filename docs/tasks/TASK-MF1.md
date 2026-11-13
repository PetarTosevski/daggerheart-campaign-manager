# TASK-MF1: server follow-ups for walls and objects in drafts

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer MF1 (beads dcm-5rhs.18, dcm-5rhs.10, dcm-5rhs.11; epic
dcm-5rhs). Closes the gaps listed in `TASK-ME8.md` "Follow-ups" and ME5 / ME6's undo gaps.

## What changed

| gap | fix |
|---|---|
| A door switched in the editor (draft copy) never reached players and Publish dropped it | `combatVision.toggleDoor` switches the run and its twin together (`wallTwin` in `convex/lib/combatMapDraft.ts`: a draft run's `copyOf`, a published run's copy in the draft), as `setRevealed` already did (it now uses the same helper). A player's switch on the published run reaches the editor's copy. Door **objects** do the same (`objectTwin`), when the twin is the same door (same kind and sprite). |
| An opening was two splits and a kind change, not atomic | `combatMapWalls.insertOpening({ wallId, index, from, to, kind })`: one intent, COMBAT_WALL_LIMIT checked before anything is written. |
| Undoing a split or an opening put the run back under a new id, losing `copyOf` | `combatMapWalls.setPoints({ wallId, points })`; the history undoes a split with `removeWall` (second part) + `setWallPoints`, an opening with `removeWall` (new parts) + `setWallPoints`. The run keeps its id, so Publish rewrites the published run in place. |
| Deleting a generated object (hull, log with a length, a Classic variant, an off-grid position) could not be undone; door state was lost | `combatMapEdit.restoreObject({ mapId, object, original? })` puts every field back (position clamped onto the map, not snapped; `open` for doors). `original`: the published object the copy stood for; kept as `copyOf` when it is still on the published map and no other copy stands for it. The history undoes every delete with it (no irreversible steps are left). |
| `combatVision.setObjectLight` wrote the published object | It goes through `editObject` like every object edit: the draft is written (created by the first edit). |
| The first wall drawn on a draft-less map appeared only after the round trip | `addWall`'s optimistic update also writes the published wall list (`{ campaignId, mapId }`, the key the map canvas reads while `layout.draft` is false). `insertOpening` and `setPoints` update every cached list holding the run. |
| The history outlived a Publish / Discard in another tab | `DraftBar` watches `combatMapDraft.status.draftId`; when it goes from one draft to none or another (`draftEnded` in `history.ts`) the history is reset. A draft appearing (the first edit) ends nothing. |

## insertOpening

`from` and `to` lie on segment `index` (within 0.001 square; swapped when reversed). `openingParts` in
`convex/lib/combatMapWalls.ts` (shared by the server, the optimistic update and the unit-test fakes) cuts the run:

- the part before the opening keeps the run's id; when the opening starts at the run's first point, the part after
  it keeps the id and there is no third part;
- the opening is a new run of `kind` (closed, hidden, left side) with the run's style;
- the part after (when a part before exists) is a new run with the run's kind, style, side, open and revealed.

INVALID when an end is off the segment, the opening has no length, or it is the whole run (the editor sends a kind
change for that). Returns `{ wallId, opening, after }` (`after` null when there is no third part).

## Files

- Server: `convex/combatMapWalls.ts` (`insertOpening`, `setPoints`, `setRevealed` via `wallTwin`),
  `convex/lib/combatMapWalls.ts` (`openingParts`), `convex/combatMapEdit.ts` (`restoreObject`),
  `convex/combatVision.ts` (door twins, `setObjectLight` via `editObject`), `convex/lib/combatMapDraft.ts`
  (`wallTwin`, `objectTwin`).
- Editor: `history.ts` (intents `restoreObject`, `setWallPoints`, `insertOpening`; `draftEnded`),
  `use-edit-mutations.ts` (the three mutations with optimistic updates; the first-wall fix), `wall-model.ts`
  (`openingStep` sends one `insertOpening`), `draft-bar.tsx` (the draft watch).
- Tests: `tests/convex/combat-map-draft.test.ts` ("MF1 follow-ups"), `tests/unit/editor-history.test.ts`,
  `tests/unit/wall-model.test.ts`, authz rows in `tests/convex/authz/combat-maps.entries.ts`.
  `tests/convex/helpers.ts` (`publishingDrafts`) now also publishes after `combatVision.setObjectLight`.

## Defaults taken

- Door objects mirror like wall doors (the same bug: Publish keeps the published `open`).
- `restoreObject` accepts `r` in (0, 64] and up to 64 outline points, a variant up to 32 characters; it does not
  snap the position.
- The history is reset silently when another tab ends the draft (no notice; `EditHistory` in `editor-state.tsx` has
  no notice setter and that file belongs to ME10 this wave).

## Left over

- Undoing a deleted **wall run** still re-adds it with `add` (a new id, no `copyOf`), so Publish replaces the
  published run instead of rewriting it. An `original` argument on `add` (as on `restoreObject`) would close it.
- `restoreObject`'s `original` is only known when the history names the object by its published id (deleted before
  the draft existed, or selected then); a delete recorded after the draft existed restores without `copyOf`.
- `wall-tools.tsx` still draws its own pending-opening preview on top of the optimistic one (harmless; can go).
- `combatVision.toggleLight` (live play) is not mirrored: a light switched in play while a draft is open is
  overwritten by the draft's `lit` at Publish (the same fix as doors would apply).
