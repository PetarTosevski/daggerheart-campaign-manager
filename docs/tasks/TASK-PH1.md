# TASK-PH1: Phone: Homebrew library and printed fields

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer PH1, bead dcm-jh6d.73 (user answer Q6). Branch
`ph1-phone-library` from `hb-integration` (master plus HB12b, HB16, HB19, HB20).

## Goal

On the phone the GM opens Homebrew, lists entries by type, copies or creates cards, features, weapons, armor, loot and
consumables, edits every printed field, switches replace / beside, archives, restores and gives features and loot to
characters, with the website's server functions. The phone sheet's inventory uses the loot list.

## Done

- **Routes** `(gm)/homebrew`, `homebrew/[type]/copy`, `/new`, `/[entryId]` (type: card, feature, item, adversary). Each is
  guarded on its own (`gate.tsx`), on top of the `(gm)` group's guard: a player gets the dashboard and subscribes to nothing
  of the GM's; the GM and co-GMs get the screen only while `homebrew.library` says the switch is on. That is the campaign
  GM's switch, as on the server, so a co-GM follows it whatever their own is.
- **Way in**: "Open Homebrew" in Campaign settings, shown only while the switch is on (`link.tsx`).
- **Library** (`library.tsx`): the website's four types with counts, name search, archived entries, status.
- **Copy** (`copy.tsx`, `book.ts`): replace or beside, search in the book; an original that has a live copy says so.
  **New** (`new.tsx`): every printed field of the type.
- **Editor** (`editor.tsx`, `card-` / `feature-` / `item-editor.tsx`): printed fields with one Save, which sends one field per
  write, each on the version the previous one wrote; mode, Archive / Restore, holders, earlier versions with Restore.
- **Typed text is never lost** (`draft.ts`, `notices.tsx`): edits are overrides over the live entry.
  - HOMEBREW_CHANGED or a failed write: the shared message, that the text is still there, and what to do.
  - A field someone else saved while it was being edited: the saved value is shown with "Keep what I typed" / "Use the saved
    one"; Save waits for the choice. (The website overwrites it.)
  - Offline: fields stay open, Save waits and says why; a write already sent says that it waits for the connection.
- **Give** (`give.tsx`): a beside or new feature, also in place of one (`replaceableFeatures`), and Take back; loot and
  consumables, 1 to 5 (`inventory.give`).
- **Adversaries**: listed; one opens in the phone's existing `CustomEditor` (its folder is untouched). Copying and making
  one stays on the Adversaries page, which the library links to.
- **Sheet inventory** (`sheet/inventory/**`, `story.tsx`): a line of the list shows the campaign's name, count, text and
  source; Use (optimistic) for a consumable; "Add from the loot list" (owner) or "Give from the loot list" (GM) opens a
  sheet with search, kind, rarity and how many. **It needs the one-line patch below.**
- **Limits and messages**: no limit is written in apps/mobile. `weaponDamageProblem` checks damage as it is typed; every
  other range is refused by the server with its message.
- **Access**: 44 pt controls, labels, live regions for notices, wrapping rows without fixed heights, and forms that stay
  above the keyboard (`keyboard.tsx`; iOS insets, Android measured overlap).

## For PH2

Replace the body of `apps/mobile/src/features/homebrew/effect-editor/index.tsx`; keep the export and `EffectsPanelProps`
(`kind`, `text`, `effectId`, `builtIn?`, `replacing`, `readOnly`, `busy`, `onSave(text) => Promise<boolean>`). The three
editors already mount it and pass a working `onSave` (field `effects`, live version). For now it says whether there are
effects and that they are edited on the website. Reusable: `FormScroll`, `TextField`, `WriteNotice`, `styles`; `ChoiceRow`
from settings.

## Checks

- jest `--maxWorkers=2`: `test/features/homebrew-library` (new: access, editor, make, inventory) and the related homebrew,
  sheet, adversaries, campaign-settings, theme, routes, gm-stubs and shared-imports suites: pass, with the patch below
  applied and then reverted.
- eslint on the changed files: clean.
- Not run here (GitHub Actions): typecheck, the full jest and vitest suites.
- Not seen on a device or in an emulator: the keyboard on Android and iOS, large text sizes, a screen reader.

## Out-of-owns changes needed

1. **Required**, or the sheet's inventory has no loot list, Use or Give (`characterId` is optional so the branch compiles
   without it):

```diff
diff --git a/apps/mobile/src/features/sheet/index.tsx b/apps/mobile/src/features/sheet/index.tsx
--- a/apps/mobile/src/features/sheet/index.tsx
+++ b/apps/mobile/src/features/sheet/index.tsx
@@ -225,6 +225,7 @@ function LoadedSheet({
       {page === "story" ? (
         <StorySection
           canEdit={canEdit}
+          characterId={character._id}
           onAddExperience={(name) => void run(() => addExperience({ characterId: character._id, name }))}
           onAddItem={(name) => void run(() => addItem({ characterId: character._id, name }))}
           onChest={(chest) => void run(() => setChest({ characterId: character._id, chest }))}
```

2. Optional, no patch: `src/components/homebrew/items/list.ts` and `srdFeatures()` (`features/index.tsx`) import through
   `@/`, so Metro can't load them and the phone lists the book itself (`book.ts`: names and details, no rule). Moving both
   to `src/lib/homebrew` would leave one list. The card and feature limits live in `convex/homebrewCards.ts` and
   `convex/homebrewFeatures.ts`; in `src/lib/homebrew/limits.ts` both apps could show them before saving.

## Open questions

1. **Weapons, armor and loot share the "Items" type**, as on the website; each row says which it is. Separate types?
2. **Leaving an editor drops unsaved text** without asking, as on the website. Should the phone ask first?
3. **The Adversaries page has no link to Homebrew** on the phone (Q2 a names one; the folder was off limits). PH3?
4. **A stale save in the adversary editor** keeps the text but also the old version, so saving again refuses until it is
   reopened (HB19's editor). PH3?
