# TASK-HB16: Adversary editor with effects

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB16, bead dcm-jh6d.73. Branch `hb16-adversary-editor` from
master (HB1-HB15, SW3, SW5 merged).

## Goal

The custom adversary editor edits each feature's effect and says whether a copy replaces its original; the catalogue, the
builder and the tracker show the campaign's version. A copy of a book adversary keeps what the book prints (user decision
2026-12-26: dice attack modifier, countdown label; widened only).

## Done

- **Widening** (`convex/lib/validators/encounters.ts`): `attack.modifier` and `features[].countdown` are `number | string`.
  No migration; stored rows are valid and unchanged. Every write goes through `validateCustom`
  (`src/lib/adversaries/custom.ts`), whose strict parsers refuse anything else (ENCOUNTER_RULE):
  - `readAttackModifier`: a whole number -10 to 20 ("+3" becomes 3), or 1-10 dice of d4/d6/d8/d10/d12/d20, stored "+NdS".
  - `readCountdown`: a whole number 1-100 ("Countdown (5)" becomes 5), or a label in the books' form, at most 60 characters:
    up to two words, "Countdown", optionally (Loop / Increasing / Decreasing / Long-Term and a number or 1-10 dice +0-100).
  - `fromSrd` keeps the printed bonus and label (no more "(+2d4)" in the name or label in the text).
- **Effects in the editor** (`custom/editor.tsx`, `src/components/homebrew/adversaries/{effects-field,feature-effects}.tsx`):
  per feature its uses in words, Add an effect, Use the book's effect (a copy's feature of the same name), Edit effect
  (HB11 / HB14's forms and test run on the adversary vocabulary), Remove effect. Links are by position (`linkEffects`,
  `unlinkFeature`, `swapFeatures`, `effectsTextOf`), so a rename or a move keeps the effect and removing the feature removes
  it. Features and effects go in one write with the block's `version`. An effect whose feature is gone is listed: give it to
  a feature or remove it. Duplicating a block now keeps its effects and resistance (`inputOf` dropped them).
- **Replace / beside**: a choice in the editor for a new copy; on an existing block Replace the original / Sit beside it,
  Archive, Restore (`homebrew/adversaries/controls.tsx`). Delete stays.
- **`customAdversaries.makeHomebrew`** `{ customId } -> { version }`: a block made before homebrew gets a key, mode
  `beside`, version 1 and its place in the count; its printed fields do not change. "Make it homebrew" on its stat block.
- **Campaign's version**: `useCampaignVersions(campaignId)` (live replacing blocks by SRD id; reads the blocks only when one
  replaces an original). The catalogue lists a replaced entry once (its name, tier, type, texts in list, filters and search)
  with "Read the original"; the add dialog, the environment's opened adversary and the tracker show it too.
- **"Update numbers"** (Q7 a) on the tracker's instance card, naming what would change.
- **Homebrew pill** on every homebrew stat block and list row.
- The test run says when its chunk failed to load; the next press asks again.

## Readers of the two widened fields

| Reader | Both forms |
|---|---|
| `validateCustom` / `changedFields` (create, update, web and phone editors) | parses, normalises or refuses |
| `blockOf` (`convex/lib/adversaryFeatures.ts`), `evolvedBlock` | passes through; `StandardAttack.modifier` and `BlockFeature.countdown` were already unions |
| Attack roll: `run` (adversary-effects), `adversaryAttack`, GM-controlled PC (`convex/lib/adversaryActions.ts`) | `parseAttackModifier`: number, or dice rolled after the d20 |
| Attack reroll (`rerollAttackDice`) | reads the roll's record, not the block (see open question 3) |
| `adversaryActions.startCountdown`, `startableLabels` (tracker, HUD queue) | number reads as "Countdown (N)"; a label as printed; "Countdown" alone has no Start |
| `resolveAdversary` (overlay), `campaignVersion` (web) | modifier as is; a number countdown becomes its label |
| Stat blocks: web, tracker, phone (`attackLabel`), HUD (`signed`) | "+3" or "+2d4"; web prints either countdown |
| Encounter builder, `encounters.get`, Battle Points, instance snapshots, `updateNumbers`, tokens | read neither field |
| Admin export, `homebrewRevisions` | the row as JSON |

