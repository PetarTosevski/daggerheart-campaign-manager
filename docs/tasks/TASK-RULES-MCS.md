# TASK-RULES-MCS: House rule "Multiclass Spellcast trait"

Status: Review. Bead dcm-jh6d.72 (epic dcm-jh6d). User request 2026-11-14. Builds on TASK-SS2 (the book's multiclass
Spellcast choice) and the rule registry (TASK-RULES-RS0).

## Rule

CB p.111: "If you did not previously have a Spellcast trait and now require one for your multiclass, you must use the
Spellcast trait noted on your new subclass." Registry rule `multiclassSpellcast` (area Level-up, no registry code, every
frame), edited in House rules by the GM / co-GM and locked during a live session like every rule switch:

| Mode | Label | Effect (only when the original subclass has no Spellcast trait and the multiclass subclass has one) |
|---|---|---|
| `book` | Book | The new subclass's trait, as printed. |
| `anyTrait` | Any trait (not in the books) | The player picks any of the six traits at the multiclass level-up. |
| `anyTraitHalved` | Any trait, halved (not in the books) | As Any trait; a pick other than the new subclass's trait counts half, `Math.floor` (+3 → +1, +1 → 0, −1 → −1). |

No Manual mode: nothing for a GM note to replace (the registry test allows this one rule without it).

## Defaults taken (user may revise)

1. **No pick under Any trait** = the new subclass's trait (stored as such by `applyLevelUp`); the pickers preselect it.
2. **Mode changes are read live**: sheets are never rewritten. Back on Book, a stored pick Book doesn't allow resolves as
   the new subclass's trait (`spellcastTraitOf`); switching from halved to Any trait un-halves it, and so on.
3. **Non-roll readers use the same effective (halved) value** (open sub-point): dice or amounts "equal to your Spellcast
   trait", Seraph Prayer Dice, Warlock Tribute Favor, Witch Hex maximum and Commune dice.
4. A character with an own Spellcast trait is unaffected in every mode (the book's choice of two stays).

## Implementation

- **Helper** (`src/lib/domain/characters/spellcast.ts`): `multiclassSpellcastOption` / `…Problem` /
  `resolvedMulticlassSpellcast` / `spellcastTraitOf` take the mode (default Book); new `effectiveSpellcast(sheet, mode,
  traits?)` returns `{ trait, value, halved }` and is the one place the value is computed.
- **Registry / data**: `src/lib/rules/registry.ts`, `convex/lib/validators/ruleModes.ts` (`campaigns.ruleModes.
  multiclassSpellcast`, widened, optional; `ruleChangeValidator` gains the member), `WIRED_RULES`. No sheet field: the pick
  is the existing `multiclass.spellcastTrait`.
- **Level-up**: `LevelUpContext.multiclassSpellcast`; `convex/levelUp.ts` passes `ruleMode(campaign, …)`; the web
  level-up draft passes it to `validateLevelUp` and the picker (`tier-pickers.tsx`) shows six trait buttons off Book.
- **Import review**: `sheetFromImport` / `importProblem` / `importAdvancements` take the mode; `photoImport.create` passes
  the campaign's; the web and phone review forms read `ruleSettings.get` and their multiclass pickers offer any trait.
- **Readers of the value** (all through `effectiveSpellcast`, mode from the campaign):
  - Spellcast Rolls and "reaction rolls using your Spellcast trait": `cardActor` (`convex/lib/cardRunner.ts`) sets
    `ActorState.spellcast` (and `spellcastMode`); the card runner reads it for the roll (`card-effects/run.ts`). Every
    card or feature use that rolls (web dice box / sheet, Combat Map HUD, phone) goes through the server's card runner.
    `cardActor` takes the mode as a required argument, so every caller passes it: card uses, feature prompts,
    level-up "when you choose this card", recall riders, rest timing uses, plain-roll autos, bearer riders, after-roll
    offers, attacker benefit steps, incoming-hit and pre-roll answers (`featureActor`, `featureReplayActor`,
    `runAfterHitCard`, `runAfterHitFeature`; `spellcastModeOf` and `Rebuilt.spellcastMode` in `adversaryHits.ts`).
  - Numbers "equal to your Spellcast trait" (`combat-actions/numbers.ts` `spellcast`): from `ActorState.spellcast`.
  - Seraph Prayer Dice: `prayerDiceCount` / `rollPrayerDice` via the `onSessionStart` hook (`convex/sessions.ts`).
  - Warlock Tribute Favor: `warlockSpellcast` in the rest engine (`applyMoves`, `convex/rests.ts`).
  - Witch Hex maximum and Commune dice: `witchSpellcast` (class actions via `classFeatures.use` and the D5 delegate,
    `FeatureUseInput.spellcastMode`), `hexDropOptions` (feature drawer on the server, the web features panel).
  - Sheet: the multiclass subclass card's Spellcast line on Heritage & Subclass, e.g. "Spellcast trait: Knowledge ·
    Spellcast Rolls: Strength, halved: +1" (traits after effects, as the rolls read them).
  - Not mode-dependent: whether a character has a Spellcast trait at all (magic weapons: `equipment-rules.ts`,
    creation in `convex/characters.ts`, the phone catalog).
  - `passiveState` (`convex/lib/rolls.ts`) and `sheetState` (`convex/lib/combatActions.ts`) build an actor for
    requirement checks only (armor, domains, effects) and pass Book: they read no Spellcast value.

## Not changed

- The phone level-up has no multiclass picker (its `setMulticlass` is unused by any screen), so nothing to add there; its
  `validateLevelUp` gets no mode, which gives the same result for this rule (no pick is never a problem off Book or for
  a forced trait).

## Tests

`tests/unit/spellcast-trait.test.ts` (helper: each mode, floor rounding, negatives, own-trait characters, Book fallback,
the non-roll readers), `tests/unit/level-up.test.ts` (validation and storage per mode),
`tests/unit/rules/registry.test.ts`, `tests/unit/config/rule-switches.test.tsx` (the House rules row),
`tests/convex/level-up.test.ts` (server level-up per mode), `tests/convex/rules-multiclass-spellcast.test.ts` (Bolt
Beacon's Spellcast Roll modifier on Book / Any trait / halved).
