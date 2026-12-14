# TASK-HB12: Features: copy, edit, create, give to characters

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB12, bead dcm-jh6d.73. Branch `hb12-features` from master
(HB1-HB11, HBW, HBW2, LT1 merged).

## Goal

The GM copies or creates a class, subclass, ancestry or community feature; a replacing one changes every holder's sheet
at once, a beside or new one is given to chosen characters and works from their drawer.

## Done

- **`convex/homebrewFeatures.ts`** (GM and co-GM wrappers; FEATURE_OFF while the `homebrew` switch is off for the
  campaign's GM, as in HB3):
  - `list` (gmQuery): `{ enabled, features }`, every feature row (archived included) with `_id`, `version` and its own
    `featureId` (`<source>:homebrew:<key>`, null for a Hope feature).
  - `create` (keyed) `{ basedOn, mode }`: copies an SRD Hope, class, subclass, ancestry or community feature (name, text
    and its SRD effect entry as JSON, checked with `validateEffect("feature")` and the dry run). A Hope feature beside is
    INVALID (its id has no slug). HOMEBREW_UNKNOWN, HOMEBREW_REPLACED, HOMEBREW_LIMIT.
  - `createNew` (keyed) `{ source: class | subclass | ancestry | community, name, text }`: beside, no `basedOn`, no
    effects.
  - Keys: `freeKey` skips a key whose id's `feat:<hash>` equals an SRD feature's (`featureHashCollision`, HB4) and
    refuses HOMEBREW_KEY_TAKEN after 20 tries.
  - `update` `{ entryId, version, change: name | text | effects }` (rule 12; name 1-60, text 1-4,000 characters; effects
    validated, dry-run, room checked). `setMode`, `archive`, `restore`, `revisions`, `restoreVersion` as for cards
    (HB6); `setMode` refuses `replace` without an original and `beside` for a Hope feature.
  - `holders` `{ entryId }`: `{ characterId, name, given }` for the characters it was given, plus (while it replaces
    live) every character whose sheet holds the original (`ownedHere` with the overlay).
  - `give` (keyed) `{ characterId, featureId }` and `take` (keyed) `{ characterId, featureId }`: GM intents on the
    sheet's `homebrewFeatures`; each saves the sheet and writes one public, undoable `feature` action-log row with the
    sheet before ("Ash is given the homebrew feature Tide Reader" / "Ash no longer has the homebrew feature …"), so
    `actionLog.undo` takes it back. `give` takes only a live beside or new row's own id (HOMEBREW_UNKNOWN otherwise;
    INVALID for a replacing or archived one or at 20 features); giving it twice or taking back one not held is a
    no-op. `take` works for an archived row too.
- **The 13 built-in features** (`src/components/homebrew/features/built-in.ts`, `BUILT_IN_FEATURES`): a copy's name and
  text are editable; an effects write (and the effects of a restored version) is refused (INVALID) until HB17. The
  editor names them ("… runs on built-in code") and shows their steps read-only. Q4 a's "giving one new steps switches
  its built-in part off" is HB17's (its goal).
- **Upgrades**: they live in the entry (`FeatureEffect.upgrades`), so a copy keeps the original's and they keep applying
  under the original id (test: a replaced Gifted Performer still gets Virtuoso's twice per rest). HB2's validator
  refuses an upgrade whose use is gone; the editor lists each upgrade with the use it changes and says when that use
  no longer exists.
- **Feature editor** (`src/components/homebrew/features/index.tsx`): `CopyFeature` (search by feature, class, subclass,
  ancestry or community name; Replaces / Sits beside), `NewFeature` (kind, name, text), `FeatureEditor` (mode, Archive /
  Restore, holders, Give to characters, name, text, effects, earlier versions). The effects (`./effects.tsx`,
  `FeatureEffectsPanel`) reuse HB11's `EditorProvider` + `ObjectFields` with the `feature` root (hiding `featureId`,
  `source`, `owner`, `card`), loaded with `next/dynamic`.
- **Giving on the sheet** (`./grants.tsx`): `SheetHomebrewFeatures` in the Class Features box lists the given features
  as the campaign has them ("· Homebrew", `data-homebrew`), with Take back and a "Give a homebrew feature" picker for
  the GM; `GiveToParty` in the editor gives / takes back per character.
- **Sheet** (owned files): `sheet-helpers.ts` `campaignFeatures(overlay, source, owner, features)` and
  `heritageCards(sheet, overlay)` show a replacing copy's name (marked " · Homebrew") and text; `heritage.tsx` (subclass,
  multiclass, ancestry, community cards; the multiclass Spellcast line reads homebrew passives) and
  `class-features.tsx` (full feature text) use them; `sheet-context.tsx` `useDefense` passes `{ hopeAndFear, ikonis,
  overlay }` to `derivedDefense`, so an edited passive changes Evasion and Armor Score on an open sheet.

## API for later tracers

```ts
// public functions
api.homebrewFeatures.{list, create, createNew, update, setMode, archive, restore, revisions, restoreVersion, holders, give, take}
// client
<CopyFeature campaignId onCopied />; <NewFeature campaignId onCreated />; <FeatureEditor campaignId entryId readOnly />  // src/components/homebrew/features
<SheetHomebrewFeatures campaignId characterId given isGm />; <GiveToParty campaignId featureId name />                   // ./grants
BUILT_IN_FEATURES; isBuiltInCopy(basedOn)                                                                                // ./built-in (HB17 owns it next)
campaignFeatures(overlay, source, owner, features); heritageCards(sheet, overlay)                                         // party/[characterId]/sheet-helpers
```

