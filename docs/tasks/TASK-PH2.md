# TASK-PH2: Phone: effect editor

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer PH2, bead dcm-jh6d.73. Branch `ph2-phone-effects` from
`hb-integration` (master plus HB12b, HB16, HB19, HB20, PH1).

## Goal

On the phone the GM edits a card's, feature's or item's effect as on the website: add, remove and reorder uses, steps and
conditions, edit dice, amounts, costs, ranges, durations, triggers, targets and choices, and try it before saving.

## Done

All in `apps/mobile/src/features/homebrew/effect-editor/`. State, forms, labels, summaries, checks, starting points and the
test run are the shared ones in `src/lib/homebrew/editor`; the phone adds only how an effect is cut into screens.

- **On the entry's screen** (`index.tsx`, `EffectsPanel`, props unchanged): each use in words, Edit effects, one Save effects
  and Discard changes, what to fix (each line opens the part it is about). An entry without effects: Start from (nothing, or
  one of the five starting points) and Add effects; items get the starting points too. A built-in feature says whether its
  own code runs, and what saving would change.
- **The forms** (`forms.tsx`, `fields.tsx`, `questions.tsx`): full screen, one part at a time. A use, a step and a nested part
  each open as their own screen with their name, place ("Use 1, step 2") and summary in words. Back (also Android's) returns
  to the screen before, where it was scrolled to; from deeper down "Whole effect" goes to the start. Dice, amounts and other
  small parts are edited where they stand (`fitsInline`, `parts.ts`).
- **Every descriptor shape has a form**, as on the website: one renderer per shape, sections of a use, Add a part, Remove. Up
  to six choices are chips; more open as a list with help and, over ten, a search. Lists have Up, Down, Copy and Remove.
  A fixed marker (`actor: companion`, `keyword: fire`) is shown and can be removed; the website hides it.
- **Try it** (`test-run.tsx`): the shared test run with sample dice; the runners are loaded on the first run.
- **Never lost** (`draft.ts`): the draft is an override over the live text. Opened and undone it is the same text, and
  nothing is sent. It stays through HOMEBREW_CHANGED, a failed write and a lost connection. Effects someone else saved
  meanwhile are shown beside the draft, and Save waits for "Keep my effects" or "Use the saved effects".
- **What can't be shown**: a text that is no effect is left alone and says so (the website offers "Add effects" over it). A
  field the vocabulary does not know is named and kept until the GM removes it; the validator refuses to save it.
- **Checks follow the typing** (`useDeferredValue`); Save waits for the check of the current draft. Only the open part is drawn.
- **Leaving asks first** (`../leave.tsx`, mounted in `../editor.tsx`: the exception to `owns`): while printed fields or effects
  are unsaved, Back, a swipe or a link shows "Unsaved changes" (Keep editing / Leave without saving). Going to another tab
  keeps the screen and its draft, so it does not ask.
- **Access**: controls are at least 44 pt, with names that say where they are ("Move Use 1, step 3 up"); a new screen's title
  gets the screen reader's focus, moves are announced; nothing has a fixed height. iOS insets the form above the keyboard.
  Android reports nothing dependable about a keyboard over a Modal, so there the focused field is scrolled to the top.

## For PH3

```tsx
import { AdversaryEffect } from "../homebrew/effect-editor";

<AdversaryEffect
  feature={feature.name}
  adversaryId={String(links[0]?.entry.adversaryId ?? custom.basedOn ?? "homebrew")}
  entry={links.find((link) => link.feature === i)?.entry}
  book={custom.basedOn === undefined ? undefined : bookEffect(custom.basedOn, feature.name)}
  readOnly={false}
  onChange={(entry) => setEffect(i, entry)}   // null removes it; an entry replaces the link's or adds { feature: i, entry }
/>
```

- One per feature. The block's editor keeps the links (`linkEffects`, `effectsTextOf`) and saves them with the block; there is
  no Save in it. `test/features/homebrew-effects/adversary.test.tsx` has a small block doing exactly this.
- It does not stop the block's Save: check `checkDraft("adversary", entries)` before sending, as the website's editor does.
- Leaving: wrap the editor in `<LeaveGuard unsaved={changed ? "adversary" : null}>` (`../homebrew/leave`).
- `apps/mobile/src/features/homebrew/adversary-entry.tsx` still says that effects are edited on the website. It is not in
  PH3's `owns`; add it.

## Tests

`apps/mobile/test/features/homebrew-effects/`:

- `srd.test.ts`: all 196 card and 277 feature effects open unedited, and are the same text after a change is undone; all 267
  adversaries through `linkEffects` / `effectsTextOf`; every value of all 740 has a form on a reachable screen; no shared
  function is defined again.
- `editor.test.tsx`: nested edits in one write, order, starting points, test run, messages on their field, Back, stale version,
  lost write, offline, another GM's save, unreadable text, leaving, 44 pt, read-only.
- `adversary.test.tsx`: an on-hit condition, an adversary-only step, add / book / remove.
- `leave.test.tsx`: the guard on the real router.

## Checks

- jest `--maxWorkers=2`: the new suites and the related homebrew, homebrew-library, adversaries and shared-imports suites pass
  with the patch below applied (then reverted), except one test that also fails without this tracer:
  `homebrew-library/access.test.tsx`, "adversaries are listed and open in the phone's adversary editor" ("Duplicate
  subscription campaigns:get").
- eslint on the changed files: clean.
- Not run here (GitHub Actions): typecheck, the full jest and vitest suites, the bundle export.
- Not seen on a device or in an emulator: the keyboard (Android above all), scroll position after Back, large text sizes, a
  screen reader, and how fast a large effect types. The check took 5 ms for the largest card and 22 ms for the largest
  adversary's whole list in jest on the laptop.

## Out-of-owns changes needed

**Required**: PH1's editor test mocks the router without `usePreventRemove`, and one test expects the old "edited on the
website" text. Without this patch 9 of its 15 tests fail.

```diff
diff --git a/apps/mobile/test/features/homebrew-library/editor.test.tsx b/apps/mobile/test/features/homebrew-library/editor.test.tsx
index 0eebb18647..2848cdbd7d 100644
--- a/apps/mobile/test/features/homebrew-library/editor.test.tsx
+++ b/apps/mobile/test/features/homebrew-library/editor.test.tsx
@@ -20,6 +20,7 @@ import { armor, card, feature, gmQueries, loot, mounted, weapon } from "./fixtur
 jest.mock("expo-router", () => ({
   useRouter: () => ({ navigate: jest.fn(), push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
   useNavigation: () => ({ isFocused: () => true }),
+  usePreventRemove: jest.fn(),
 }));
 jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));
 jest.mock("../../../src/features/dashboard", () => ({ DashboardScreen: () => null }));
@@ -320,11 +321,11 @@ test.each(GIVEN_LOOT)("loot ($mode) is given to a character under the id its lis
   await waitFor(() => expect(calls).toEqual([{ campaignId: "campaign-1", characterId: "char-1", ref, count: 3, idempotencyKey: expect.any(String) }]));
 });
 
-test("effects are named and left to the website; every control is at least 44 pt high", async () => {
+test("effects are edited here (PH2, test/features/homebrew-effects); every control is at least 44 pt high", async () => {
   const screen = await renderAsGm(mounted(<EntryScreen entryId="weapon-1" type="item" />), {
     queries: gmQueries({ [fn(api.homebrewItems.list)]: { enabled: true, items: [weapon({ effects: "{}" })] } }),
   });
-  expect(screen.getByText("Effects are edited on the website for now.")).toBeTruthy();
+  expect(screen.getByRole("button", { name: "Edit effects" })).toBeTruthy();
   const controls = [...screen.getAllByRole("button"), ...screen.getAllByRole("radio"), screen.getByLabelText("Name"), screen.getByLabelText("Feature text")];
   for (const control of controls) expect(StyleSheet.flatten(control.props.style).minHeight).toBeGreaterThanOrEqual(44);
 });
```

Optional, no patch: `EffectsPanel` gets only true or false from `onSave`, so a refusal is explained under the printed fields
and the panel points there. An `error` prop from the three editors (`writer.error`) would show it in place.

## Open questions

1. **Should the forms for a new entry and the adversary editor ask before leaving too?** Only the entry editors do now.
2. **Remove has no undo** other than Discard changes, as on the website. Should removing a use or a step ask first?
