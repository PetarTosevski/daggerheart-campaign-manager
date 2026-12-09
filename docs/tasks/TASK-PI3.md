# TASK PI3: the photo import review's answers A1, A2 and A5 (dcm-d5tz.3)

Plan `.omc/plans/import-advancements.yaml`, wave 3. Builds on PI2 (`docs/tasks/TASK-PI2.md`). The user answered
PI2's defaulted questions on 2026-11-14 (`.omc/plans/overnight-questions.md`, "Afk 2026-11-13"); A1, A2 and A5
changed. Only `src/components/party/import/review.tsx` changed; the server checks (`importProblem`,
`sheetFromImport`) are as before and still refuse what the form now leaves out.

## What changed

- **A1: tiers the level no longer reaches.** Before, their ticks stayed in the grid with "Tier N opens at level M:
  untick these" and blocked Save. Now the form leaves out every tick of a tier above the level's tier
  (`tierForLevel`): the grid doesn't show them, the counts and checks don't see them, and Save doesn't send them.
  - They stay in the form's state. Typing a level ("1" on the way to "10") loses nothing, and raising the level again
    brings them back. Grid edits keep them (`onTicks` appends them).
  - While the level field isn't a whole number nothing is left out, so the grid's "untick these" text can still show
    then.
- **A2: domain cards out of reach.** Before, a chosen card the class or level didn't reach stayed listed as "out of
  reach: untick it" and counted. Now it is not listed, not counted ("k of n chosen") and not saved. A note in the
  cards group names it: "Left out, out of the class's or level's reach: Deadly Focus." It stays in state, so it comes
  back if the class or level reaches it again (a corrected class, say).
- **A5: removing an Experience an advancement raised.** Before, Remove dropped it from the "experiences" tick's targets
  at once. Now Remove on an Experience that a reached "experiences" tick targets opens an inline question under the
  row ("The tier 2 Experiences advancement raised “Sellsword”…", `role="alert"`) with **Remove anyway** and **Keep**.
  Remove anyway removes it and drops it from the tick's targets (later positions move up, as before). The tick then
  has one target and Save waits for the GM to choose another. Experiences no tick raised are removed at once.

The draft the form checks and saves is `reviewed`: the draft without the left-out ticks and cards.

## Tests

`tests/unit/photo-import-advancements.test.tsx`: one test each for A1, A2 and A5. All three fail on the PI2 form.
`tests/e2e/photo-import.spec.ts` passes (it covers only the button without an API key; the review form needs a model
reply, so unit tests cover it).
