# TASK PI1: imported characters keep their advancements (dcm-d5tz.1)

Plan `.omc/plans/import-advancements.yaml`, wave 1. Bug dcm-d5tz: a level 3 import saved `traitMarks: {}`, no
`advancements` and any number of domain cards, so its next level-up behaved as if no advancement had ever been taken.

## What changed

- **Draft** (`src/lib/import/draft.ts`): two optional fields. Drafts without them still parse, so the current review,
  the phone app and old fixtures compile and keep working.
  - `advancementTicks?: AdvancementTick[]`: the ticked boxes, as the paper sheet shows them.
  - `multiclass?: { classId, domainId, subclassId, spellcastTrait? }`: needed with a `multiclass` tick.
- **Rules** (`src/lib/import/advancements.ts`, pure): `importAdvancements(input, allowExpansion)` turns the ticks, level,
  cards and Experiences into the sheet's `advancements`, `traitMarks`, `subclassRank`, `multiclass` and Combo Die. It
  replays each level with `validateLevelUp` / `applyLevelUp` on a stand-in sheet whose numbers can't hit a cap, and
  returns every problem as a message.
- **Save** (`src/lib/import/sheet.ts`): `sheetFromImport` refuses with the first problem as PHOTO_IMPORT_RULE and saves
  the advancement record. The numbers read off paper (HP, Evasion, traits, Proficiency) are kept as they are; the
  picks are a record and are not applied again. Cards of a multiclass domain are allowed at Book reach (half the level,
  rounded up).
- **Reading** (`src/lib/import/sheet-photo.ts`, `convex/photoImport.ts`). The wire schema gains three fields and is
  still union-free (the guard test stays at 0; string `enum` is not a union):
  - `advancements: { tier, option, traits }[]`: one entry per ticked box.
  - `markedTraits: TraitId[]`.
  - `photos: { kind: "sheet" | "domainCard" | "other", cardNames }[]`: one entry per photo, in upload order.

  The prompt describes the level-up page (three tier sections, one box per slot, Proficiency and Multiclass as a joined
  pair) and the trait marks on page 1.

## How a tick becomes a level (orchestrator defaults)

- Tier 2 ticks fill levels 2-4, tier 3 ticks levels 5-7 and tier 4 ticks levels 8-10, up to the character's level.
  Within a tier the ticks go in `OPTION_ORDER`, each into the first level with room, two picks per level. Proficiency
  and Multiclass take a whole level.
- Cards are taken lowest level first, with ties in the imported order:
  1. the two starting cards;
  2. each level's card;
  3. each `domainCard` pick's card, after its level's card.

  A slot skips cards not yet within reach, so a multiclass domain's cards wait for the multiclass.
- The achievement Experiences of levels 2, 5 and 8 are the imported Experiences after the first two, in order.
  `experienceId` points at them.
- A `traits` tick's targets are trait ids. An `experiences` tick's targets are the Experiences' positions in
  `draft.experiences` (`"0"`, `"2"`), which become Experience ids.
- Imported advancements carry no `at`, so they can't be undone as a session's level-up.

## Draft shape PI2 renders

```ts
type AdvancementTick = {
  tier: number;              // 2 | 3 | 4
  option: AdvancementOption; // "traits" | "hp" | "stress" | "experiences" | "domainCard" | "evasion" | "subclass" | "proficiency" | "multiclass" | "comboDie"
  slot: number;              // which box of that option in that tier, 0-based (< OPTION_RULES[option].slots)
  targets?: string[];        // traits: two trait ids; experiences: two draft positions ("0".."11"); others: none
};
ImportDraft.advancementTicks?: AdvancementTick[];                  // absent = none
ImportDraft.multiclass?: { classId; domainId; subclassId; spellcastTrait? };
```

The grid per tier is `OPTION_RULES` from `src/lib/domain/level-up` (`slots`, `fromTier`, `cost`; `offersOption` hides
Combo Die for non-Brawlers). `OPTION_NAMES` in `advancements.ts` holds short names.

### Helpers in `src/lib/import/advancements.ts`

| Helper | Returns |
| --- | --- |
| `picksNeeded(level)` | `{2, 3, 4}`: pick slots each tier must fill (level 3: `{2: 4, 3: 0, 4: 0}`) |
| `picksTicked(ticks, tier)` | slots ticked in a tier (cost-2 options count 2) |
| `importCardsAllowed(level, ticks)` | `level + 1` + the number of `domainCard` ticks: the "k of n" cap |
| `experiencesNeeded(level)` | 2, plus 1 for each of levels 2, 5 and 8 reached |
| `importAdvancements(input, allowExpansion)` | `{ advancements, traitMarks, subclassRank, multiclass?, comboDie?, problems }` |

`importProblem(draft, allowExpansion)` still gives the first problem of the whole draft. Advancement problems come last,
after the class, heritage, equipment, card and HP checks.

### Read result (`PhotoReadResult`, `photoImport.read`)

- `draft.advancementTicks`: prefilled from Claude's ticks.
  - Each tick takes the next box of its tier and option.
  - A tick outside tiers 2-4, an option the tier or class doesn't offer, or a box past the option's slots is dropped,
    and `advancementTicks` is flagged unreadable.
  - A `traits` tick takes the traits written beside it if Claude saw any. Otherwise, in the character's current tier,
    it takes the next two marked traits. Without either it has no targets and `advancementTicks.<i>` is unreadable.
