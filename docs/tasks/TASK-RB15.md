# TASK-RB15: Phone level-up untick

Status: Review. Plan: `.omc/plans/ready-batch-1126.yaml`, tracer RB15. Bead: dcm-ku7m.

## Problem

The phone level-up's advancement tick (`DraftOption` in `apps/mobile/src/features/sheet/level-up/history.tsx`) always
called `togglePick(option, tier, true)`, so tapping a ticked advancement (Multiclass included) did nothing; only
Cancel cleared it. The website unticks.

## What changed

`DraftOption` now draws one box per slot, a port of the website's (`src/components/party/level-up/history.tsx`); no
new mechanics, and the draft (`draft.tsx`) is unchanged, since its `togglePick` already matches the web's:

- a slot marked at an earlier level: a read-only checked box, "Tier 3: +1 Hit Point slot (1), taken at level 2"
  ("(uses both picks for a level)" for Proficiency and Multiclass);
- a box ticked for this level: tapping it calls `togglePick(option, tier, false, j)`, which removes that box's pick
  (with its chosen targets), not just the latest one;
- the next free box: tapping it ticks (`togglePick(option, tier, true)`); disabled with the reason when it can't be
  ticked;
- the boxes after it: disabled, "Tier 3: +1 Hit Point slot (2)".

Box labels follow the web: "Tier 3: +1 Hit Point slot for level 5", then "… for level 5 (second pick)" / "(third
pick)". Each box has `accessibilityRole="checkbox"` and `accessibilityState` `{ checked, disabled }`.

Unticking Multiclass removes the pick only, as on the web: its picker disappears and the finish sends no
`multiclass` (the draft builds `choice.multiclass` only while the pick is ticked); the chosen class, domain and
foundation card stay in the draft, so ticking Multiclass again shows them.

"+1 to two unmarked traits" taken twice in one level now gets one trait picker per pick (it had one, for the first
pick only), as the web's `TierPicker` per drafted index.

## Tests

- `apps/mobile/test/features/sheet-levelup/level-up-untick.test.tsx` (a level 4 Warrior leveling to 5): tick then tap
  again unticks (checked state and pick count); unticking Multiclass drops its picker and the finish sends Evasion
  and HP with no `multiclass`, while re-ticking shows the kept class; traits ticked twice with different traits, then
  the first box unticked, leaves the second pick's traits.
- `level-up.roles.test.tsx`: the second HP tick now presses the "(second pick)" box.

## Notes

- On-device check outstanding: the row of up to three 44 px boxes beside the option name on a narrow phone.
