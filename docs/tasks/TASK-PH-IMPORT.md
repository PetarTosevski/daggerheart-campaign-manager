# TASK PH-IMPORT: phone photo import after PI1/PI2, and Huge / generate-into-draft on the phone map

Beads dcm-7njn (P1) and dcm-5rhs.22. Phone app only (`apps/mobile`); no server or website change.

## 1. Photo import review (dcm-7njn)

Since PI1 (`docs/tasks/TASK-PI1.md`) the server refuses a level 2+ import without exact advancement picks and an exact
domain card count (PHOTO_IMPORT_RULE), so the phone could not save one. The phone review now matches the website's PI2
review (`docs/tasks/TASK-PI2.md`), using the same pure helpers from `src/lib/import/advancements.ts`
(`picksNeeded`, `picksTicked`, `importCardsAllowed`, `experiencesNeeded`) and `importProblem` for Save.

- **Advancement grid** (`apps/mobile/src/features/party/create/photo-import/advancement-grid.tsx`): one block per tier
  the level reaches (or that still has ticks). Each option has one checkbox per slot (`OPTION_RULES`); Proficiency and
  Multiclass have one wide box. "k of n picks" per tier; an unticked box past the tier's picks is disabled.
  - Flagged ticks (`advancementTicks.<i>` in `unreadable` / `uncertain`) are red with their note. The flag stays with
    the box Claude read. A flag on `advancementTicks` puts the note on the grid.
  - A `traits` tick gets two trait buttons (a trait another traits box of the tier took is disabled). An
    `experiences` tick gets two buttons from the Experience list, stored as positions. A `multiclass` tick opens the
    multiclass chooser (class, a domain the own class lacks, foundation card, Spellcast trait when both have one); it is
    red while `multiclass` is flagged and unset.
- **Review** (`review.tsx`):
  - Notes as the website: matched nothing / couldn't read / not sure, each red. A `blank` read says so at the top.
  - Unreadable numbers open empty. New fields: Base Evasion, Proficiency, HP max / marked, Stress max / marked, Hope,
    Armor slots marked.
  - Experiences are rows (name, modifier, Remove, Add Experience). A level 2+ draft gets an empty row per missing
    achievement Experience and a line with the count. Removing an Experience fixes the `experiences` ticks' positions.
  - Domain cards: every card in reach (`unlockLevel`, the multiclass domain at Book reach with its tick), sorted by
    level; "k of n chosen" (`importCardsAllowed`); unticked cards disabled once full; a chosen card out of reach stays
    listed as "out of reach: untick it". Cards from card photos (`photoCards`) say "From a card photo"; an unsure one is
    red. Unmatched card-photo names are listed.
  - Save stays disabled until `importProblem` is null.
- **Take photo** (`flow.tsx`): `expo-image-picker`'s `launchCameraAsync` after `requestCameraPermissionsAsync` (already
  a dependency, no new package). A denied permission shows a message pointing to Choose photos. Chosen and taken photos
  join one list up to `MAX_PHOTOS` (extras left out with a message); each row has Remove; both buttons are disabled
  when the list is full. `app.config.ts` lists the `expo-image-picker` plugin with photo and camera permission texts
  (microphone blocked).

## 2. Combat map: Huge and the draft choice (dcm-5rhs.22, MF2 follow-up)

- The create lists (`gm/maps-panel.tsx`, `gm/empty-maps.tsx`) and the Scene card's size list (`edit/edit-tools.tsx`)
  read `src/components/combat-map/maps/sizes.ts` (`MAP_SIZE_PRESETS`): Huge 64 x 48 is the fourth size.
- Generate / Another version on a map with a draft (`combatMapDraft.status`) first shows "This map has an unpublished
  draft. Where should the new layout go?" with Discard the draft (`target: "published"`), Generate into the draft
  (`target: "draft"`) and Cancel. A `COMBAT_MAP_HAS_DRAFT` refusal (a draft started after the click) shows the same
  choice.
- The editor reads `combatMapDraft.status` once and passes it to the draft bar (`DraftBar` takes `status`), so the
  query is not subscribed twice.

## Tests

- `apps/mobile/test/features/party-create/photo-import.test.tsx`: grid and pick cap, card cap and the
  additional-domain-card tick, flags and the traits chooser, Experiences chooser, empty achievement row, multiclass
  chooser and its domain's cards, card-photo cards; Take photo (permission, shot joins the list, Remove), denied
  permission, full list.
- `apps/mobile/test/features/combat-edit/generate-draft.test.tsx`: Huge generate, the choice and Cancel, both targets,
  the choice after `COMBAT_MAP_HAS_DRAFT`.
- `combat-gm/roles.test.tsx` (Maps panel creates Huge), `combat-view/view.roles.test.tsx` (empty GM screen lists Huge).

## Defaults (not asked)

- Phone review keeps single ancestry only and no secondary weapon, pronouns, gold or inventory fields (as before);
  the draft's read values for those are saved unchanged.
- Experience rows' new entries default to +2, as the website.
- The camera shot uses the library picker's quality (0.88) and no editing step.
