# TASK: A dice-box attack roll ends Cloaked and Hidden (dcm-rj8v, dcm-vx5n)

Status: Complete.

## Rules

- CB p.42 (Rogue, Cloaked): "After you make an attack ... you are no longer Cloaked."
- CB p.102 (Hidden): "... or you make an attack, you are no longer Hidden."
- User 2026-10-31 (dcm-vx5n): attacks (weapon attack, attack-marked roll, damage against an enemy) end Cloaked by
  themselves; any other action roll of a Cloaked PC that targets an enemy asks the GM.

## Before

Map attacks and card or feature attacks ended Cloaked, and other card or feature uses on an enemy asked the GM. A roll from
the dice box (rolled or typed in) marked as an attack ended nothing.

## Change

`duality` (`convex/lib/rolls.ts`): an action roll with `attack` set by a Cloaked or Hidden PC calls `uncloakAfterAttack` in
the roll's undo group. Vanishing Act's Cloaked and a card's own Hidden stay, as for every attack. With the "Hidden ends"
rule on Manual nothing ends and the GM gets a note. Reaction rolls never count.

## The optional target picker (user 2026-12-27)

A dice-box roll named no target, so the app could not know that it was made at an enemy.

- "Rolling at (optional)" under Roll options, on the website and the phone, for action rolls: the standing enemies of the
  running encounter that the character sees on the live map (`combatActionsReads.forRoll`, names only). Nothing is shown
  without any. Several may be picked; the picks clear after the roll.
- A picked target changes no die, Difficulty or range. The roll's feed line names it ("at Bear").
- `targetTokenIds` on `rolls.actionRoll` / `manualRoll`, checked against the same list (`convex/lib/rollTargets.ts`):
  COMBAT_TARGET_INVALID for anything else and for a reaction roll.
- A Cloaked PC's roll at a target that is not an attack opens the GM's "Does <name>'s Cloaked end?" (`openCloakPrompt`) in
  the roll's undo group. Undoing the roll closes it. With the rule on Manual the GM gets a note. Vanishing Act's Cloaked
  asks nothing.

## Tests

`tests/convex/rules-hidden-vulnerable.test.ts`, `tests/unit/dice-ui.test.tsx`, `tests/e2e/dice-target-cloak.spec.ts`,
`apps/mobile/test/features/sheet-dice/dice.test.tsx`.
