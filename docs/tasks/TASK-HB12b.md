# TASK-HB12b: Features and items in the library; a given feature takes the place of one

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB12b, bead dcm-jh6d.73. Branch `hb12b-library` from master
(HB12, HB13, HB14, HB17, SW5 merged).

## Goal

The library opens the feature editor (the item editor came with SW5); the GM can give a feature that takes the place of
one the character has (Q1 a); carried homebrew loot runs from the drawer; the Hope box shows the campaign's Hope feature.

## Done

- **Library** (`src/components/homebrew/library/types.tsx`, new): one record per type (`LIBRARY_TYPES`): label, empty
  text, and optional `Copy`, `New`, `Editor`. `index.tsx` knows no type by name. A type without an `Editor` is only listed,
  with the "later update" line (adversaries, until HB16).
- **A given feature takes the place of one** (`homebrewReplaces?: { given, replaced }[]` on the sheet; widened in the
  Convex validator and zod, no version bump; absent = nothing replaced; not in the sheet patch, so only `give` / `take`
  write it):
  - `owned()` leaves out a `replaced` id while its `given` one is held, so the passives, derived numbers, drawer, uses,
    riders, rest moves and upgrades of every caller follow, on the server and the client. With an overlay that lacks the
    given feature (switch off) the original is back. A caller that passes no overlay reads the pair as it stands.
  - `homebrewFeatures.give` takes `replaces?`; the log row says "… in place of Nimble". `take` drops the pair. Both undo.
    INVALID for a feature the character does not hold (or whose place is taken), one that can't be replaced (below), or
    a `replaces` for a feature already given beside.
  - `replaceableFeatures(sheet, scope)` (owned.ts) is the one rule, for the server and the select: class, subclass,
    ancestry and community features, except the 13 built-in ones and `READ_OUTSIDE_OWNED` (Open question 1).
  - `GiveToParty` (editor) and `SheetHomebrewFeatures` (sheet) have a "Takes the place of" select and say "in place of …".
- **Carried loot and consumables** (`HB13-loot-drawer.diff`, `HB13-loot-test.ts.txt`): one with effects is a held feature;
  the drawer lists source `item`.
- **Hope box**: `resolveFeature` with the campaign's overlay, marked " · Homebrew".
- **Effects panel of a feature**: HB14's `EffectsPanel kind="feature"` (starting points, test run). A new effect now names
  its id, source and owner (before, "Add effects" wrote only the id). The built-in and upgrade notes above it read the
  saved effect, no longer the unsaved draft; the built-in note still says what saving new steps does, and a removed use
  still shows as the validator's message before saving.
- The `homebrewEdit` rate limit stays on `give` and `take`.

## API for later tracers

```ts
// HB16: one record in src/components/homebrew/library/types.tsx, nothing in index.tsx
{ id: "adversary", label: "Adversaries", empty: "…", Copy: CopyAdversary, New: NewAdversary, Editor: editorOf(AdversaryEditor) }
// Copy: { campaignId, onCopied(id) }; New: { campaignId, onCreated(id) }; Editor: { campaignId, entryId, readOnly }
replaceableFeatures(sheet, { hopeAndFear, overlay }); READ_OUTSIDE_OWNED;   // src/lib/domain/feature-effects/owned.ts
api.homebrewFeatures.give({ campaignId, characterId, featureId, replaces?, idempotencyKey });
```

## Checks

- eslint on the changed files: 0 errors, 0 warnings.
- vitest (`--maxWorkers=2`): 62 files, 924 tests pass: `tests/convex/homebrew-features-replace.test.ts` (6, new), `homebrew-items.test.ts` (+1, the
  carried consumable), `tests/unit/homebrew/library-features.test.tsx` (7, new), the other homebrew unit, convex and authz
  files, schema-guard, characters, characters-summary, combat-features, hud-sheet, perf-reads, and every unit test that
  reads `owned()` or the drawer list.
- Not run here (GitHub Actions): `pnpm typecheck`, `pnpm lint`, the full suites, the build, and
  `tests/e2e/homebrew-feature.spec.ts` (extended: the library's copy, text edit and new feature, axe at both tablet sizes,
  the Hope box, giving in place of Nimble and taking it back).

## Out-of-owns changes needed

1. **The sheet's cards still print a replaced feature as if held** (the numbers and the drawer are right). Heritage and
   Class Features then say "Nimble · Replaced by Tide Reader":

