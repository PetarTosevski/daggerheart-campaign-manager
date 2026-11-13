# Combat Map: design brief for the missing board parts

For Claude Design. Extend the existing board `reference/designs/project/Combat.dc.html`;
keep its look (dark teal cards, Cinzel headings, gold accent `#e3b45a`, square 5-ft grid,
painted map renderer, token style, header with GM Fear and the campaign nav).
Issue: `dcm-bxp.32`. Rules decided with the user on 2026-10-19.

## What the board already has (keep)

- Scene card: describe the battlefield, Small / Medium / Large, Generate, "Another version",
  Stop, "Use my own map image".
- Combatants card: add the party, the session encounter, adversaries sent from the
  Adversaries tab, custom tokens.
- Selected-token card: HP and Stress pips, conditions, side, size, remove.
- Map: drag to move (snaps to the grid), pan, zoom, Fit, names, range circles
  (Melee 1, Very Close 3, Close 6, Far 12 squares; Core Book p.103).

## What to add

### 1. Several maps per campaign

A map list (or switcher) for the campaign: name, thumbnail, size. The GM creates, renames,
duplicates and deletes maps and marks one as **live**: the map the party sees. Show which
map is live, in the list and in the header line.

### 2. Editing a map by hand

The GM can edit a generated layout as well as regenerate it: paint terrain (grass, stone,
water, wall and the rest), place / move / delete objects (trees, rocks, tents, crates…),
and mark what each object does for vision:

- **Blocks sight**: anything big enough to hide behind (walls, trees, tents, boulders).
- **Cover only**: half walls, logs, crates: they do not block sight.

For an uploaded image: resize and realign the grid over the image at any time (square
size, offset), and paint sight-blocking areas on top of the image.

#### 2a. The map editor as built (plan map-editor, epic dcm-5rhs)

Keep these when redrawing the board; details per tool in `docs/tasks/TASK-ME4.md` to `TASK-ME12.md` and
`TASK-MF1.md` to `TASK-MF3.md`.

