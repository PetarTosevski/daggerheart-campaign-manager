# TASK-HB21: Close the gaps, switch on

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB21, bead dcm-jh6d.73. Branch `hb21-close-gaps` from
`hb-integration` (every homebrew tracer except PH3).

## Goal

No code path can skip the campaign's version without the compiler or lint saying so, the whole flow has a two-browser spec,
and the switch can go to Everyone once the user says so. The switch is unchanged: `defaultMode: "owner"` (Only me).

## Done

### The overlay is required

- **Server** (`convex/lib/*.ts`, `convex/*.ts`): every helper that fell back to the book (`overlay = NO_HOMEBREW`, about 100 in
  19 files) now requires it, and so do the option objects (`pickFeature`, `rollCount`, `actorSheetAfter`, `BuiltRun`,
  `endAdversaryConditions*`, the hit window's scopes, `featureScope`, `ownedHere`, `assertCardsUnshared`).
- **Entry lookups** (`cardRows.ts`): a `SourceLookup` carries the homebrew it reads (`usesLookup(overlay).overlay`), so the
  functions that only took a lookup parse homebrew effect ids too. The lookup is required; `endOnSheet`, `endTokensGone` and
  `endSpellCast` take a lookup or an overlay (`Entries`), never neither.
- **Pure rules** (`src/lib/domain`): `FeatureScope.overlay`, `OwnedScope.overlay`, `LevelUpContext.overlay`,
  `FeatureUseInput.overlay` and `DelegatorInput.overlay` are required, and the overlay argument of the card pickers
  (`deckCards`, `cardsWithin`, `cardTakeProblem`, `cardsAboveLevel`), `sheetFacts`, `overrideEvasion`, `pcTarget`, and the
  lookup of `cardChoiceAsks`.
- **Still optional, on purpose:**
  | what | why | guard |
  |---|---|---|
  | the `scope` argument of `owned`, `passiveMods`, `derivedDefense`, `rollOptions` and their kin | no scope at all means "the numbers read as before" (`homebrewCounts`), and about 250 rules tests call them so | lint `homebrew/scope-argument`: app code passes it, `undefined` included |
  | the overlay argument in `src/lib/{import,party,combat-map}`, `src/lib/equipment-rules.ts` and `src/components` | outside this tracer's files | the same lint rule for the functions it names; `importWeapons`, `importArmor`, `importCards`, `importCard`, `draftFromReading`, `heritageCards` and the option objects (`WizardOptions`, `EquipmentOptions`) have no guard |
  | `blockOf`, `adversaryType`, `endCasterAreas`, `endAreasOnCasterEvent`, `areasAfterMove`, `endAreasOwnerLeft`, `forcedMoveReduceOf`, `RiderEnv`, `allyAutoRuns`, the hit keyword readers | without it they read the campaign's own homebrew themselves, never the book | none needed |
  | `FeatureRunContext.overlay` | only a run with `sheet` uses it; both callers pass it | `close-gaps.test.ts` |

### Lint (`eslint.config.mjs`, two rules, warnings)

- `homebrew/srd-lookup`: importing one of the book's lists or lookups that homebrew can replace, `import()` included, outside
  `src/lib/srd` and `src/lib/homebrew/resolve`. The exceptions are files, in four groups with the reason: copying or comparing
  with the original, the Lorekeeper's book versions, lists that resolve every id, and tables searched by a label.
- `homebrew/scope-argument`: the table above.
- `src`, `convex`: zero warnings with the patch below. Without it three: `sheet-helpers.ts` (`resolveCards`, unused), the dice
  box's traits, `usedSpellLines` in `domains.tsx`.

### Gaps found and closed

Each gave the book's answer in a campaign with homebrew:

| gap | file |
|---|---|
| A rest ignored timing uses of new cards and rest benefits of new features | `rests.ts`, `restView.ts`, `restHooks.ts` |
| The GM's "end with Fear" list did not know homebrew effects | `combatEffects.ts` |
| A question before an attack roll did not list a homebrew feature's answer to its player | `adversaryActionsReads.ts` |
| Channel Raw Power used the book card's level and name, and did not offer new cards | `classes/sorcerer.ts` |
| A Brawler with a homebrew weapon counted as unarmed (Brawler's Strike, +1 Evasion) | `classes/brawler.ts` |
| Effects of a used homebrew item had no numbers and no endings | `cardRows.ts`, `conditionMarkers.ts`, `cardRunner.ts` |
| Cloaked or Hidden from a homebrew feature ended on any move or attack | `combatMovement.ts`, `cloakPrompts.ts` |
| Tags of a replaced card (On Fire) hurt with the book's dice; attackers and bearers now share `lib/tagRiders.ts` | `adversaryFeatures.ts` |
| Sturdy and the other passives against an attacker | `adversary-actions/attack.ts` |
| Unshakable, `holdsSource`, recall reductions, token housekeeping at a rest (review 2026-12-26) | `unshakable.ts`, `cardRows.ts`, `cardHand.ts`, `cardHandView.ts` |
| Caster-side ends of a roll, defeat ends, area conditions of an attack's target, a triggered use's writes | `combatCards.ts`, `combatActions.ts`, `combatAreas.ts` |
| A PC played "as" an adversary by its book name | `adversaryFeatures.ts` |

Nothing changes in a campaign without homebrew: `contentOf` reads no homebrew table when the counts are 0, and an empty overlay
is the book.

### The sweep (`tests/convex/homebrew-sweep.test.ts`)

One campaign with a replaced card, two features, a weapon, an armor, a loot item and an adversary, all played. Every public
query of the runtime inventory runs as the GM and as the player, with its matrix entry's arguments. No answer may hold an
original's name, words or numbers (Ash's derived thresholds and Armor Score included); a player never gets the adversary's
words, attack, features or numbers, and reads its name only where play shows any adversary's name. A query that refuses must
be in a reasoned list, so a new query can't be missed. A control list proves the canaries are reachable.

Also there: a rest with a new card, a session-start use that waits is offered as `action` in the drawer and the hand (HB22),
a before-roll question with a new feature.

### Browser specs and documents

- `tests/e2e/live-homebrew.spec.ts`, `tests/e2e/a11y-homebrew.spec.ts`: written, not run here.
- `docs/game-interpretation.md` "Homebrew content per campaign"; `docs/data-model.md`; `docs/performance.md` "HB21" has the place
  for the bundle numbers (`HB21-NUMBERS`).

## Out-of-owns changes needed (with this commit)

One patch, `HB21-out-of-owns.diff` (handed to the orchestrator). **Without it typecheck fails and existing tests break**,
because their calls leave out arguments that are now required.

1. `convex/migrations/{sheetEffectCaster,vanishingActMarker}.ts`: pass `NO_HOMEBREW` (they are older than homebrew).
2. `src/components/party/features/panel.tsx`, `apps/mobile/src/features/sheet/features/class-features.tsx`: the overlay for a
   feature's options (Channel Raw Power's cards).
