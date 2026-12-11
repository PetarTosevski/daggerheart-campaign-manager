# TASK-RD3: Overseer e2e, axe and tablet cases, visual pass

Plan `.omc/plans/ready-batch-1211.yaml`, tracer RD3; bead dcm-comj.1 (parent dcm-comj).

## What landed

- `tests/e2e/journal-overseer.spec.ts` (new, serial, one campaign from `gmAndPlayer`):
  - the GM sees the Overseer sub-tab with its empty state;
  - a player has no Overseer sub-tab, and `?tab=overseer` opens Sessions;
  - Connect shows the `dh1.` code once: Done and a reload hide it, the connection stays listed;
  - `GET /notetaker/v1/connection` with the code's token names the campaign;
  - a `session.start` and a `segments` delivery POSTed to `/notetaker/v1/deliveries` appear in the open tab without a
    reload (list item with Live, heading with Recording, transcript lines with time, Room / Call and speaker);
  - a repeated delivery (same idempotency key) answers `duplicate: true` and adds no line;
  - notes, then summary and `session.end`, arrive live (Live notes, Summary on parchment, Notes during play, Ended);
  - a revoked code gets 401.
  The test plays the notetaker with `fetch()`: the token comes from the code, the origin is the local backend's
  HTTP-actions port (Convex port + 1, as `readEmailedCode`). Screenshots: `test-results/visual/RD3/`.
- `tests/e2e/a11y-play.spec.ts`: an Overseer case (GM): axe on the empty tab, the new code, a live session with
  transcript and notes, an ended session with its summary, and the delete confirm.
- `tests/e2e/hud-tablet.spec.ts`: an Overseer case at 1024 x 768 and 768 x 1024 on a touch screen: no sideways
  scroll, 44 px tabs, session items, Connect, Revoke, Delete, code field, Copy and Done; axe.

## Visual pass against reference/designs/journal/journal_views.jpg

There is no Overseer board; the tab reuses the Sessions layout, so it was compared with the Sessions views of the
board (left list, session heading, centre card, right column of label cards, parchment recap).

Fixed (`src/components/journal/overseer/overseer.css`):
- The session title was 28 px; the board's (and `session-head.css` `.js-head-title`) is 32 px. Now 32 px.
- Notes and summary items had no bullets (the global reset removes them); the board's lists on parchment (GM prep)
  show bullets. Now `list-style: disc`, as `plan.css` does.

Matches the board already: the list items (`.ov-item` = `.js-item`: 56 px, 12 px radius, gold border when current,
Live chip right), the uppercase label over the list, the meta line over the serif heading with its chip, the card
title in gold serif, the uppercase card labels in the right column, the summary on parchment like the recap.

Left as is (see Open questions):
- List items have no number badge (`.js-n`): an Overseer session has no number of its own.
- Transcript rows use the serif 17 px of the recap, not the log rows' sans 15 px bold title with an icon disc.
- No '+ Plan session' style dashed button: Connect is a full-width confirm button inside its own card.

## Open questions

1. Should a transcript line look like a session log row (sans, round icon per channel) or stay serif like the recap?
   The board has no transcript; kept serif.
2. Should a linked Overseer session show the D10 session's number as a badge in the list (like `.js-n`)? Today the
   date line says 'Session N'; kept.
3. 'Connect notetaker' is a confirm (purple) button; the board's nearest equivalent, '+ Plan session 8', is a dashed
   neutral button. Kept, since connecting is the tab's main action and not an add-row action.