## API for HB12b, HB19 and PH3

```tsx
// src/components/homebrew/adversaries
<CopyAdversary campaignId onCopied={(id) => …} />   <NewAdversary campaignId onCreated={(id) => …} />
<AdversaryEditor campaignId entryId readOnly />      // entryId: homebrew.library's
// src/lib/adversaries/custom.ts (pure, shared with the phone)
readAttackModifier(v); readCountdown(v); linkEffects(features, text); unlinkFeature(links, i); swapFeatures(links, a, b);
effectsTextOf(links, features); bookEffect(basedOn, name);
```

Library (HB12b): for `type === "adversary"` and not `readOnly`, `<CopyAdversary … onCopied={pick} />` and `<NewAdversary …
onCreated={pick} />`; add the type to the lines that make list rows buttons; drop the "comes in a later update" line for it;
`{openEntry?.type === "adversary" ? <AdversaryEditor key={selected} campaignId={campaignId} entryId={selected} readOnly={readOnly} /> : null}`.
The module brings `adversary-index.ts` (about 50 KB raw) and the stat block to /homebrew, not the SRD table or the editor.

Phone (HB19): `apps/mobile/src/features/adversaries/editor.tsx:149` no longer type-checks (`NumberField` takes a number):

```tsx
<TextField label="Attack modifier" onChange={(text) => set({ attack: { ...draft.attack, modifier: /^-?\d+$/.test(text) ? Number(text) : text } })} value={String(draft.attack.modifier)} />
```

(`validateCustom` checks it.) Renaming or removing a feature there must carry its effect: keep `linkEffects` beside the draft
as the web editor does and send `effects` when it changed, with `version`. The tracker's and catalogue's `SRD_BY_ID` must
read the campaign's version. Its stat block shows no countdown.

## Out-of-owns changes needed

Applied, tested (8 files, 144 tests) and reverted. The first three are required (two existing tests fail without them), the
HUD one shows the campaign's version on the Combat Map, the last closes an old hole: a feature's *text* can name any dice.

