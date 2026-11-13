# TASK PH-IMPORT2: phone photo import matches the website's PS2 flags and review fields

Beads dcm-5k8f and dcm-07u2. Phone app only (`apps/mobile`); no server or website change. Follows
`docs/tasks/TASK-PH-IMPORT.md`; the website's behaviour is `docs/tasks/TASK-PS2.md` and `TASK-PI2.md`.

## 1. Flags and the unreachable importer (dcm-5k8f)

Already on the phone after PH-IMPORT (checked, unchanged): the red notes "Couldn't read this: fill it in.", "Not sure
this is right: check it against the sheet." and "Read as “X”, which matched nothing: choose it." (same priority as the
website: unmatched, unreadable, uncertain), the intro line with "Fields in red need your input." and the blank-form note
"Claude couldn’t read anything from these photos. Fill in the sheet by hand."

Added in `photo-import/flow.tsx`, as the website's `flow.tsx`:

- On `PHOTO_IMPORT_UNREACHABLE` (`unreachableReasonOf` from `src/lib/errors/photoImport.ts`) the error's message
  ("Importer can't be reached: <reason>.") shows in the alert, the photos are not discarded, and "Read photos" becomes
  "Try again". Try again calls `photoImport.read` again without uploading.
- Changing the photo list (Choose photos, Take photo, Remove) or Cancel discards the kept photos first; Read photos comes
  back. Any other error discards the photos, as before.

## 2. The missing review fields (dcm-07u2)

`photo-import/review.tsx` now has the website's remaining fields, each with its flag note (paths as the website's):

- **Gender / pronouns** (`pronouns`), labelled with `pronounsFieldLabel(undefined)` ("Gender") as the website.
- **Ancestry type**: Single ancestry / Mixed ancestry buttons. Switching clears the ancestry (as the website's select).
  Mixed shows First ancestry (`ancestry.first`) and Second ancestry (`ancestry.second`); single shows Ancestry
  (`ancestry.id`). A shapeshifter draft shows the type row only, as the website.
- **Secondary weapon** (`secondaryWeaponId`) with a None button, filtered like the primary (tier, class). **Armor** also
  got None (`withOptional` removes the key, as the website).
- **Gold**: Handfuls of gold (`gold.handfuls`), Bags of gold (`gold.bags`) as number fields (unreadable ones open empty,
  NaN, so Save waits) and a Chest of gold checkbox (`gold.chest`, red with its note when flagged).
- **Inventory (one item per line)** (`inventory`): multi-line text; lines are trimmed, blank lines dropped.
- **Description** (`description`): multi-line text.

Choice rows (`PickRow`) now carry their label as `accessibilityLabel`, so a row is findable by name.

## Tests

`apps/mobile/test/features/party-create/photo-import.test.tsx`:

- Flagged pronouns, mixed ancestry (unmatched first), secondary weapon (unmatched), unreadable handfuls, unsure chest and
  description: notes shown, Save disabled until fixed, then the saved draft carries the new values (inventory split by
  line).
- None clears secondary weapon and armor; the ancestry type switches mixed and back.
- Unreachable read: the reason shows, Try again replaces Read photos, reads again without uploading or discarding, and a
  blank result shows the blank-form note.
- Removing a photo after an unreachable read discards the kept photos and brings back Read photos.

## Defaulted questions

- The phone's ancestry type is two buttons, not a select; picking the type already chosen changes nothing.
- The mixed ancestry's `name` stays as read (empty when switched to mixed), as the website: neither review shows a name
  field for it.
- The chest is a checkbox drawn like the domain card boxes (no new component).

## Gaps (not phone work)

- None found: every field the website's review edits is now on the phone. The website has no Shapeshifter ancestry
  control either.
