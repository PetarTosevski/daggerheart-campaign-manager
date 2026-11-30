# TASK-OVERSEER-O2: Journal 'Overseer' sub-tab

Plan `.omc/plans/overseer.yaml`, tracer O2 (wave 2, after O1). Bead dcm-comj. Status: Review (unit-tested; not yet
seen in a browser or covered by an e2e / a11y spec).

## Goal

The GM sees the desktop notetaker's sessions in the Journal: a third sub-tab 'Overseer' next to Sessions and Notes.

## Rules implemented

- GM-only (O-D1): `journalTabsFor(isGm)` leaves Overseer out for players and `parseTab('overseer', false)` falls back
  to Sessions; the server answers players FORBIDDEN anyway (O1).
- No board exists for the Overseer; the user asked to follow the UI design as far as possible for now. The tab reuses
  the Journal's Sessions layout and pieces (reference/designs/journal/journal_views.jpg): left column list with the
  selected item ringed in gold and a Live chip, the session heading (meta line, serif title, chip), the centre card
  like the session log, the right column of label cards, the summary on parchment like the recap.
- URL: `?tab=overseer&o=<overseer session id>`; no `o`: the recording session, else the newest.

## What landed (src/components/journal/overseer/)

- Left: 'Notetaker sessions' (newest first, date and the D10 session number, Live chip), then 'Connect notetaker':
  creates a connection and shows its `dh1.` code once with Copy ('Paste this in Notetaker → Settings → Send sessions
  to'), lists connections with last use, Revoke.
- Centre: heading (date and times, profile, title, Recording / Ended chip, 'Recorded during Session N: title' link to
  that session's Log & recap, two-step Delete); 'Transcript' card: time offset, Room / Call chip, the words in the
  Journal serif; pages of 200 lines with 'Show more lines'; follows the newest line while scrolled to the bottom.
- Right: 'Summary' (parchment: overview and sections, once the session ended) and 'Live notes' / 'Notes during play'
  (sections with counts, empty sections left out, the update time).
- Loading, empty and error states; every query under a `SlotBoundary`.

## Tests

`tests/unit/journal-overseer.test.tsx` (list, session view, summary, delete, connect / revoke, tab helpers, offsets);
the existing Journal shell tests still pass.

## Follow-ups

An e2e and a11y / tablet spec for the tab, and a look in the browser against the Journal board.
