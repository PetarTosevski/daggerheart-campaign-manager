# TASK PI2: the review's advancement grid, exact card count and Take photo (dcm-d5tz.2)

Plan `.omc/plans/import-advancements.yaml`, wave 2. Builds on PI1 (`docs/tasks/TASK-PI1.md`): the draft's
`advancementTicks` and `multiclass`, and the helpers in `src/lib/import/advancements.ts`.

## What changed

- **Advancement grid** (`src/components/party/import/advancement-grid.tsx`). The paper sheet's level-up page, one
  fieldset per tier the level reaches. A tier that no longer applies is also shown while it still has ticks, so they can
  be unticked.
  - Each option has one box per slot (`OPTION_RULES`). Proficiency and Multiclass have one wide box that takes both of a
    level's picks.
  - A "k of n picks" line shows `picksTicked` / `picksNeeded`. An unticked box that would go past the tier's picks is
    disabled; a ticked box can always be unticked.
  - Boxes Claude flagged (`advancementTicks.<i>` in `unreadable` / `uncertain`) are red, `aria-invalid`, and their
    note describes them. A flag stays with the box Claude read, not with the tick's position, so editing other ticks
    doesn't move it. A flag on the whole list (`advancementTicks`) puts the note on the grid.
  - A `traits` tick gets two trait buttons. A trait another traits box of the same tier took is disabled there.
  - An `experiences` tick gets two buttons from the review's Experience list, stored as positions. Removing an
    Experience drops it from the targets and moves later positions up.
  - A `multiclass` tick opens the multiclass chooser: class, a domain the own class lacks, foundation card and, when
    both subclasses have one, the Spellcast trait. `draft.multiclass` is set only once class, domain and subclass are
    chosen. A `multiclass` flag makes the chooser red until it is set.
- **Domain cards** (`review.tsx`):
  - The list shows "k of n chosen" (`importCardsAllowed`). Once the count is full, unticked cards are disabled.
  - With a multiclass tick, the multiclass domain's cards are listed at Book reach (`unlockLevel`).
  - A chosen card the class or level no longer reaches stays listed as "out of reach: untick it".
  - Cards from card photos (`photoCards`) say "From a card photo"; an unsure one is red with a check-it note.
  - A card name that matched nothing on a card photo (`unmatched` field `photoCards`) is listed like the sheet's misses.
- **Experiences**: a level 2+ draft has one empty row for each missing achievement Experience, and a line says how many
  the level has.
- **Save** stays disabled until `importProblem` is null: exact picks per tier, exact card count, Experiences, targets and
  the level-up rules (all from PI1).
- **Take photo** (`camera-capture.tsx`), beside "Choose photos":
  - Touch device (`(pointer: coarse)`): a hidden file input with `capture="environment"` behind a glass button, which
    opens the camera app.
  - Mouse device: a native modal `<dialog>` with a live preview (`getUserMedia`, rear camera preferred), Capture and
    Done. Each frame becomes a JPEG (at most 2000 px on the long side) and joins the photo list. The stream stops when
    the dialog closes. The dialog's `close` / `cancel` events don't propagate, so the import modal stays open.
  - Errors: no camera API, permission denied, no camera, or a busy camera each show a message in the dialog that points
    to Choose photos.
  - The button is disabled once the list holds `MAX_PHOTOS`.
- **Photo list** (`flow.tsx`): chosen and taken photos add to one list, up to `MAX_PHOTOS`; extras are left out with a
  message. Each row has a Remove button, and choosing the same file again works. Changing the list discards the photos
  the server kept for Try again. The intro mentions domain card photos.

## Outside owns

- `src/lib/import/sheet.ts` `importProblem`: it checked the draft with `newId = () => "check"`, so every Experience got
  the same id. As a result, any `experiences` tick failed "Choose two different Experiences" in the review, and Save
  could never be enabled. It now hands out `check-0`, `check-1`, … The server's save was not affected (it uses random
  ids). This is a one-line fix in a PI1 file.

## Tests

- `tests/unit/photo-import-advancements.test.tsx`:
  - A level 3 draft shows only tier 2's grid. A fifth pick or a fifth card can't be ticked, and Save waits for exactly
    four of each. A "domainCard" tick raises the count to five.
  - Flagged boxes and the traits chooser.
  - The Experiences chooser.
  - The multiclass chooser, which brings its domain's cards into reach.
  - Card-photo cards, sure and unsure.
- `tests/unit/photo-import-camera.test.tsx`:
  - On touch, `capture="environment"`.
  - On a mouse device with a mocked `getUserMedia`: the live preview, Capture adds a file to the flow's list, and Done
    stops the tracks.
  - A denied permission shows the message and keeps the picker.
  - The button is disabled when the list is full.
- `tests/unit/photo-import-review.test.tsx`: two assertions adjusted. The Domain cards fieldset's description now also
  holds the count, and the rules problem is checked as Save's description, because "Tier 3" now also appears in the
  grid.

Axe: the unit tests have no axe runner (`@axe-core/playwright` only), and the e2e backend has no `ANTHROPIC_API_KEY`,
so photo import is hidden there (`tests/e2e/photo-import.spec.ts`). Reaching the review would need a stubbed read
action in the e2e backend, so no axe run was added. The new controls carry roles, labels, `aria-invalid` and
descriptions, and the unit tests check them by role and name.