```diff
diff --git a/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/class-features.tsx b/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/class-features.tsx
index 2a736b5..969f87f 100644
--- a/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/class-features.tsx
+++ b/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/class-features.tsx
@@ -21,7 +21,7 @@ import { campaignFeatures } from "../sheet-helpers";
 export function ClassFeaturesBox({ cls }: { cls: ClassDef | undefined }) {
   const { slot, sheet } = useSheet();
   const overlay = useHomebrewOverlay();
-  const features = cls ? campaignFeatures(overlay, "class", cls.id, cls.classFeatures) : [];
+  const features = cls ? campaignFeatures(overlay, "class", cls.id, cls.classFeatures, sheet) : [];
   return (
     <SheetBox title="Class Features">
       <ClassExtras {...slot} />
diff --git a/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/heritage.tsx b/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/heritage.tsx
index 67a94ec..5d556b1 100644
--- a/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/heritage.tsx
+++ b/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/heritage.tsx
@@ -60,7 +60,7 @@ function MulticlassCards({ multiclass, sheet, mode }: { multiclass: NonNullable<
           kind="Multiclass"
           name={cls?.name ?? multiclass.classId}
           sub={`Domain: ${domain}`}
-          features={cls ? campaignFeatures(overlay, "class", cls.id, cls.classFeatures) : []}
+          features={cls ? campaignFeatures(overlay, "class", cls.id, cls.classFeatures, sheet) : []}
           art={PORTRAITS[`sub-${multiclass.subclassId}`]}
         />
       </div>
@@ -70,7 +70,7 @@ function MulticlassCards({ multiclass, sheet, mode }: { multiclass: NonNullable<
           name={sub?.name ?? multiclass.subclassId}
           tier="Foundation"
           sub={spellcastLine(sub, sheet, mode, overlay)}
-          features={sub ? campaignFeatures(overlay, "subclass", sub.id, sub.foundation) : []}
+          features={sub ? campaignFeatures(overlay, "subclass", sub.id, sub.foundation, sheet) : []}
           art={PORTRAITS[`sub-${multiclass.subclassId}`]}
         />
       </div>
@@ -91,7 +91,7 @@ export function HeritageSection() {
   const subclass = getSubclass(sheet.subclassId);
   const subArt = PORTRAITS[`sub-${sheet.subclassId}`];
   const heritage = heritageCards(sheet, overlay);
-  const subFeatures = (card: "foundation" | "specialization" | "mastery") => (subclass ? campaignFeatures(overlay, "subclass", subclass.id, subclass[card]) : []);
+  const subFeatures = (card: "foundation" | "specialization" | "mastery") => (subclass ? campaignFeatures(overlay, "subclass", subclass.id, subclass[card], sheet) : []);
   const spellcast = spellcastLine(subclass, sheet, mode, overlay);
   // Upgraded subclass cards (CB 110); multiclassing crosses out the mastery card (CB 111).
   const rank = sheet.subclassRank;
diff --git a/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sheet-helpers.ts b/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sheet-helpers.ts
index 4532bbe..94fa971 100644
--- a/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sheet-helpers.ts
+++ b/src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sheet-helpers.ts
@@ -83,18 +83,30 @@ export function recallBlock(card: Pick<DomainCard, "level">, level: number, load
 /** The mark a homebrew feature's name carries on the sheet (docs/glossary.md, "Homebrew"). */
 export const HOMEBREW_MARK = " · Homebrew";
 
+type Replacing = Partial<Pick<CharacterSheet, "homebrewFeatures" | "homebrewReplaces">>;
+
+/** The name of the given feature that takes the place of `id` on this sheet (HB12b; the rule of `owned()`), or undefined. */
+export function replacedBy(overlay: HomebrewOverlay, sheet: Replacing, id: string): string | undefined {
+  const pair = sheet.homebrewReplaces?.find((p) => p.replaced === id && (sheet.homebrewFeatures ?? []).includes(p.given));
+  return pair === undefined ? undefined : resolveFeature(overlay, pair.given)?.name;
+}
+
 /**
  * Printed features as the campaign has them (plan homebrew HB12): a live replacing copy's name and text, its name
- * marked Homebrew; any other feature unchanged. `owner` is the class, subclass, ancestry or community id.
+ * marked Homebrew; one a given feature takes the place of on `sheet` says so and shows no text (HB12b); any other
+ * feature unchanged. `owner` is the class, subclass, ancestry or community id.
  */
 export function campaignFeatures(
   overlay: HomebrewOverlay,
   source: "class" | "subclass" | "ancestry" | "community",
   owner: string,
   features: readonly Feature[],
+  sheet: Replacing = {},
 ): Feature[] {
   return features.map((f) => {
     const id = featureId(source, owner, f.name);
+    const by = replacedBy(overlay, sheet, id);
+    if (by !== undefined) return { ...f, name: `${resolveFeature(overlay, id)?.name ?? f.name} · Replaced by ${by}`, text: "" };
     if (!overlay.features.has(id)) return f;
     const hb = resolveFeature(overlay, id);
     return hb ? { ...f, name: `${hb.name}${HOMEBREW_MARK}`, text: hb.text } : f;
@@ -117,10 +129,10 @@ export type HeritageCard = {
  * keeps only the chosen feature of its current form. With the campaign's homebrew
  * (plan homebrew HB12), a replaced ancestry or community feature shows the campaign's name and text.
  */
-export function heritageCards(sheet: Pick<CharacterSheet, "ancestry" | "communityId" | "transformationId">, overlay: HomebrewOverlay = NO_HOMEBREW): HeritageCard[] {
+export function heritageCards(sheet: Pick<CharacterSheet, "ancestry" | "communityId" | "transformationId"> & Replacing, overlay: HomebrewOverlay = NO_HOMEBREW): HeritageCard[] {
   const cards: HeritageCard[] = [];
   const a = sheet.ancestry;
-  const ancestryFeatures = (id: string, features: readonly Feature[]) => campaignFeatures(overlay, "ancestry", id, features);
+  const ancestryFeatures = (id: string, features: readonly Feature[]) => campaignFeatures(overlay, "ancestry", id, features, sheet);
   if (a.kind === "single") {
     const anc = getAncestry(a.id);
     if (anc) cards.push({ key: `anc-${anc.id}`, kind: "Ancestry", name: anc.name, features: ancestryFeatures(anc.id, anc.features), art: PORTRAITS[`anc-${anc.id}`] });
@@ -157,7 +169,7 @@ export function heritageCards(sheet: Pick<CharacterSheet, "ancestry" | "communit
       key: `com-${community.id}`,
       kind: "Community",
       name: community.name,
-      features: campaignFeatures(overlay, "community", community.id, [community.feature]),
+      features: campaignFeatures(overlay, "community", community.id, [community.feature], sheet),
       art: PORTRAITS[`com-${community.id}`],
       note: community.often ? `Members are often: ${community.often}` : undefined,
     });
```

