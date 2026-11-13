# TASK-ME11: AI room furnishing

Plan `map-editor`, tracer ME11, bead dcm-5rhs.15. Depends on ME8 (walls) and ME10 (areas).

## Goal

Select or draw a room, type a theme ("tavern", "crypt"), and Claude places fitting objects from the map's sprite packs
(or Classic kinds) inside it, away from walls and doors. A campaign setting adds a floor and the whole room (inner
walls, doors). The result lands in the draft as one undo step.

## Decisions

- User (2026-11-13): AI furnishing is a campaign setting. Objects only by default; "floor" and "whole room" (inner
  walls, doors, floor) can be ticked on.
- Orchestrator: the setting lives in the campaign's Combat Map settings. Furnish shares the generator's limit (10 per
  hour per user, `combatMapGenerate`) and falls back to the keyword furnisher when Claude is unavailable.

## What was built

- **Rules** (`src/lib/combat-map/furnish.ts`, pure, shared by server, editor and tests): a room is a polygon in
  squares (`cleanRoom`: clamped onto the map, 3..64 points, at least one square). `roomAt` finds the room under a tap
  (the smallest closed wall run around it, else the topmost rectangle, ellipse or polygon area). `cleanFurnishing`
  validates Claude's reply (unknown kinds or sprites dropped, numbers clamped, the floor and walls ignored unless the
  scope allows them). `placeFurnishing` drops an object whose centre is outside the room, whose footprint
  (0.7 x radius, at least 0.3 squares) touches the room's edge, a wall run or a painted wall/void square, that stands
  within one square of a door (wall door, secret door or door object), or that sits on another; inner walls must keep
  every point inside the room (or within half a square of its edge). `keywordFurnishing` places themed Classic objects
  (tavern, crypt, library, temple, hall, barracks, storeroom, prison, kitchen, camp, cave, default) through the same
  rules, deterministic per seed.
- **Server** (`convex/combatMapFurnish.ts`):
  - `furnish` (userAction, rate limit `combatMapGenerate`): GM check through an internal query (`context`), one
    Messages API call via `convex/lib/claude.ts` `messagesCreate` (as the generator), else the keyword furnisher;
    `save` (internal mutation) re-reads the campaign setting and re-places the plan against the draft as it is now,
    then writes floor, walls and objects to the draft (`editDraft`) in one transaction. Returns every written row with
    its id, the floor squares, `dropped`, `furnishedBy` (`claude` / `keywords`), `claude` (`ok` / `unavailable` /
    `failed`) with `reason`, and `scope`. Uploaded image maps are refused (INVALID).
  - `settings` (gmQuery) and `setScope` (gmMutation): the campaign's setting.
- **Field** (widen only): `campaigns.combatFurnish` optional `"objects" | "floor" | "room"`; absent = objects.
- **Editor**: a Furnish tool (`furnish-panel.tsx`). Drag a rectangle (snapped to half squares) or tap inside a closed
  wall run or an area; a selected area (Areas tool) or a selected closed run is used when nothing was picked. Theme
  field with suggestions, Furnish button, result line saying who furnished it and why Claude did not. The result is
  recorded as one history step (`EditHistory.record`): `paint` for the floor, `addWall` per run, `restoreObject` per
  object, undone against the map as it was when Furnish was pressed; the new rows are selected.
- **Setting UI** (`settings/furnish-setting.tsx`): "AI furnishing adds: Objects, always. [ ] Floor [ ] Whole room
  (inner walls, doors and floor)", in the GM's tools drawer and in the Furnish panel.

## Acceptance

- Claude's reply is validated; objects outside the room or on a wall are dropped, never stored
  (`tests/convex/combat-map-furnish.test.ts`, `tests/unit/furnish.test.ts`).
- With the setting on objects only, the reply's floor and walls are ignored even if present (same tests).
- Claude unavailable: the keyword furnisher places objects and the GM is told why (same tests;
  `tests/unit/furnish-panel.test.ts` for the message).
- Authz: `tests/convex/authz/combat-map-furnish.entries.ts`.

## Defaulted questions

- Floor on a Sprites map is a plain terrain (no texture); Claude picks it from stone, wood, dirt, cave, sand, grass,
  snow, path.
- Inner wall kinds Claude may add: wall, door, window, low wall (no secret or one-way walls); at most 16 runs of 16
  points; at most 40 objects per furnishing.
- The keyword furnisher never draws inner walls; it paints its theme's floor when the setting allows a floor.
- Furnishing an uploaded image map is refused: the image has no drawn objects.
- A crowded room is fine to come back with fewer objects than asked; nothing is moved to make room.
