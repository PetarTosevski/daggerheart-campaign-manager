# TASK-ME12: walls, doors, 64 x 64 maps and drafts on the phone

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer ME12 (bead dcm-5rhs.16, epic dcm-5rhs). Builds on ME2 (64 x 64
maps), ME4 (`combatMapWalls`, wall doors in `toggleDoor`), ME5 (drafts), ME6 (the website's draft bar) and ME7 (the
wall painter). Drawing tools on the phone are a later bead (plan defaults).

## What works

- **Every wall kind is drawn** (`apps/mobile/src/features/combat-map/walls-layer.ts`). The phone runs the website's
  `paintWalls` (`src/lib/combat-map/walls-painter.ts`) through its Skia 2D adapter (`canvas/context.ts`; the adapter
  coverage test already scans the wall painter), into one transparent image:
  - cropped to `wallBounds` clipped to the map (`wallsRect`);
  - painted at the base map's pixels per square (`baseCell`), so 64 x 64 walls stay within 2048 px;
  - drawn over the terrain and an uploaded image, under the fog, so unexplored walls hide as the terrain does;
  - repainted only when `wallsKey` changes (kind, points, open, revealed, side, style, look, size), never for tokens,
    fog or gestures. The old picture stays until the new one is ready, so a door swinging does not flash;
  - Classic and image maps use the Classic look, Sprites maps the Sprites look (as ME7).
- **Secret doors hidden from players.** A player's map reads `combatMapWalls.list` for the live map, and the server
  sends an unrevealed secret door as a plain wall (ME4 `playerWall`). The GM's map shows it dashed with the violet line.
  When the GM previews a PC's view (R12), the map draws the runs as that player gets them (`asPlayerSees`).
- **Who reads what:**

  | view | read |
  |---|---|
  | player map | `combatMapWalls.list({ mapId })` (the published runs) |
  | GM map | the same, read once in `GmMapToolsProvider` and shared with the GM tools |
  | editor | `combatMapWalls.list({ mapId, draft: true })` (the draft's runs, else the published ones) |

- **Doors** (`doors.ts`):
  - GM: the Vision & fog panel lists doors in drawn walls ("Wall door 1", ordered by the run's first point) after the
    object doors and gates. `toggleDoor` takes the wall id.
  - GM: a new "Secret doors" row reveals a secret door or hides it again (`combatMapWalls.setRevealed`, live play,
    never a draft).
  - Players: a new "Doors" section in the combat actions (`play/doors-panel.tsx`) lists what `combatVision.doors`
    sends them: object doors and wall doors their characters have seen. A door out of Melee reach is shown greyed
    ("out of reach") and cannot be pressed.
  - Every switch sends the wanted state, with an optimistic update. The update covers the `doors` reply and every
    cached wall list, so the door swings on the map at once.
- **64 x 64 maps**: no code change was needed (ME2's survey). The base map is 32 px a square, 2048 px a side, and the
  walls image follows it. Tests pin both.
- **Editor on the draft** (ME5):
  - The editor reads `combatMaps.get({ mapId, draft: true })` and `combatMapStyle.spriteSources({ ..., draft: true })`.
    Until the read loads, and if the map is gone, the live layout stands in.
  - Every edit's optimistic update writes only that draft key. Players and the play view keep `combatMaps.live`, the
    published map.
  - Style and setting are live (ME5): their optimistic updates change the live map and every `get` key together.
- **Draft bar** (`edit/draft-bar.tsx`), with the website's wording:
  - With a draft: "Draft: players still see the published map", then Publish and Discard. Discard asks "Throw away
    every change since the draft began?" with "Discard changes" and "Keep editing".
  - Without a draft: "Players see this map as it is. Your first edit starts a draft."
  - Publish and Discard clear the bar at once (optimistic `status` = null) and the object selection. A refusal shows
    in the editor's error line.

## Tests (`apps/mobile/test/features/combat-walls/`)

- `walls-paint.test.ts` (real CanvasKit and painters):
  - wall look, crop rectangle and repaint key;
  - each of the six kinds paints, and each differs from a plain wall; an open door differs from a closed one;
  - a player's secret door is pixel-identical to a wall, and the GM's is not; a revealed secret door is
    pixel-identical to a door;
  - Sprites differs from Classic;
  - 64 x 64: 32 px squares, and a corner-to-corner wall paints a 2048 x 2048 image.
- `walls-screen.test.tsx`:
  - the player's and GM's boards read the published runs and paint them once; no walls means no wall picture;
  - a player opens a wall door in reach by its wall id, and a door out of reach is disabled;
  - the GM's list has the wall doors after the object doors; the GM reveals and hides secret doors.
- `draft.test.tsx`:
  - the editor reads `get`, the wall list and `spriteSources` with `draft: true`, and a drag moves the draft's object;
  - the draft bar: no draft, Publish, Discard with its confirm, and a refused Publish;
  - optimistic updates: an edit leaves `combatMaps.live` alone, style changes both, and the door and reveal updates
    reach the wall lists;
  - door names.
- `test/features/combat-play/play.roles.test.tsx`: the play slot's pinned subscription list gains `combatVision.doors`
  (the new Doors section).

Checks: `pnpm --filter @dualityheart/mobile run check` components (eslint: 0 errors, no new warnings; `tsc --noEmit`;
jest `--maxWorkers=2`).

## Outside `owns`

The plan's test glob is `apps/mobile/src/**/*.test.ts*`. The phone's jest only runs `apps/mobile/test/**`
(`jest.config.js` `testMatch`), and no test lives under `src`. So the new tests are in `apps/mobile/test/features/combat-walls/`,
and one line changed in `apps/mobile/test/features/combat-play/play.roles.test.tsx`. The plan's `owns` should name
`apps/mobile/test/features/combat-walls/**` and that file.

## Follow-ups

- Drawing walls on the phone (later bead, per the plan).
- `combatMapGenerate.save` still writes the published map while a draft is open (ME5 follow-up). The phone's
  "Generate map" therefore changes the published map, and the next Publish puts the draft's older layout back.
- The phone editor has no undo history, so Publish and Discard have nothing to reset beyond the selection.
