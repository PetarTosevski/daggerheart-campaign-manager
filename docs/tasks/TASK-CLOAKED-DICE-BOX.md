# TASK: A dice-box attack roll ends Cloaked and Hidden (dcm-rj8v, dcm-vx5n)

Status: Complete for attack rolls. The GM prompt for other dice-box rolls needs a target, see "Not covered".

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

## Not covered

A dice-box roll without the attack mark names no target, so the app cannot know that it targets an enemy and the GM is not
asked. That needs a target choice in the dice box (user decision).

## Tests

`tests/convex/rules-hidden-vulnerable.test.ts`.
