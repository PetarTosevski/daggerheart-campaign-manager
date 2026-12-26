# TASK-PH3: Phone: adversary editor with effects

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer PH3, bead dcm-jh6d.73 (user answers Q2 a, Q6, Q7 a). Branch
`ph3-phone-adversaries` from `hb-integration` (with PH2).

## Goal

The phone's custom adversary editor gains replace / beside and the effect editor per feature, and the phone tracker offers
"Update numbers".

## Done

`apps/mobile/src/features/adversaries/`, and `../homebrew/adversary-entry.tsx`:

- **Effects per feature** (`editor.tsx`, `feature-effects.tsx`): PH2's `AdversaryEffect` under each feature. The editor
  holds the links and saves them with the block. A rename or a move keeps the effect, a removed feature takes it along.
  `checkDraft` runs before Save and names the feature. Effects without a feature are listed (give to a feature, remove).
  Stored effects that do not read are named and left as they are.
- **Making one**: "Duplicate & edit" (catalogue, environments, one of the campaign's own blocks) and "+ New custom adversary"
  open the editor on a draft; **the block is made by Save**, as on the website (the phone used to make it at once). A copy
  asks whether it sits beside its original (default) or replaces it.
- **The whole block** (`homebrew-controls.tsx`): what it is in this campaign, Replace the original / Sit beside it, Archive,
  Restore, Make it homebrew; on the Adversaries page and on the Homebrew library's entry.
- **Nothing typed is lost** (`block-draft.ts`, `saved-meanwhile.tsx`): edits are overrides over the live block, as in PH1.
  After HOMEBREW_CHANGED the text stays, the new version is taken, the other GM's values show in the fields not being
  edited, and Save works again. The editor names what changed and can show the saved stat block. A field both changed waits
  for "Keep what I typed" / "Use the saved one"; features and effects count as one field. The form is locked while a write
  is on its way.
- **The editor opens over the Adversaries page**, which stays as it was underneath, so a tab or another row can't drop a
  draft. `LeaveGuard` asks before the page is left; Cancel with unsaved changes needs a second tap.
- **"Update numbers"** (`tracker.tsx`, `stale-numbers.ts`): the card names what would change ("Difficulty 14 → 13, HP 7 → 6")
  beside the button, as on the website. Attack and features are always the live block's. The tracker on its own route reads
  `homebrew.library` to learn whether a book entry is replaced, and the blocks only then. This closes TASK-HB19 question 5:
  a copy that kept the book's name is now noticed without opening its stat block.
- **"Open Homebrew"** on the Adversaries page while the switch is on. With it off the page shows the book's blocks again, as
  the server runs them (TASK-HB19 question 4).
- **Number fields**: text that is no number is refused by name on Save (it used to save the last number typed), and "Use
  improvised stats" now shows in the fields.
- **Players**: nothing new is mounted outside the two GM routes and `HomebrewRoute`; a player's subscriptions are unchanged.

Only on the website: Experiences, a feature's Fear cost and the kind "Evolution" (the phone keeps them and does not show
them in the editor), the live preview, and new tier numbers by themselves on a blank block (the phone has the button).

## Tests

- New in `apps/mobile/test/features/adversaries/`: `editor.test.tsx` (copy with an edited on-hit condition, new block,
  effects, orphans, unreadable, stale save, conflict, Cancel, 44 pt, whole-block actions, link), `library.test.tsx` (the
  guard, Save and copying on the real router), `update-numbers.test.tsx`.
- Updated: `adversaries.roles.test.tsx` and `fixture.tsx` (the page and the tracker read `homebrew.library`);
  `homebrew-library/access.test.tsx` (it expected the old "edited on the website" text).
- Adversary-only steps and modifiers: PH2's `homebrew-effects/adversary.test.tsx` and `srd.test.ts` (every value of all 267
  adversaries has a form); this tracer mounts that component.

## Checks

- jest `--maxWorkers=2 --testTimeout=120000`: adversaries, homebrew, homebrew-library, homebrew-effects and gm-stubs: 16
  suites, 112 tests pass. With the default 20 s limit the first page render of a file timed out twice on the busy laptop.
- `test/shell/adversaries.test.tsx` fails without patch 1 below.
- With both patches applied (then reverted): homebrew-library, shell/adversaries, shell/gm-stubs, shared-imports and
  `library.test.tsx` pass.
- eslint on the changed files: clean.
- Not run here (GitHub Actions): typecheck, the full jest and vitest suites.
- Not seen on a device or in an emulator: the editor over the page, the keyboard, the scroll to a newly made block, large
  text sizes, a screen reader.

## Out-of-owns changes needed

1. **Required**: a test outside `owns` lists the page's subscriptions.

