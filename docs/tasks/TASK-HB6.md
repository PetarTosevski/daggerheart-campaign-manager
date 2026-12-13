# TASK-HB6: Domain cards complete: library page, all fields, from scratch, beside

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB6, bead dcm-jh6d.73. Branch `hb6-library-cards` from
master (HB1, HB2, HB3, LT1 merged).

## Goal

The Homebrew page lists the campaign's entries by type with search, and for domain cards the GM can copy or start
blank, edit every printed field, switch replace / beside, archive, restore and bring back an older version; a beside
or new card can be picked on the sheet and at level-up.

## Done

- **`convex/homebrewCards.ts`** (GM and co-GM; FEATURE_OFF while the switch is off, as in HB3):
  - `update`'s `change` union now has every printed field: `name` (1-60 characters, trimmed), `domain`, `level`
    (whole 1-10), `type`, `recallCost` (whole 0-10), `text` (1-4,000), `effects` (HB3). One field per write (rule 12).
  - `createNew` (keyed) `{ name, domain, level, type, recallCost, text }`: a card from scratch, `mode: "beside"`, no
    `basedOn`, no effects (it shows its text and is out of combat: HB3's `usageOf`). INVALID for a missing or
    out-of-range field; `setMode` to `replace` stays INVALID for it (no original).
  - `revisions` `{ entryId }`: the last 10 versions, newest first (version, time, name, level, Recall Cost, text,
    whether it had effects).
  - `restoreVersion` `{ entryId, version, revision }`: the revision's printed fields and effects become the next
    version (effects re-validated and dry-run, room checked); the current one is saved as a revision first, so a
    restore can be taken back. HOMEBREW_UNKNOWN when the revision is not kept.
  - `holders` `{ entryId }`: the party's characters holding the card under `hb-<key>`, or under its original's id while
    it replaces it live.
- **`convex/homebrew.ts`** `library` (gmQuery): every homebrew entry of the campaign by type (card, feature, item,
  adversary), archived included, with name, a detail line, mode, basedOn, archived, version. Reads only tables whose
  count is above 0, by index, at most the row cap; `{ enabled: false }` while the switch is off.
- **Pickers** (`src/lib/domain/level-up/index.ts`): `deckCards(overlay)` = every SRD card as the campaign has it (a
  live replacing copy once, under the original's id) plus each live beside or new card under `hb-<key>`; archived
  cards are left out. `cardsWithin`, `cardTakeProblem`, `cardsAboveLevel` take the overlay as their last argument and
  `LevelUpContext.overlay` reaches `validateLevelUp` / `applyLevelUp`. A replacing copy's own `hb-` id and an archived
  card are "Unknown domain card" for a new pick; a traded-out card resolves archived rows too (held cards keep working).
- **Server picks**: `characters.takeCard` and `levelUp.apply` read `contentOf` once and decide with the same functions;
  `assertCardsUnshared` names cards through the overlay; a gained card's "when you choose this card" use runs the
  campaign's effect (`resolveCardEffect`, `cardActor(…, overlay)`).
- **Sheet**: `sections/domains.tsx` Domain Deck lists `deckCards(overlay)`, decides with the overlay, marks homebrew
  cards ("· Homebrew", `data-homebrew`); level-up mode's chosen / trade names resolve through it.
  `level-up/tier-pickers.tsx` names a chosen homebrew card; `src/lib/party/level-up.ts` `cardName` / `targetNames`
  take an optional overlay.
- **Homebrew page**: `src/components/homebrew/library/index.tsx` (`HomebrewLibrary`): type buttons with counts,
  a name search, loading / switched-off / empty / no-match states, an error boundary with an alert (rule 11). Cards
  open `CardEditor` (`src/components/homebrew/cards/index.tsx`): Copy (HB3), **New domain card** form (Create is
  disabled until every field is filled), Card details (name, domain, type, level, Recall Cost; "Save card details"
  sends each changed field in turn, each on the version the previous one wrote), Card text and Effects (JSON) as in
  HB3, mode, Archive / Restore, holders, **Earlier versions** with Restore. Unsaved edits are overrides over the live
  entry (rule 13: nothing copied into state from props), so a restore shows at once.
- **Campaign settings** (`src/components/config/shell/panel.tsx`): a "Homebrew" link at the end of the section nav.
- Tests: `tests/convex/homebrew-cards.test.ts` (+3: every printed field and its ranges; createNew; revisions and
  restoreVersion over the 10-version cap), `tests/convex/homebrew-card-picks.test.ts` (deck listing; takeCard accepts /
  refuses; levelUp.apply and the client's `validateLevelUp` agree; a held card stays held through level, domain and
  archive; holders), `tests/unit/homebrew/library.test.tsx`, authz entries for the five new functions,
  `tests/e2e/homebrew-library.spec.ts`.

## API for later tracers

```ts
// pure (src/lib/domain/level-up)
deckCards(overlay); cardsWithin(sheet, level, cap, sources, mode, overlay); cardTakeProblem(sheet, id, sources, mode, overlay);
validateLevelUp(sheet, choice, { ...ctx, overlay }); cardsAboveLevel(sheet, choice, overlay);
cardName(id, overlay); targetNames(pick, sheet, overlay);   // src/lib/party/level-up.ts
// public functions
api.homebrew.library;
api.homebrewCards.{createNew, revisions, restoreVersion, holders}; homebrewCards.update change: name | domain | level | type | recallCost | text | effects
// client
<HomebrewLibrary campaignId readOnly />; LIBRARY_TYPES; CardEditor, CopyCard, NewCard (src/components/homebrew/cards)
```

## Out-of-owns changes needed

1. `src/app/(gm)/campaigns/[campaignId]/party/[characterId]/level-up-draft.tsx` line ~240: pass the overlay to the
   client check, or a homebrew card chosen at level-up shows "Unknown domain card." and blocks Finish on the web
   (the server accepts it):
   `validateLevelUp(sheet, choice, { allowExpansion: hopeAndFear, domainCardLevels, multiclassSpellcast, overlay: useHomebrewOverlay() })`
   (call `useHomebrewOverlay()` at the top of the hook). Same file line ~230: `cardChoiceAsks(gained, (id) => resolveCardEffect(overlay, id))`
   so a homebrew card's "when you choose this card" picks are asked.
2. `src/app/(gm)/campaigns/[campaignId]/party/[characterId]/level-up-ribbon.tsx`: `cardName(id, overlay)` /
   `targetNames(pick, sheet, overlay)` to name a homebrew card in the ribbon (it shows the `hb-` id otherwise).
3. Phone (`apps/mobile/src/features/sheet/level-up/deck.tsx`, `draft.tsx`): the same overlay arguments (PH1 / later).

## Checks

- `pnpm typecheck`, `pnpm lint`: pass.
- vitest (`--maxWorkers=2`): homebrew-cards, homebrew-card-picks, authz/homebrew-cards, unit/homebrew/library,
  unit/homebrew/provider, unit level-up / domain-deck / domain-deck-level-up / domains-exhausted / level-up-draft,
  convex domain-deck / level-up / rules-ws, authz-matrix, unauthenticated-sweep: pass.
- e2e (ports 3157 / 3426, servers started by hand, `E2E_REUSE_SERVERS=1`; the managed web server timed out on the
  loaded machine): `tests/e2e/homebrew-library.spec.ts`, `tests/e2e/homebrew-card.spec.ts` (HB3's, unchanged
  labels): pass. `/homebrew` was already in `tests/e2e/unauthenticated.spec.ts` (HB3); no new route.
- `scripts/perf/bundle.mjs` not run.

## Open questions

1. **Other types in the library** are listed read-only (name, detail, mode, archived) with "Editing … here comes in a
   later update." HB12 / HB13 / HB16 own their editors but not `src/components/homebrew/library/**` or the page; they
   need one line each in `library/index.tsx` to open their editor (or the library should move to a shared owner).
2. **Restore of a version** restores the printed fields and effects only; the mode and the archive state stay as they
   are (they have their own buttons and checks, e.g. one live replacing copy).
3. **Field limits** (name 60, level 1-10, Recall Cost 0-10, text 4,000) live in `convex/homebrewCards.ts`; the forms
   use HTML constraints and show the server's message. PH1 wants limits in `src/lib/homebrew` (not HB6's): moving
   them to `src/lib/homebrew/limits.ts` is a small follow-up.
4. **Character creation** keeps the SRD's level-1 cards (the acceptance names the level-up and deck pickers only);
   offering homebrew cards in the creation wizard is not done.
5. **A beside copy and its original** are both listed in the deck (they are separate entries by design).
6. **Search** matches the name only.