## Checks

- `pnpm typecheck`, `pnpm lint`: pass.
- vitest (`--maxWorkers=2`): `tests/convex/homebrew-features.test.ts` (6), `tests/convex/authz/homebrew-features.test.ts`,
  authz-matrix, unauthenticated-sweep, homebrew-feature-uses, homebrew-foundation, `tests/unit/homebrew/**`,
  sheet-helpers, domains-exhausted, downtime-reference, identity-label, incoming-hit: pass.
- e2e (ports 3158 / 3428, servers started by hand, `E2E_REUSE_SERVERS=1`; the managed web server timed out on the
  loaded machine): `tests/e2e/homebrew-feature.spec.ts`: pass (includes `expectNoSeriousA11yViolations` on the GM's
  sheet at 1024x768).

## Out-of-owns changes needed

1. **Open the feature editor from the library** (`src/components/homebrew/library/index.tsx`, HB6's): the copy, the
   new feature and the editor are only reachable through it.

   ```diff
   +import { CopyFeature, FeatureEditor, NewFeature } from "../features";
   …
   -  const open = type === "card" && selected !== null && data.entries.some((e) => e.entryId === selected) ? (selected as Id<"homebrewCards">) : null;
   +  const known = selected !== null && data.entries.some((e) => e.entryId === selected && e.type === type);
   +  const open = type === "card" && known ? (selected as Id<"homebrewCards">) : null;
   +  const openFeature = type === "feature" && known ? (selected as Id<"homebrewFeatures">) : null;
   …
   +        {type === "feature" && !readOnly ? (
   +          <>
   +            <CopyFeature campaignId={campaignId} onCopied={pick} />
   +            <NewFeature campaignId={campaignId} onCreated={pick} />
   +          </>
   +        ) : null}
   …  (the list item: a button for "feature" as for "card", aria-pressed={e.entryId === openFeature})
   …  ("Editing … comes in a later update" only for item / adversary)
   +      {openFeature !== null ? <FeatureEditor key={openFeature} campaignId={campaignId} entryId={openFeature} readOnly={readOnly} /> : null}
   ```

   Until then the e2e spec makes the copy and the new feature through the GM's client.
2. **"Take the place of one feature they have"** (Q1 a) needs a sheet field and an `owned()` change, neither owned here:
   - `convex/lib/validators/characters.ts` and `src/lib/validation/character-schemas.ts` (widen):
     `homebrewReplaces: v.optional(v.array(v.object({ given: v.string(), replaced: v.string() })))` (zod: the same, max
     `HOMEBREW_FEATURES_MAX`, ids 1-60 characters).
   - `src/lib/domain/feature-effects/owned.ts`: before the final de-dup, drop every held feature whose id is a
     `replaced` of a pair whose `given` is still in `homebrewFeatures`.
   - Then `convex/homebrewFeatures.ts` `give` takes `replaces?: string` (a feature the sheet holds from the book, not a
     given one; INVALID otherwise) and stores the pair, `take` removes it, and `SheetHomebrewFeatures` / `GiveToParty`
     get a "takes the place of" select. Without it a given feature is added beside the character's own.
3. **Other sheet numbers without the overlay** (HB13's files): `sections/hp-stress.tsx` `derivedThresholds(sheet)` and
   `sections/equipment.tsx` `derivedDefense(sheet).armorScore` read no homebrew passive; pass `{ hopeAndFear, ikonis,
   overlay: useHomebrewOverlay() }`.
4. `src/components/homebrew/features/built-in.ts` is imported by `convex/homebrewFeatures.ts`; HB17 (which owns
   `src/components/homebrew/features/**` and `src/lib/domain/class-features/**`) may move the list next to the hooks.

## Open questions

1. **Steps of a built-in copy are read-only in both modes.** A beside copy of Rally has its own id, so the built-in code
   would not run for it and its steps could run as data; the narrowest reading keeps every copy of the 13 read-only
   until HB17 decides.
2. **Who can be given a feature**: only a beside copy or a new feature (Q1 a); a replacing copy reaches the original's
   holders on its own. Any character of the campaign can be given one (no class / ancestry check), at most 20 per sheet
   (`HOMEBREW_FEATURES_MAX`).
3. **Give / take are logged as `feature` rows** (public, undoable): the action log has no `homebrew` kind and widening
   `actionKindValidator` is outside the owns.
4. **The Homebrew mark on the sheet** is " · Homebrew" after the name (HeroCard and FeatureText take plain features);
   `data-homebrew` only on the given-features list.
5. **Hope features on the sheet**: the Hope box (`sections/defence-hope.tsx`, not owned) reads `cls.hopeFeature`, so a
   replaced Hope feature's text shows in the drawer (HB9) but the sheet's Hope box keeps the book text until that file
   calls `resolveFeature(useHomebrewOverlay(), featureId("hope", cls.id))`.
6. **Character creation** keeps offering the book's ancestries and communities only (Q1 a: no whole new ones; the wizard
   is HB18's).
7. **HB14's `EffectsPanel kind="feature"`** was not on master when this branch was cut. `./effects.tsx`
   (`FeatureEffectsPanel`) builds on HB11's `EditorProvider` + `ObjectFields`, which HB14 leaves unchanged, so it works
   after the merge. A follow-up can swap the panel body for `<EffectsPanel kind="feature" hide={["featureId", "source",
   "owner", "card"]} newDraft={(s) => newEffect({ featureId, source, owner }, s)} />` and keep the built-in and upgrade
   lines around it (HB14's starters then offer attack / heal / buff / reaction / passive for a new feature).
