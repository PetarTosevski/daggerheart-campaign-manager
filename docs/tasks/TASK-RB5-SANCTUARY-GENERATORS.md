# TASK-RB5-SANCTUARY-GENERATORS: sanctuary and settlement-name dice tables

Plan `.omc/plans/ready-batch-1228.yaml`, tracer RB5. Bead dcm-bxp.17 (answer 8 of 2026-10-30; `TASK-LN-N1.md` Q8,
option a: "build the sanctuary roller and the name generator"). Status: Review.
Frame: Journey to Horizon only (frame-exclusive; the server refuses other frames). GM only.

## Rules

- HF p.174, "Dice tables for creating sanctuaries": "You can also generate sanctuaries by rolling a d20, a d12, two
  d10s, a d8, a d6, and a d4, then comparing the results to the tables below. As before, take what's useful from this
  process and leave the rest." Tables: Trade & Exports (d20), Quirk (d12), Crisis (d10), Drive (d10), Political
  System (d8; 8 is "Multiple (roll twice and combine)"), Size (d6), Population (d4).
- HF p.175, Settlement Name (d100 x 2): "To generate a name for a settlement, sanctuary, or other location, roll a
  d100 twice and combine one element from each result." The book's examples combine in either order (44 Head + 03
  Axe gives "Axehead").

## What was built

- `src/lib/world/sanctuary-tables.ts` (pure): the seven tables and the 100 name rows as printed (short labels only;
  the page's prose and example are not copied), `rollSanctuary`, `sanctuaryLines`, `nameElements` (writes out
  optional parts: "Axe(l)" is Axe and Axel), `rollSettlementName`.
- `convex/trackers/horizon.ts`:
  - `generateSanctuary({ tokenId })`: rolls on the server and adds "Sanctuary roll (HF p.174)" and seven lines under
    the sanctuary marker's notes. `INVALID` when the marker is gone, is not a sanctuary, or the notes (2000
    characters) have no room.
  - `rollSettlementName()`: rolls two d100 and one element of each row; answers the rolls, both rows' elements and
    the name in each order. Stores nothing.
- World page, the selected marker's editor (Horizon campaigns): "Roll a name (d100 x 2)" on every marker, showing
  both rows and a "Name it ..." button per order; "Roll this sanctuary" on sanctuary markers.

## Interpretation to confirm

- A Political System 8 rolls the d8 twice more and rolls a further 8 again. The book does not say what a second 8
  does; this follows the user's answer for the Encounter table's 2 ("no chains").

## Limits

- The roll is not kept as fields, only as text in the notes, which the GM edits ("leave the rest"). A second roll
  is added below the first.
- The name roll picks one element per row by die; the GM can type any other combination from the rows shown.
- The book file is in `.reference-private/` (local, not committed); build and tests do not read it.

## Tests

- `tests/unit/world/sanctuary-tables.test.ts` (7): table sizes, the book's example roll, a Political System 8, the
  100 name rows, optional parts, the "Axehead" example, 00 as the last row.
- `tests/convex/horizon-crawl-answers.test.ts`: the roll in the notes, the three refusals (`INVALID`), the name roll.
- `tests/convex/authz/world.entries.ts`: both functions, GM only.
- `tests/e2e/horizon.spec.ts`: both buttons clicked through; 4 passed on 2026-12-29.
