# TASK-OVERSEER-O3: sending a session again replaces its lines

Plan `.omc/plans/overseer.yaml`, tracer O3 (wave 3, after O1 and O2). Bead dcm-comj; the notetaker's bead mnt-kzr.2.
Status: Review (Convex and unit tests; not yet run against the notetaker build that sends `transcriptVersion`).

## Why

The notetaker now records first and processes after. A finished recording is sent whole with **Send to dualityheart**,
and sent again after the GM names the speakers or transcribes it again. Before this tracer the Overseer kept the first
lines it got per `seq`: a second sending replaced the summary but left the old text and the old speaker names.

## Rules implemented

- **O-D8, contract** (owned by the notetaker: `packages/protocol`, Delivery `segments`): every batch of one whole
  sending carries the same `transcriptVersion` (the time of the sending); a later sending carries a higher one. Live
  batches carry none.
- A batch with a version higher than the session's sets `overseerSessions.transcriptVersion` (and the title, which
  may have changed). The transcript query shows only the lines of that version, so the old lines disappear at once;
  `overseer.dropOldLines` deletes them in batches of 500.
- A batch older than the session's version, and a live batch for a session that has a version, is acknowledged
  (`200`, so the notetaker stops retrying) and changes nothing.
- Lines are unique per (session, version, seq). Index `by_session_version_seq` replaces `by_session_seq`.
- **O-D4, changed:** a notetaker session links to the D10 session that was running while it was recorded (the newest
  one that started before the recording ended and had not ended before it started), not to the one live when its
  first delivery arrives. A live recording still links to the live session.
- The summary's overview keeps its line breaks: the notetaker puts the keynote and the overview on their own lines.

## Schema

Widened only (rule 7): `overseerSessions.transcriptVersion?`, `overseerSegments.transcriptVersion?`. Rows written
before this have neither and read as live lines; no migration.

## Tests

- `tests/convex/overseer.test.ts`: live lines replaced by a whole transcript; a second sending with fewer lines, new
  names and a new title; a second batch of the same sending; an older sending and a live batch dropped; cleanup over
  more than one batch; the link by time (a recording sent after its D10 session ended, and none when nothing ran).
- `tests/unit/overseer-validation.test.ts`: `transcriptVersion` is optional and a positive whole number.

## Not done

- A session from the installed desktop app against production.
- Notes and the summary are not versioned: a sending without a summary leaves the previous summary in place.
