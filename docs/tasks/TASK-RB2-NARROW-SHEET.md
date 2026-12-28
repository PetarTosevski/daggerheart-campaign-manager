# TASK-RB2-NARROW-SHEET: `characters.sheet` is typed

Plan `.omc/plans/ready-batch-1228.yaml`, tracer RB2. Bead dcm-bxp.28 (H11 follow-up, the narrow step of rule 7).
Status: Review.

## What changed

- `convex/tables/characters.ts`: `sheet: v.any()` is now `sheet: storedSheetValidator` (`{ schemaVersion, ...sheet }`).
- Every production write already went through `storedSheet` (`saveSheet`, the undo restore, character creation and
  import), so no function changed.
- `tests/convex/schema-guard.test.ts`: `characters.sheet` left the pending-narrow list (three blobs remain:
  `codexEntries.data`, `frameTrackers.data`, `maps.data`).

## Before narrowing (2026-12-28)

`migrations/characters:auditSheets` (read only, `reset: true`), user-approved for production:

| Deployment | Characters | Rows that fail `storedSheetValidator` |
| --- | --- | --- |
| production | 7 | 0 |
| dev (`descriptive-dinosaur-608`) | 11 | 0 |

`migrations/characters:versionSheets` shows `success` on production.

## What this means for old sheets

- A version 1 sheet (no `schemaVersion`, string inventory) can no longer be stored. `readSheet` still upgrades one,
  because an `actionLog.before` blob may hold it; `versionSheets` now leaves every stored row as it is.
- A stored sheet can still be unreadable: `characterSheetSchema` (zod) is stricter than the Convex validator (level
  cap, limits). Such a row still reads as corrupt (`corrupt: true`, `CHARACTER_CORRUPT`).

## Tests

- New helper `stubSheet(patch?)` in `tests/convex/helpers.ts`: a whole level-1 sheet in its stored form, for tests
  that insert a character row by hand (they used `sheet: {}` or `{ name }`).
- Corrupt-sheet tests now store a sheet over the level cap (`level: 99`) instead of a shapeless blob.
- Removed: "intents on an unmigrated version 1 sheet" (`character-intents.test.ts`), which needed a stored version 1
  row. The version 1 upgrade is asserted on `readSheet` directly in `characters.test.ts`.

## Deploying

The schema push validates every existing row. The audit says every row passes on production and dev; if a push is
ever refused, run the audit again on that deployment and repair the rows it names.
