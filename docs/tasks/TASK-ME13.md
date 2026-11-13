# TASK-ME13: map editor end-to-end coverage

Status: Review. Plan: `.omc/plans/map-editor.yaml`, tracer ME13 (bead dcm-5rhs.17, epic dcm-5rhs). Covers ME4 to ME12
and MF1 to MF3 in the browser.

## New specs

| spec | what it proves |
|---|---|
| `tests/e2e/map-editor-walls.spec.ts` | Mouse, one map. Walls: Draw three snapped corners and Done; Add door puts a one-square door into the run, the part before keeps the run's id; one Undo puts the run back whole under its id (MF1 `setPoints`), Redo brings the door back; Edit points selects the door and opens it (live); the last part becomes a Secret door and is revealed; Split here at a marked point. All of it is in the draft and nothing on the published map until Publish; then the four runs are published with the door open and the secret door revealed, and Undo is disabled (Publish ends the history). A later Low wall (a drag plus Done) is thrown away by Discard after its confirm. |
| `tests/e2e/live-map-draft.spec.ts` | Two browsers (`gmAndPlayer`). By day, the player's character faces a Wolf. The GM draws a wall between them and places a crate in the editor: the player still sees the Wolf, no wall canvas, and their `combatMaps.live` / `combatMapWalls.list` reads hold nothing new. Publish: the Wolf disappears behind the wall and the wall canvas appears on the player's screen with no reload, and the crate is on the live map. The GM then deletes the wall in a new draft and Discards it: the player never sees the Wolf again. |
| `tests/e2e/map-editor-touch.spec.ts` | A `hasTouch` context at 1024 x 768, input as Chromium touch events through CDP (pointerType `touch`), buttons tapped too. Every tool: Terrain stroke, Objects tap, Select tap and drag (and a tap on empty map drops the selection), Walls tapped corners and Done, Areas New area rectangle drag, Furnish dragged room with the keyword furnisher, Block sight tap, Erase terrain tap (leaves the blocker), Clear sight tap; then a two-finger pinch in Terrain zooms and paints nothing, and one finger pans in Move view. The published map stays untouched. |
| `tests/e2e/a11y-map-editor.spec.ts` | axe (serious / critical) on the Map tools drawer and the board in every tool, the draft bar, the Discard confirm, a selected object, a selected wall run, a selected area, a polygon area being drawn, the Furnish result line, and the Resize dialog. On both tablet viewports in a touch context: no sideways scroll; tool, draft bar, History, wall tool and wall kind buttons are 44 px; axe again. |

The AI furnishing never calls Claude: the e2e backend has no `ANTHROPIC_API_KEY`, so Furnish takes the keyword path and
the specs check its line, "Claude isn’t set up on this server, so the keyword furnisher placed N objects. Undo takes it
all back."

## Existing specs on the draft flow

- `tests/e2e/combat-map-edit.spec.ts`: the tool lists now include Select, Walls, Areas and Furnish in
  `edit-tools-panel.tsx`'s order (painted: Move view, Select, Terrain, Objects, Walls, Areas, Furnish, Block sight, Erase
  terrain, Clear sight; image: Move view, Select, Walls, Block sight, Clear sight). The first test ends by checking that
  the published map is empty while the draft holds every edit, then Publishes and checks the published map.
- `tests/e2e/sprite-edit.spec.ts`: reads the draft while editing, Publishes through the draft bar before the player
  looks, and publishes after the server-side `moveObject` that uncovers the Wolf. The player's own token is found by its
  HUD name ("Ash (your character)…"); "Open Ash’s sheet" is the party list's button, outside the board. The first player
  assertion waits up to 30 s (the HUD loads slowly on a busy host).

## Notes for spec writers

- **Publish and Discard are optimistic.** The draft bar's "Players see this map as it is" shows before the server's
  Publish has run (seconds on a busy host). Poll `combatMapDraft.status` to `null` before reading the published map.
- **A drag in Walls · Draw adds one straight segment to the run being drawn; Done ends it** (ME8 by design: "drag for
  one straight wall" means one segment). It does not finish the run.
- **Furnish's room** starts as the area selected with Areas, if any ("Room: 4 x 4 squares, a terrain area.").
- **Touch through CDP**: a tap that starts within about 300 ms of a touch drag's end gets pointer and touch events but
  no click in headless Chromium (logged: pointerdown, pointerup, touchend on the button, never click). The spec's
  `Finger` pauses 400 ms after each drag or pinch, as a hand would. A Playwright `locator.tap()` after the spec's own
  CDP touches also lost its click once, so buttons are tapped through the same CDP session (`Finger.press`). Not seen
  on a real device; worth a check on an iPad / Android tablet.
- The page in Edit is taller than a tablet screen (the tool column): scroll the board into view before each gesture.

## Results

`E2E_REUSE_SERVERS=1`, `--workers=2`, on a shared, loaded host:

- The six specs above pass (walls 1, live draft 1, touch 1, run twice in parallel too, a11y 2, combat-map-edit 2,
  sprite-edit 2). Failures seen along the way were sign-in timeouts and a `userPreferences` write conflict from two
  parallel sign-ins of the same test account (`signInAsTestGm` in `tests/e2e/fixtures.ts`), gone on rerun.
- `combat-map-generate`, `combat-map-shell`, `combat-maps`, `combat-map-hidpi`, `map-zoom-scrollbars` pass (the last
  two failed once under load: a 122 ms main-thread task, a backend function timeout).

## Other map specs that still assume edits land on the published map (outside ME13's owns)

Fixed after ME13 (fix/map-e2e-drafts): combat-light-uploaded, combat-map-flow (both viewports, also the campfire step), combat-vision and area-overlay read the draft and publish before the player part; fixtures.ts signInAsTestGm writes only changed preferences, one at a time.

| spec | line | why it fails | fix |
|---|---|---|---|
| `tests/e2e/combat-light-uploaded.spec.ts` | 63, 83 | `get` reads `combatMaps.get` without `draft: true`; the editor wrote the draft | read `draft: true` while editing, Publish (draft bar or `combatMapDraft.publish`) before the player part |
| `tests/e2e/combat-map-flow.spec.ts` | 149 (both viewports) | polls the published map's `cells` right after a stroke in the editor | `draft: true`, then Publish before going live |
| `tests/e2e/combat-vision.spec.ts` | 72-73, then 133 | `combatMapEdit.paintCells` and `addObject` (the blocker wall and the wall torch) now write a draft, so the player never sees the torch switch | `combatMapDraft.publish` after the seeding mutations |
| `tests/e2e/area-overlay.spec.ts` | 133 | looks for the player's token as "Open Ash’s sheet" on the board; the board's token is "Ash (your character): actions…" (that name is the party list's button) | `/^Ash \(your character\)/`, as `combat-vision` and `sprite-edit` do |