2. **The phone's Evasion and thresholds** pick sheet fields by hand and leave the pair out, so a replaced subclass
   feature still counts there (the phone reads no other homebrew, nor ancestry passives, until HB19):

```diff
diff --git a/apps/mobile/src/features/sheet/catalog.ts b/apps/mobile/src/features/sheet/catalog.ts
index ae122dd..ef26bd3 100644
--- a/apps/mobile/src/features/sheet/catalog.ts
+++ b/apps/mobile/src/features/sheet/catalog.ts
@@ -86,6 +86,8 @@ export function defenseOf(sheet: SheetData, augments: readonly string[] = []): {
       armorId: sheet.armorId,
       subclassId: sheet.subclassId,
       subclassRank: sheet.subclassRank,
+      homebrewFeatures: sheet.homebrewFeatures,
+      homebrewReplaces: sheet.homebrewReplaces,
       classId: sheet.classId,
       proficiency: sheet.proficiency,
       ...(sheet.multiclass
@@ -109,6 +111,8 @@ export function thresholdsOf(sheet: SheetData): { major: number; severe: number
     armorId: sheet.armorId,
     subclassId: sheet.subclassId,
     subclassRank: sheet.subclassRank,
+    homebrewFeatures: sheet.homebrewFeatures,
+    homebrewReplaces: sheet.homebrewReplaces,
     ...(sheet.multiclass
       ? {
           multiclass: {
```

3. **`docs/data-model.md`**, `characters` row: add `homebrewReplaces?` (`{ given, replaced }[]`, at most 20; HB12b: while
   `given`, one of `homebrewFeatures`, is held, `replaced` is not).

## Open questions

1. **Which features can be replaced on one character.** Some features also run in code that reads the class, subclass or
   ancestry straight from the sheet (dice-box options, panel actions, Slayer Dice, the companion, stances), or were already
   added into the sheet (a Hit Point or Stress slot, an extra domain card, Purposeful Design). Dropping them from `owned()`
   would leave half of them running, so they are refused and not offered, like the 13 built-in ones and Hope features. Of
   the class features only Arcane Sense, Minor Illusion and Prestidigitation can be replaced today. Lifting it means the
   class-feature hooks and `convex/classFeatures.ts` read `homebrewReplaces` too (HB21 owns those files). Does the owner
   want it?
2. **A given feature with a Hit Point or Stress slot** still does not raise the maximum when given (HB12's behaviour); the
   GM changes the maximum on the sheet.
3. **What the replaced feature left on the sheet** (tokens, an active effect) stays until its normal end, as in HB17.