```diff
diff --git a/convex/adversaryActions.ts b/convex/adversaryActions.ts
index 57e1d917e5..39af9ce2ed 100644
--- a/convex/adversaryActions.ts
+++ b/convex/adversaryActions.ts
@@ -461,6 +461,8 @@ export const startCountdown = keyedGmMutation({
     const bonus = label === undefined ? { label: "", plus: 0 } : countdownLabelBonus(label);
     const parsed = label === undefined ? null : parseCountdownLabel(bonus.label);
     if (label === undefined || parsed === null) throw appError("INVALID", "That feature has no such countdown.");
+    // A custom block's text is the GM's own and can name any dice ("Countdown (9999999d6)"); its countdown field is checked on save.
+    if (parsed.start.kind === "dice" && parsed.start.count > 10) throw appError("INVALID", "A countdown starts from at most 10 dice.");
     let pcName: string | undefined;
     if (args.characterId !== undefined) {
       const member = (await partyMembers(ctx, campaignId)).find((m) => m.character._id === args.characterId);
diff --git a/src/components/combat-map/hud/statblock/panel.tsx b/src/components/combat-map/hud/statblock/panel.tsx
index 8a74f70eaf..febe346354 100644
--- a/src/components/combat-map/hud/statblock/panel.tsx
+++ b/src/components/combat-map/hud/statblock/panel.tsx
@@ -19,6 +19,7 @@ import { FeatureChoices, type ChoiceArgs } from "../../../adversaries/tracker/ac
 import { FeatureUse } from "../../../adversaries/tracker/actions/feature-use";
 import { ActionResultView } from "../../../adversaries/tracker/actions/result";
 import { rulesFor } from "../../../adversaries/tracker/rules";
+import { useCampaignVersions } from "../../../homebrew/adversaries/use-campaign-adversaries";
 import { useTracker, type Condition, type TrackerInstance } from "../../../adversaries/tracker/use-tracker";
 import { useLiveSight } from "../../actions/adversary/sight";
 import type { CombatPageState } from "../../slots";
@@ -85,11 +86,13 @@ export function StatBlockPanel({ state, tokenId, acts, ask, onClose }: StatBlock
   const instance = token?.instanceId ? view?.instances.find((i) => i._id === token.instanceId) : undefined;
   const custom = instance?.source.kind === "custom";
   const customs = useQuery(api.encounterTracking.customBlocks, custom && running ? { campaignId, encounterId: running._id } : "skip");
+  // Plan homebrew HB16: a replaced SRD entry shows the campaign's version.
+  const versions = useCampaignVersions(campaignId);
   const titleRef = useRef<HTMLSpanElement>(null);
   const focused = useRef(false);
 
   const loading = tokens === undefined || list === undefined || (running !== null && view === undefined) || (custom && customs === undefined);
-  const rules = instance ? rulesFor(instance.source, customs ?? []) : null;
+  const rules = instance ? rulesFor(instance.source, customs ?? [], versions) : null;
   const name = instance?.label ?? token?.name ?? "Adversary";
 
   // Focus to the heading once loaded (SidePanel's effect has remembered the opener). Focus is not state.
diff --git a/tests/convex/authz/homebrew-adversaries.entries.ts b/tests/convex/authz/homebrew-adversaries.entries.ts
index 4bce3809c9..24f30b160c 100644
--- a/tests/convex/authz/homebrew-adversaries.entries.ts
+++ b/tests/convex/authz/homebrew-adversaries.entries.ts
@@ -6,7 +6,7 @@ import { freshKey } from "./synth";
 
 /**
  * Authz matrix: homebrew adversaries (plan homebrew HB5; docs/tasks/TASK-HB5.md). `customAdversaries.setMode` / `archive`
- * / `restore` and `encounterTracking.updateNumbers` are GM wrappers like the rest of the adversary area (player, other
+ * / `restore` / `makeHomebrew` (HB16) and `encounterTracking.updateNumbers` are GM wrappers like the rest of the adversary area (player, other
  * player and edit grantee FORBIDDEN, outsider NOT_FOUND). The world turns the `homebrew` switch on for everyone and holds
  * one homebrew copy of the Bear (beside) in a running encounter. Writes name version 1; a second allowed role on a shared
  * world may meet the version the first one moved (HOMEBREW_CHANGED still means "access granted").
@@ -42,6 +42,8 @@ const area: Area = {
     gm({ fn: api.customAdversaries.setMode, args: (w) => ({ ...entry(w), mode: "beside" }), okCodes }),
     gm({ fn: api.customAdversaries.archive, args: entry, okCodes }),
     gm({ fn: api.customAdversaries.restore, args: entry, okCodes }),
+    // HB16: a block that is homebrew already comes back as it is.
+    gm({ fn: api.customAdversaries.makeHomebrew, args: (w) => ({ customId: w.ids.customId! }) }),
     gm({ fn: api.encounterTracking.updateNumbers, args: (w) => ({ instanceId: w.ids.instanceId! }) }),
   ],
 };
diff --git a/tests/convex/homebrew-rate-limit.test.ts b/tests/convex/homebrew-rate-limit.test.ts
index 782ea92f72..21ed3a9ff2 100644
--- a/tests/convex/homebrew-rate-limit.test.ts
+++ b/tests/convex/homebrew-rate-limit.test.ts
@@ -86,6 +86,7 @@ async function world() {
         update: () => gm.mutation(api.customAdversaries.update, { campaignId, customId, patch: { name: "New" } }),
         setMode: () => gm.mutation(api.customAdversaries.setMode, { campaignId, customId, version: 1, mode: "beside" }),
         archive: () => gm.mutation(api.customAdversaries.archive, { campaignId, customId, version: 1 }),
+        makeHomebrew: () => gm.mutation(api.customAdversaries.makeHomebrew, { campaignId, customId }),
         restore: () => gm.mutation(api.customAdversaries.restore, { campaignId, customId, version: 1 }),
         remove: () => gm.mutation(api.customAdversaries.remove, { campaignId, customId }),
       },
diff --git a/tests/unit/custom-adversaries.test.ts b/tests/unit/custom-adversaries.test.ts
index 3c2935a6e1..3a4fefa03d 100644
--- a/tests/unit/custom-adversaries.test.ts
+++ b/tests/unit/custom-adversaries.test.ts
@@ -62,9 +62,9 @@ describe("fromSrd", () => {
     expect(bear.features.map((f) => f.name)).toEqual(byId("bear").features.map((f) => f.name));
   });
 
-  it("keeps what the custom row cannot store as such: Stress None, a dice attack bonus, special countdowns", () => {
+  it("keeps a dice attack bonus and every countdown as printed (HB16); Stress None is 0", () => {
     const abomination = fromSrd(byId("outer-realms-abomination"));
-    expect(abomination.attack).toMatchObject({ modifier: 0, name: "Massive Pseudopod (+2d4)" });
+    expect(abomination.attack).toMatchObject({ modifier: "+2d4", name: "Massive Pseudopod" });
     const withCountdown = ADVERSARIES.flatMap((a) => a.features.map((f) => ({ a, f }))).filter(({ f }) => f.countdown !== undefined);
     const plain = withCountdown.find(({ f }) => /^Countdown \(\d+\)$/.test(f.countdown!))!;
     const loop = withCountdown.find(({ f }) => f.countdown!.includes("Loop"))!;
@@ -72,8 +72,8 @@ describe("fromSrd", () => {
     expect(plainCopy.countdown).toBe(Number(/\d+/.exec(plain.f.countdown!)![0]));
     expect(plainCopy.text).toBe(plain.f.text);
     const loopCopy = fromSrd(loop.a).features.find((f) => f.name === loop.f.name)!;
-    expect(loopCopy.countdown).toBeUndefined();
-    expect(loopCopy.text.startsWith(`${loop.f.countdown}: `)).toBe(true);
+    expect(loopCopy.countdown).toBe(loop.f.countdown);
+    expect(loopCopy.text).toBe(loop.f.text);
     const noStress = ADVERSARIES.find((a) => a.stress === null);
     if (noStress) expect(fromSrd(noStress).stress).toBe(0);
   });
```