3. `src/components/party/dice/dice-box.tsx`: the trait shown reads homebrew passives, as the server's roll does.
4. `party/[characterId]/sections/domains.tsx`: a grimoire's used spells by the campaign's names (HB15, HB18 notes);
   `sheet-helpers.ts`: `resolveCards`, unused, goes.
5. Existing tests: the explicit `NO_HOMEBREW` (or `srdUses`, `cardEffect`), written by a script; no expectation changed.
6. `apps/mobile/test/features/homebrew/card-journey.test.tsx`: new, a card from the phone's editor to the phone's sheet.

7. `apps/mobile/test/features/sheet-levelup/level-up.roles.test.tsx`: the overlay, as in 5.

**The switch**, only after the user says so: `HB21-switch.diff` (handed to the orchestrator). It is one line, removing
`defaultMode: "owner"` from the `homebrew` row of `src/lib/admin/features.ts` (no saved switch then means Everyone), plus six
test files that relied on that default. A mode the owner already saved on the Admin page wins over the default, so the same
thing can be done there without a release.

## Checks

With the out-of-owns patch applied:

- `tsc --noEmit` web and phone: 0 errors (web before the last rebase, which brought phone files and one e2e spec).
- eslint on `src`, `convex`, the config and the changed tests: 0 warnings; the changed phone files: 0 errors, no new warning.
- vitest (`--maxWorkers=2`): the changed test files and every `homebrew` file (107 files, 1,318 tests; one failed for a missing
  overlay in its fixture, fixed and rerun); 22 related server files (rests, cloaked moves, death, attacks, cards, riders,
  prompts, sessions, schema guard) with the sweep: 405 tests; 11 client files (dice box, features panel, sheet): 152. All pass.
- jest: the card journey, level-up roles and sheet features: pass.
- On the base branch: the sweep over every query passes there too, so the reads were clean already; all but one of the 13
  `close-gaps.test.ts` tests and two of the three rest / start / question tests fail there. With two reads broken by hand (the
  hand without the overlay, the thresholds without a scope) the sweep fails on exactly those.
- Not run (GitHub Actions): the full suites, the build, Playwright, `bundle.mjs`, `convex-bundles.mjs`.

## Known limits

- A feature that runs partly in code but is not one of the 13 built-in ones (Unshakable, Hardy, Efficient, Celestial Trance,
  Oasis, `READ_OUTSIDE_OWNED`) keeps that code when a replacing copy changes its steps.
- Brawler's Strike keeps I Am the Weapon's dice when the weapon entry "Brawler's Strike" is replaced.
- The sweep reads what this world shows. Queries that came back empty (area, sanction and ally-pick lists of other kinds) are
  covered by the HB tracers' own tests.

## Open questions

1. Should a replacing copy of Unshakable, Hardy, Efficient, Celestial Trance or Oasis with steps of its own switch the coded
   part off, as for the 13?
2. Should a replaced "Brawler's Strike" change the dice of I Am the Weapon?
3. HB12b question 1 stands: may a given feature take the place of the ones in `READ_OUTSIDE_OWNED`?
4. CB p.7 and p.165 are named by the plan, but the repository records no wording for them, so the document cites the pages only.
