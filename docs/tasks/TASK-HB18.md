# TASK-HB18: Website readers: wizard, roster, dice box, rests

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB18, bead dcm-jh6d.73. Branch `hb18-readers` from master
(HB1-HB15, HBW, HBW2, LT1 merged).

## Goal

The character wizard, the rest of the sheet, the roster, the dice box and the rest picker offer and show the campaign's
version.

## Done

- **Wizard logic** (`src/lib/party/wizard-logic.ts`, shared with the phone): `WizardOptions.overlay?` (the campaign's
  homebrew). With it, `primaryWeaponsFor` / `secondaryWeaponsFor` / `armorFor` list each book item as the campaign has
  it (a live replacing copy under the book's id) plus the live beside / new ones under `hb-<key>` (HB13's
  `besideItemIds`); `domainCardOptions` does the same for cards (as HB6's `deckCards`) and filters level 1 and the
  class's domains on the campaign's version, so a copy that changes level or domain moves with it. A replacing row's own
  `hb-` id and archived rows are never offered, so a replaced entry is offered once. `normalizeWizard` and
  `suggestedLoadout` read the same lists, so homebrew picks survive and archived ones drop. New `wizardWeapon(id, opts)`
  / `wizardCard(id, opts)`; `gearSummary(state, opts?)` reads the campaign's armor and passes the sheet's scope to
  `derivedDefense` / `derivedThresholds` while the campaign has homebrew. Without an overlay (or an empty one) every
  function returns what it did before.
- **Wizard UI** (`party/new/wizard.tsx`, `steps-5-9.tsx`): `opts` carries `useHomebrewOverlay()`; weapons, armor and
  domain cards show the campaign's text and numbers with " · Homebrew" after the name (cards: in the meta line and
  `data-homebrew="true"`); card art is the resolved card's (a copy keeps its original's, a card made from scratch has
  none); the shared-card refusal names the campaign's card.
- **Dice box** (`components/party/dice/dice-box.tsx`, `situations.ts`): the damage sources and the magic-source check
  read `resolveWeapon(overlay, …)` (a homebrew weapon's damage, " · Homebrew" in its label); `FeatureScope` passes the
  overlay to `rollOptions` / `weaponOverrides`; `campaignDieMods(overlay)` gives `situationalDice` the campaign's card
  and feature effect labels first, then the SRD tables (a homebrew feature's situational Hope Die is offered on a
  Presence Roll).
- **Rest picker** (`components/party/rest/picker.tsx`): the free loadout / vault swap lists name cards through
  `resolveCard` (marked " · Homebrew"). The rest features themselves come from the server (`rests.ts`, HB17's owns).
- **Roster** (`party/roster.tsx`, `roster-evasion.tsx`): a roster card's Evasion reads the sheet's scope (Hope & Fear,
  Motherboard, overlay) while the campaign has homebrew, so it equals the sheet's; without homebrew, unchanged.
- Not changed: `sections/identity.tsx`, `party-display.ts` and `src/lib/domain/dice/index.ts` show no card, feature,
  weapon or armor that homebrew can change (class, subclass, ancestry and community names only; Q1 a: no whole new ones).

## Checks

- `pnpm lint`, `pnpm typecheck`: clean.
- `vitest --maxWorkers=2`: `tests/unit/homebrew/wizard.test.ts` (8), `tests/unit/homebrew/dice-box.test.tsx` (4), and the
  related wizard-logic, wizard-steps, dice-ui, situations, rest, purposeful-design, lazy-boundaries, motherboard,
  identity-label, downtime-reference, account-drafts and homebrew suites: all pass.
- Bundle (`scripts/perf/bundle.mjs`, raw KB initial JS, master `1d47ac9854` -> this branch): Dashboard 1,175 -> 1,175,
  Party 1,032 -> 1,032, sheet 1,940 -> 1,941, wizard (`party/new`) 1,569 -> 1,572. Within 5 KB.

## Out of owns (needed for the acceptance "A new character can start with a level 1 homebrew card and Tier 1 homebrew gear")

`convex/characters.ts` `create` / `sheetFromDraft` still check the draft against the book (`getWeapon`, `getArmor`,
`getDomainCard`), so the server refuses a draft with `hb-` ids. The patch (checked with `git apply --check` and `tsc` on
a scratch copy) reads `contentOf` once in `create`, resolves weapons, armor and cards through the overlay, refuses an
archived row or a replacing row's own `hb-` id (as `assertEquipment`'s `unpickable`), and passes the overlay to
`assertEquipment` and `assertCardsUnshared`. A campaign without homebrew costs no extra read (`contentOf`).

## Open questions

1. **Overlay still loading.** The wizard's `update` saves `normalizeWizard(raw, opts)`; a click before the campaign's
   homebrew has loaded drops a homebrew pick restored from the account draft (the overlay is empty for that moment).
   Narrowest reading: kept as is; the provider answers within the first render or two.
2. **Situations by label.** The dice box finds a situational Hope Die by the effect's label (as before), the campaign's
   labels first. A replacing copy that renames the step leaves a sheet effect made before the edit under the book's
   label; the box then offers the book's die while the server (which resolves by the effect's card / feature id) may not.
3. **Roster Evasion without homebrew** keeps its old call (no scope), so existing numbers do not move; with homebrew it
   uses the sheet's scope. Unifying both is a one-line change if wanted.
4. **`sections/domains.tsx`** (HB15 note: `usedSpellLines(sheet, card.id, overlay)`) is not in HB18's owns; left for
   HB21.
5. **Phone** (`apps/mobile/test/features/party-create/wizard.test.tsx`): 7 tests fail on master's fixture
   (`campaigns:get $.hasHomebrew: missing`), not from this change; the phone wizard passes the overlay in HB19.
