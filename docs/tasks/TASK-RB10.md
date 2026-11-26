# TASK-RB10: Phone import ancestry switch keeps the pick

Status: Review. Bead dcm-q7gs. Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB10. User answer L1 (2026-11-14,
`.omc/plans/overnight-questions.md`): switching the ancestry type on the phone's photo-import review keeps the first
pick.

## Problem

The phone's photo-import review (`apps/mobile/src/features/party/create/photo-import/review.tsx`) cleared the ancestry
when the player switched between Single ancestry and Mixed ancestry, as the website's select does
(`src/components/party/import/review.tsx`). A player who had the right ancestry and wanted to add a second one had to
pick it again.

## Design

- `switchAncestryKind(ancestry, kind)` (module-private in `review.tsx`):
  - Single -> Mixed: `{ kind: "mixed", first: <the single id>, second: "", name: "" }`.
  - Mixed -> Single: `{ kind: "single", id: <the first pick> }` (the second pick and the mixed name are dropped).
  - The current type: the ancestry unchanged.
- The Ancestry type row calls it through the functional `setDraft` updater, so it reads the latest draft; no effects.
- An empty pick stays empty, so Save still waits for the ancestries the draft check needs.

## Website

Unchanged (read only for this tracer): its select still clears the ancestry on a switch. Matching it to L1 is a
separate change if wanted.

## Tests

`apps/mobile/test/features/party-create/photo-import.test.tsx`:

- Single -> Mixed keeps the single ancestry (Dwarf) as the first pick; picking Elf as second saves
  `{ kind: "mixed", first: "dwarf", second: "elf", name: "" }`.
- Mixed -> Single keeps the first pick: an Elf / Dwarf draft switched to Single saves `{ kind: "single", id: "elf" }`.
- The existing switch test (Single -> Mixed -> Single, then pick) still passes.