- Flag paths:
  - `advancementTicks`: the whole grid (Claude listed `advancements` or `markedTraits` as unreadable or uncertain, or a
    tick was dropped). It is not flagged at level 1.
  - `advancementTicks.<i>`: one tick, at its position in the draft. It is uncertain when Claude listed
    `advancements.<j>`, and unreadable for an `experiences` tick (the paper doesn't say which two got +1) and for a
    `traits` tick without targets.
  - `multiclass`: unreadable whenever a `multiclass` tick is read (the sheet has no multiclass field).
  - `ALL_DRAFT_PATHS` (the blank form) now includes `advancementTicks`.
- `photos: { kind: "sheet" | "domainCard" | "other" }[]`, in upload order.
- `photoCards: { id, uncertain }[]`: cards recognised on card photos. Their ids are also added to `draft.domainCards`, so
  they arrive ticked. `uncertain` comes from Claude's `photos.<i>.cardNames.<j>`.
- Card-photo names that match nothing: `unmatched` entries with `field: "photoCards"`.
- A reply with only card photos (no sheet fields) is not blank.

## Problem messages (exact text)

Tick checks, per tier:

- `<Option> isn't offered in tier <t>.` (Upgraded subclass, Proficiency or Multiclass in tier 2)
- `Combo Die: only a Brawler has a Combo Die.`
- `<Option> has one box in tier <t>.` / `<Option> has <n> boxes in tier <t>.` (too many ticks, a repeated or
  out-of-range `slot`)
- `Tier <t> opens at level <5|8>: untick its advancements.`
- `Tier <t> needs <n> advancement picks at level <L> (two per level, Proficiency and Multiclass take both); <k> ticked.`

Counts:

- `A level <L> character has exactly <n> domain cards; <k> chosen.`, with
  ` with the additional domain card advancement` before the semicolon when a `domainCard` tick is present.
- `A level <L> character has at least <n> Experiences (two to start, one more at levels 2, 5 and 8); <k> listed.`
  (level 2 and up only).

Other messages:

- `Choose the class you multiclassed into.` (`sheetFromImport`, a multiclass tick without `draft.multiclass`)
- `Domain cards must come from the class's or the multiclass's domains.` (with a multiclass)
- `Tier <t>'s advancements don't fit two picks per level: Proficiency and Multiclass take a whole level.`
- `Fill in the level.` (`importAdvancements` with a level that isn't 1-10)
- `Level <L>: <level-up rule message>`: any `validateLevelUp` message from replaying that level, for example
  `Level 2: Choose two different character traits.`, `Level 2: agility is marked this tier.`,
  `Level 3: Choose two different Experiences.` or `Level 5: Scramble is out of reach at this level.`.

Tick and count problems are all listed. The replay runs only when there are none, and stops at its first failing level.

## Judgement calls

- **Earlier tiers' trait picks:** marks clear at levels 5 and 8 (CB 109), so for a tier below the current one the paper
  doesn't show which traits a `traits` pick took. Claude fills them only if they are written beside the box.
  Otherwise the review asks for them.
- **Experiences picks:** never prefilled; the review asks for the two Experiences.
- **Multiclass:** the paper sheet has no field for it. A multiclass tick flags `multiclass`, and the draft carries it once
  the player chooses it. PI2's plan doesn't list a multiclass picker; see follow-ups.
- **Experience count:** at level 2 and up, the import needs an Experience for each achievement (2 + one per achievement
  level reached). Level 1 imports keep accepting fewer.
- **Card count at level 1:** exactly 2, as the user decided for every level. `tests/unit/equipment-rules.test.ts` (not
  owned) had a level 1 draft with no cards; it now lists two Bard cards.
- **The `validDraft` fixture** (`tests/fixtures/photo-import/index.ts`, not owned) is now a valid level 5 under the new
  rules: 4 Experiences, 6 cards and tier 2 / tier 3 ticks. The review, flow, identity-label, authz (`play`) and Convex
  tests that use it pass unchanged.
- **Cards to levels:** the default "lowest level first" is refined. A slot takes the first card within reach at that
  level, so a multiclass domain's level 1 card isn't spent on level 2 before the multiclass.
- **`slotBonuses`** is still not set on imports, as before PI1. A multiclass foundation's slot (At Ease, Battlemage)
  is already in the HP or Stress read off paper.

## Checks

- `npx vitest run --maxWorkers=2` on these files: 90 tests, plus 302 in `tests/convex/authz/play.test.ts`.
  - `tests/unit/import-advancements.test.ts` (new)
  - `tests/unit/sheet-photo.test.ts`
  - `tests/convex/photo-import.test.ts`
  - `tests/unit/photo-import-review.test.tsx`
  - `tests/unit/photo-import-flow.test.tsx`
  - `tests/unit/identity-label.test.tsx`
  - `tests/unit/equipment-rules.test.ts`
- `pnpm typecheck:web`, `pnpm typecheck:mobile`, and eslint on the changed files.

## Follow-ups

- PI2: the grid, the card cap, the trait and Experience target pickers for the flagged ticks, and a multiclass picker.
- The phone app's review (`apps/mobile/.../photo-import/review.tsx`) has no grid. A level 2+ import there can't save
  until it gets one (out of scope; follow-up bead).
