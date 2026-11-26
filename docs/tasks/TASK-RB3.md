# TASK-RB3: Phone level-up multiclass picker

Status: Review. Plan: `.omc/plans/ready-batch-1126.yaml`, tracer RB3. Bead: dcm-p0vw (found by dcm-jh6d.72,
`docs/tasks/TASK-RULES-MCS.md`).

## Problem

The phone level-up let a player tick "Multiclass (both picks)" in tier 3+ but offered no way to choose the class,
domain, foundation card or Spellcast trait: the draft's `setMulticlass` was never called, so `validateLevelUp`
blocked the finish and a phone player could not multiclass.

## What changed

A port of the website's picker (`src/components/party/level-up/tier-pickers.tsx`, `MulticlassPicker` and
`SpellcastChoice`); no new mechanics.

- `apps/mobile/src/features/sheet/level-up/multiclass.tsx` (new): under a ticked Multiclass advancement, "Multiclass for
  level N" with chip buttons (44 px tall, the phone `Button`) for
  - **Class**: every class but the character's own, from the campaign's sources (core, plus Hope & Fear when on);
    picking one resets domain and foundation card, as on the web;
  - **Domain**: the chosen class's domains the character's class lacks;
  - **Foundation card**: the chosen class's subclasses from the campaign's sources;
  - **Spellcast trait**, from `multiclassSpellcastOption` with the campaign's `multiclassSpellcast` mode:
    - nothing new: nothing shows;
    - both foundations have one (CB 111): "Trait (Subclass)" for each, the player picks;
    - none before, Book: the note "You had no Spellcast trait, so your Spellcast Rolls use X's: Trait." (no pick);
    - none before, Any trait / Any trait, halved (house rule): the six traits, the new subclass's marked "(Subclass)"
      and preselected (no pick = that trait), the others "(halved)" under the halved mode, with the web's house-rule
      note.
  Each chip's accessibility label reads "Class: Wizard", "Spellcast trait: Strength (halved), chosen", and so on.
- `apps/mobile/src/features/sheet/level-up/draft.tsx`: reads `ruleSettings.get` only while a level-up is open
  (skipped otherwise, so the sheet mounts with no new subscription; unset or loading = Book) and passes
  `multiclassSpellcast` to `validateLevelUp`, as the web draft does; the value is on the draft context for the picker.
  `levelUp.apply` already carries `choice.multiclass` when the Multiclass pick is ticked.
- `apps/mobile/src/features/sheet/level-up/history.tsx`: the ticked Multiclass option renders the picker.

## Tests

`apps/mobile/test/features/sheet-levelup/level-up-multiclass.test.tsx` (a level 4 Warrior leveling to 5, into Wizard /
Codex / School of Knowledge): the picker appears only once Multiclass is ticked; Book shows the fixed trait and sends
no `spellcastTrait`; Any trait offers six traits with Knowledge preselected and sends the picked `strength`; Any trait,
halved marks the other traits halved.

## Notes

- The test file sits in `apps/mobile/test/features/sheet-levelup/` because jest's `testMatch` only collects
  `apps/mobile/test/**`; the plan's `owns` globs (`apps/mobile/__tests__/level-up*`,
  `apps/mobile/src/**/__tests__/level-up*`) would not be run.
- `docs/tasks/TASK-RULES-MCS.md` "Not changed" still says the phone level-up has no multiclass picker; it is outside
  this tracer's `owns`.
- On-device check outstanding: the chip rows' wrapping on a narrow phone and the flow end to end against a backend.