- **Draft, then Publish.** The GM's first edit of a map starts a draft. The "Edit by hand" card opens with a draft
  bar: "Draft: players still see the published map", **Publish** and **Discard** (Discard asks "Throw away every
  change since the draft began?" with Discard changes / Keep editing). Without a draft it reads "Players see this map
  as it is. Your first edit starts a draft." Players and the GM's Play view see the published map until Publish;
  then everything lands at once. Opening doors, revealing secret doors and switching lights are live play: they
  reach players at once and are not undone.
- **Undo / Redo** (Ctrl / ⌘ + Z, Ctrl / ⌘ + Shift + Z), each button titled with the step it would take back. Publish
  and Discard end the history.
- **Tools**, in this order: ✋ Move view (H), ⬚ Select (V), 🖌 Terrain (B), 🌲 Objects (O), 🧱 Walls (W), ⬠ Areas
  (A), ✨ Furnish, ▦ Block sight, ⌫ Erase terrain, ⌫ Clear sight. An uploaded image keeps Move view, Select, Walls
  and the two sight tools. Plus **⤢ Resize map** (12 to 64 squares wide, 10 to 64 tall, a 3 x 3 anchor, a list of
  what a crop removes).
- **Select**: click, Shift + click or a long-press adds, a box over empty map; drag moves the selection; a selection
  bar with Copy, Paste, Duplicate, Delete and Deselect for touch screens.
- **Terrain**: shapes Brush (Square, Round or Soft tip, size 1 to 5), Fill, Rectangle, Polygon and Line (Path and
  River presets); terrain edges blend.
- **Walls**: modes Draw (tap each corner, Done; a drag adds one straight segment; tap the first corner to close a
  room), Add door, Add window, Edit points (move a corner, mark a split point). Kinds Wall, Door, Window, Secret door,
  Low wall, One-way (with the side sight passes from); styles Default, Stone, Wood, Cave, Hedge. A selected run's
  card: kind, style, Open / Close, Reveal / Hide, Split here, Done, Delete. Players see an unrevealed secret door as
  a plain wall.
- **Areas**: select, move and reshape terrain areas by their handles; New area (Rectangle, Ellipse, Polygon); Add
  point / Remove point; a path's or border's width; terrain and texture of the selected area.
- **Furnish**: draw a room (or tap a closed wall run or an area), name a theme (tavern, crypt, library, temple,
  storeroom, barracks), Furnish. Claude places objects from the map's sprite packs; without Claude the keyword
  furnisher does, and the result line says why. A campaign setting adds the floor or the whole room (inner walls,
  doors). One undo step.
- **Tablets**: every tool takes touch. Two fingers pan and pinch-zoom in every tool, and a second finger cancels a
  stroke, drag or box; one finger pans in Move view. Buttons are 44 px on touch screens.

### 3. Range circles per token

Each token has its own on/off switch for its range circles (PCs and adversaries alike), so
several tokens can show them at once without cluttering the map. Replace the single
global "Ranges" toggle with this; a "hide all circles" button is welcome.

### 4. Facing

Tokens have a facing. The portrait on the token shows the front. A token faces the way
it last moved, and its owner (or the GM) can also turn it with a drag handle on the
token's edge.

### 5. Vision and fog of war

Each **player sees only their own character's view**. Show these states:

- **Vision cone**: forward from the token's facing. Width from Instinct:
  Instinct 0 = 70°, ±15° per point (−1 = 55°, +2 = 100°, +4 = 130°), capped at 180°.
  Never anything behind.
- **Blocked**: sight-blocking terrain and objects cast shadows; nothing behind them is seen.
- **Light by time of day** (from the campaign clock):

| Light | Clear (terrain + tokens) | Dim (faint terrain, **no tokens**) | Dark (nothing) |
|---|---|---|---|
| Day, dawn | whole cone | — | — |
| Dim phases (Nautical Twilight, Nightfall) | whole cone; ranged attacks at disadvantage | — | — |
| Night, no light | Melee | Very Close | beyond |
| Night, torch / lantern | up to Close | Close to Far | beyond |
| Night, Alistair's Torch | up to Far | — | beyond |
| Night, wall torch (map object) | up to Close | Close to Far | beyond |
| Night, campfire (map object) | 12 squares | 12 to 24 squares | beyond |

  Show a small badge for the dim phases ("Dim light: ranged attacks at disadvantage").
  Light sources: a character can carry one (torch, lantern, Alistair's Torch). Map objects
  give light too and **both the GM and players** click them on / off: a **wall torch** lights like a torch (clear to
  Close = 6 squares, dim to Far = 12); a **campfire** lights double that (clear to 12
  squares, dim to 24). Show lit and unlit states.
- **Explored areas** stay faintly visible after the character looks away, but tokens
  there are not shown unless the character can see them now.
- **Hidden in dim light**: tokens in dim light at night are hidden from players. The GM
  asks for a roll; on a success the GM reveals that token to that player. Design the
  GM's "Reveal to…" action and how a revealed token looks to the player.

### 6. GM view

The GM sees the whole map and every token, with a way to **preview what any one PC
sees**. The GM can also reveal or hide areas by hand (a brush or a rectangle), on top of
the automatic vision.

### 7. Player view

A separate view of the same page for players:

- only the live map; no Scene card, no map list, no edit tools;
- the player's own character highlighted; they drag and turn **only their own token**;
- adversary and NPC tokens show a portrait or initials and a name, **never HP, Stress,
  Difficulty or other stats**; other PCs show their public info only;
- range circles available on any token they can see;
- the fog and light rules above, from their character's point of view.

## States to draw

GM with no map · GM editing a map · GM in play (live map, a few tokens with circles on)
· GM previewing a PC's view · player by day · player at night with a torch (a hidden token
in the dim band, one revealed by the GM) · player during a dim phase · the map list · the editor without a draft and with one (the
draft bar), the Discard confirm · drawing a wall run (corner count, Done / Undo corner / Cancel) · a selected wall
run's card · the Furnish result line.
Desktop at 1440 px and a tablet at about 1024 px.