```diff
diff --git a/apps/mobile/test/shell/adversaries.test.tsx b/apps/mobile/test/shell/adversaries.test.tsx
index 331590b60a..3fc74fe7c7 100644
--- a/apps/mobile/test/shell/adversaries.test.tsx
+++ b/apps/mobile/test/shell/adversaries.test.tsx
@@ -62,7 +62,7 @@ test("a GM query role opens the adversaries screen and subscribes to encounters:
   expect(screen.getByRole("header", { name: "Adversaries" })).toBeTruthy();
   expect(screen.queryByText("Not built yet.")).toBeNull();
   expect(screen.getByRole("tab", { name: "Catalogue" })).toBeTruthy();
-  expect(screen.client.subscribed).toEqual(["campaigns:get", "encounters:list", "customAdversaries:list"]);
+  expect(screen.client.subscribed).toEqual(["campaigns:get", "encounters:list", "customAdversaries:list", "homebrew:library"]);
 });
 
 test("the harness role does not decide the adversaries screen", async () => {
```

2. **Needed to copy or make an adversary from the Homebrew library.** `CopyAdversary` and `NewAdversary` are built and tested
   in `adversary-entry.tsx`, but the library's routes and buttons are not in `owns`. Until then the library points to the
   Adversaries page.

```diff
diff --git a/apps/mobile/src/features/homebrew/index.tsx b/apps/mobile/src/features/homebrew/index.tsx
index 2a612c71c6..cd8d5c6409 100644
--- a/apps/mobile/src/features/homebrew/index.tsx
+++ b/apps/mobile/src/features/homebrew/index.tsx
@@ -1,6 +1,6 @@
 import { Empty } from "../../ui/empty";
 
-import { AdversaryEntry } from "./adversary-entry";
+import { AdversaryEntry, CopyAdversary, NewAdversary } from "./adversary-entry";
 import { CardEditor } from "./card-editor";
 import { CopyFromBook } from "./copy";
 import { FeatureEditor } from "./feature-editor";
@@ -8,7 +8,7 @@ import { HomebrewRoute } from "./gate";
 import { ItemEditor } from "./item-editor";
 import { Library } from "./library";
 import { NewEntry } from "./new";
-import { readType, type MadeHere } from "./types";
+import { readType } from "./types";
 
 /** The Homebrew routes (GM and co-GMs, plan homebrew PH1). Each one is guarded on its own: any can be a deep link. */
 
@@ -20,20 +20,14 @@ export function HomebrewScreen() {
   );
 }
 
-/** The type of a copy or new route; adversaries are made on their own page. */
-function madeHere(param: string): MadeHere | null {
-  const type = readType(param);
-  return type === "adversary" ? null : type;
-}
-
 export function CopyScreen({ type }: { type: string }) {
-  const known = madeHere(type);
-  return <HomebrewRoute>{known === null ? <Empty title="Not found" /> : <CopyFromBook type={known} />}</HomebrewRoute>;
+  const known = readType(type);
+  return <HomebrewRoute>{known === null ? <Empty title="Not found" /> : known === "adversary" ? <CopyAdversary /> : <CopyFromBook type={known} />}</HomebrewRoute>;
 }
 
 export function NewScreen({ type }: { type: string }) {
-  const known = madeHere(type);
-  return <HomebrewRoute>{known === null ? <Empty title="Not found" /> : <NewEntry type={known} />}</HomebrewRoute>;
+  const known = readType(type);
+  return <HomebrewRoute>{known === null ? <Empty title="Not found" /> : known === "adversary" ? <NewAdversary /> : <NewEntry type={known} />}</HomebrewRoute>;
 }
 
 export function EntryScreen({ type, entryId }: { type: string; entryId: string }) {
diff --git a/apps/mobile/src/features/homebrew/library.tsx b/apps/mobile/src/features/homebrew/library.tsx
index be4b4783de..05365044e8 100644
--- a/apps/mobile/src/features/homebrew/library.tsx
+++ b/apps/mobile/src/features/homebrew/library.tsx
@@ -47,14 +47,7 @@ export function Library() {
         onChange={setType}
         value={type}
       />
-      {type === "adversary" ? (
-        <View style={styles.section}>
-          <Text style={styles.muted}>Copy or make an adversary on the Adversaries page. It is listed here too.</Text>
-          <Button onPress={() => router.navigate(sectionHref(campaignId, "adversaries"))} variant="outline">
-            Open Adversaries
-          </Button>
-        </View>
-      ) : readOnly ? null : (
+      {readOnly ? null : (
         <View style={styles.wrap}>
           <Button accessibilityLabel={`Copy ${current.one} from the book`} onPress={() => router.push(copyHref(campaignId, type))}>
             Copy from the book
@@ -64,6 +57,11 @@ export function Library() {
           </Button>
         </View>
       )}
+      {type === "adversary" ? (
+        <Button onPress={() => router.navigate(sectionHref(campaignId, "adversaries"))} variant="outline">
+          Open Adversaries
+        </Button>
+      ) : null}
       <TextField label={`Search ${current.label.toLowerCase()}`} onChange={setSearch} value={search} />
       {ofType.length === 0 ? (
         <Text style={styles.muted}>{current.empty}</Text>
diff --git a/apps/mobile/src/features/homebrew/types.ts b/apps/mobile/src/features/homebrew/types.ts
index 5ffca16fea..ea69e4dae0 100644
--- a/apps/mobile/src/features/homebrew/types.ts
+++ b/apps/mobile/src/features/homebrew/types.ts
@@ -11,7 +11,7 @@ export const LIBRARY_TYPES = [
 
 export type LibraryType = (typeof LIBRARY_TYPES)[number]["id"];
 
-/** The types the library copies and makes itself; adversaries keep their own page. */
+/** The types with their own copy and new forms (copy.tsx, new.tsx); an adversary is made in its editor (adversary-entry.tsx). */
 export type MadeHere = Exclude<LibraryType, "adversary">;
 
 export function typeOf(id: LibraryType): (typeof LIBRARY_TYPES)[number] {
@@ -29,11 +29,11 @@ export function homebrewHref(campaignId: string): string {
   return sectionHref(campaignId, "homebrew");
 }
 
-export function copyHref(campaignId: string, type: MadeHere): string {
+export function copyHref(campaignId: string, type: LibraryType): string {
   return `${homebrewHref(campaignId)}/${type}/copy`;
 }
 
-export function newHref(campaignId: string, type: MadeHere): string {
+export function newHref(campaignId: string, type: LibraryType): string {
   return `${homebrewHref(campaignId)}/${type}/new`;
 }
 
diff --git a/apps/mobile/test/features/homebrew-library/access.test.tsx b/apps/mobile/test/features/homebrew-library/access.test.tsx
--- a/apps/mobile/test/features/homebrew-library/access.test.tsx
+++ b/apps/mobile/test/features/homebrew-library/access.test.tsx
@@ -103,14 +103,23 @@ test("the library lists entries by type with a search, and a row opens its edito
   expect(mockPush).toHaveBeenLastCalledWith("/campaign/campaign-1/homebrew/item/copy");
 });
 
-test("adversaries are listed and open in the phone's adversary editor; new ones are made on their page", async () => {
+test("adversaries are listed, copied and made like the rest, and open in the phone's adversary editor", async () => {
   const screen = await renderAsGm(mounted(<HomebrewPage />), { queries: gmQueries() });
   await fireEvent.press(screen.getByRole("radio", { name: "Adversaries (1)" }));
-  expect(screen.queryByRole("button", { name: /from the book/ })).toBeNull();
+  await fireEvent.press(screen.getByRole("button", { name: "Copy an adversary from the book" }));
+  expect(mockPush).toHaveBeenLastCalledWith("/campaign/campaign-1/homebrew/adversary/copy");
   await fireEvent.press(screen.getByRole("button", { name: "Open Adversaries" }));
   expect(mockNavigate).toHaveBeenCalledWith("/campaign/campaign-1/adversaries");
   await screen.unmount();
 
+  mockParams = { type: "adversary" };
+  const copy = await renderAsGm(mounted(<CopyPage />), { queries: gmQueries() });
+  expect(copy.getByRole("header", { name: "Copy an adversary" })).toBeTruthy();
+  await copy.unmount();
+  const made = await renderAsGm(mounted(<NewPage />), { queries: gmQueries() });
+  expect(made.getByRole("header", { name: "New custom adversary" })).toBeTruthy();
+  await made.unmount();
+
   mockParams = { type: "adversary", entryId: "custom-Ash Bear" };
   const editor = await renderAsGm(mounted(<EntryPage />), { queries: gmQueries() });
   expect(editor.getByRole("header", { name: "Edit Ash Bear" })).toBeTruthy();
```

3. Optional, no patch: `staleNumbers` and the "effect of <feature>" message (`effectsProblem`) are now written twice, because
   the phone can't import `src/components`. Moving both to `src/lib` would leave one of each.

## Open questions

1. **Experiences, Fear cost and Evolution** can't be edited on the phone. The goal names only effects and the mode, so they
   were left out. Add them?
2. **A new copy sits beside its original by default**, as on the website's adversary editor; the phone's copy screen for cards,
   features and items starts on "Replaces the original". Should they agree?
3. **Archive has no second tap**, as on the website (it can be restored); Delete has one.