`docs/data-model.md`, "Homebrew adversaries": add that `attack.modifier` and `features[].countdown` are number or string.

## Checks

- vitest (`--maxWorkers=2`), new: `tests/unit/homebrew/adversary-editor-model.test.tsx`, `adversary-editor.test.tsx`,
  `adversary-editor-chunk.test.tsx`, `tests/unit/adversary-catalogue-campaign.test.tsx`,
  `tests/convex/custom-adversaries-homebrew.test.ts`: pass. Related suites (catalogue, editor chunk, tracker, HUD stat block,
  library, effect editor, encounter tracking, homebrew adversaries, authz, sweep, schema guard): pass, except the two tests
  the patch above changes.
- eslint on the changed files: clean.
- Not run here: typecheck, full suites, build, Playwright (`homebrew-adversary.spec.ts` new, `custom-adversaries.spec.ts`
  extended).
- Bundle: not measured with `scripts/perf/bundle.mjs`. An esbuild pass over the route (packages external) gives +5.3 KB
  minified on /adversaries' initial JS, without `srd/adversaries.ts`, the adversary effect tables or the descriptor.

## Open questions

1. **Real dice only.** The bonus and a countdown's start take 1-10 dice of the six real sizes. Dice plus a number ("+2d4+1")
   and negative dice are refused: no book prints them and the roller cannot read them.
2. **"Make it homebrew" adds no effects by itself.** The GM's text may differ from the book's, so the editor offers "Use the
   book's effect" per feature.
3. **A forced reroll of an attack with a dice bonus** (Not This Time) keeps the first roll of the bonus dice, for the book's
   Outer Realms Abomination too (the record folds them into the modifier). Should they be rolled again?
4. **With homebrew switched off** the editor hides effects and the server refuses them, so a rename then leaves the effect
   behind; it is listed under "Effects without a feature" once homebrew is on.
5. **A copy loses its attack's damage keyword** when it sits beside (Minor Fire Elemental's fire): the row has no such
   field (since HB5).
6. **Damage text** ("9999999999d6 phy") has no dice limit: a GM's own absurd block would time out its own attack. Limiting it
   would refuse stored blocks, so it was left.
