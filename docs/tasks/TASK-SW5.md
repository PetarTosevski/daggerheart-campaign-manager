# TASK-SW5: Homebrew loose ends

Status: Review. Plan: `.omc/plans/solid-website.yaml`, tracer SW5; beads dcm-jh6d.73.1, .73.2, .73.3. Branch
`sw5-homebrew-loose-ends` from master.

## Done

- **Rate limit** (`homebrewEdit` in `convex/lib/functions.ts`): one token bucket per user, 120 writes per minute with
  bursts of 240, on all 29 mutations of `homebrewCards`, `homebrewFeatures`, `homebrewItems` and `customAdversaries`.
  The editors send one write per changed field: one Save is at most 10 writes, and fast tabbing is one or two a second.
- **Deleting a homebrew adversary** (`customAdversaries.remove`; reported during the tracer, confirmed): the row went but
  `campaigns.homebrewCounts.adversaries` and its `homebrewRevisions` stayed, so 100 create-and-delete rounds ended in
  HOMEBREW_LIMIT. It now lowers the count (only for a block that was counted: it has a `mode`) and deletes the versions
  (`saveRevision` keeps 10; the read is bounded).
- **Switched-off built-ins on the website**: the features panel hides the Hope feature and class actions with
  `builtInKeyOff(overlay, key)`, and its moon-die chip and the Lunar Phases section read the overlay in their scope.
  State already on the sheet (a held Rally Die, active effects) still shows and ends.
- **Library**: `docs/tasks/patches/HB13-library.diff` applied; items open their editor. Features stay with HB12b.
- **E2e specs**: each homebrew spec turns the `homebrew` switch on (a no-op when it is on) and leaves it on, so none can
  switch it off under another. No other spec reads or expects the switch at its default.
- Tests: `tests/convex/homebrew-rate-limit.test.ts` (also the delete fix: the only convex test file SW5 owns),
  `tests/unit/homebrew/built-in-panel.test.tsx`, one item case in `tests/unit/homebrew/library.test.tsx`.

## Not done

- **Phone** (features panel, Lunar section, dice box): the phone app reads no homebrew at all (no `homebrew.content`
  subscription, no overlay). HB19 adds it; these three belong there.
- **Damage calculator** (`src/app/(gm)/campaigns/[campaignId]/party/[characterId]/damage-calculator.tsx`, outside
  `owns`): one line, `currentPhase(sheet, { hopeAndFear, ikonis: false, overlay })` with
  `const overlay = useHomebrewOverlay();`. Until then a New moon die placed before the switch still offers "Spend a Hope
  to negate" there.
- **`tests/e2e/owner.ts`** (outside `owns`): its comment says feature switches are restored in `finally`; `homebrew` is
  now the exception.
- Campaigns that deleted homebrew adversaries before this fix keep a count that is too high, and the orphaned versions
  stay until the campaign is purged.

## E2e results (2026-12-25, shared machine under load)

- `--workers=2`, all 7 specs, 7 runs: **never 7 of 7**. Passes per run: 0, 4, 3, 5, 5, 5, 4. Each spec passed at least once in
  these runs except `homebrew-effect-editor`, which passed alone. Control with `--workers=1`: 5 of 7.
- No failure was FEATURE_OFF or an assertion about homebrew. Two causes, both outside this tracer:
  1. The local backend's 1 s function limit ("Function execution timed out") on heavy functions (`combatCards.useCard`,
     `combatTokens.move`, `homebrewFeatures.create`).
  2. A race in `signInAsTestGm` (`tests/e2e/fixtures.ts`), seen in the control's two failures: the sign-in page focuses its
     password form's first field in an effect (`src/app/signin/password-form.tsx:81`), and when that lands during the
     helper's `fill` the email goes into that form and the test form stays empty. The helper then returns without a word. Fix:
     fill until `toHaveValue(email)` holds, and throw when no token arrives.
- The acceptance line stays open until a run on a quiet machine passes 7 of 7.
