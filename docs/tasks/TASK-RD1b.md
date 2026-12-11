# TASK-RD1b: the HUD runs Shadow Stepper with the square picker

Plan `.omc/plans/ready-batch-1211.yaml`, tracer RD1b; bead dcm-taw5. Follows RD1 (`docs/tasks/TASK-RD1.md`), which made
`useFeature` move the token when a point-target teleport use is sent with `point`.

## Book and user answer

- CB p.42 (Nightwalker, Shadow Stepper): "... reappear inside another shadow within Far range. When you reappear, you are
  Cloaked." Fleeting Shadow (CB p.42): "You can use your 'Shadow Stepper' feature to move within Very Far range."
- User 2026-11-02 (dcm-taw5): pick a square within Far with the HUD area picker; the server moves the token.

## What changed

`src/components/combat-map/hud/pick-feature/model.ts`:

- New plan kind `point` (`{ use, name, within, form }`) for a use whose targets are a `point` and whose steps teleport
  the actor to it (`teleportsToPoint`, the same test as the server's; today only Shadow Stepper).
- `featurePlan(featureId, useId, range?)`: `range` is the use's range with the sheet's upgrades applied; `within` is that
  range, else the entry's own (Far). `weapon` / `unlimited` give `within: null` (no limit).

`src/components/combat-map/hud/pick-feature/index.tsx`:

- `open` reads the upgraded range from the drawer it already holds (`drawer.features[].uses[].targets.range`, built with
  `applyUpgrades` in convex/lib/featureDrawer.ts), so Fleeting Shadow gives Very Far.
- A `point` plan runs like an area plan: the panel first when the use asks something (Shadow Stepper's situation switch;
  rule line "Then pick a square on the map", primary "Pick the square"), then `startAreaPick` with one square, no radius,
  `within` the range from the token, confirm "Teleport here", the cost line. Confirm sends
  `useFeature({ targetTokenIds: [], point, choices })` through the panel's `run`, so the result shows in the result panel
  and a `needsChoice` / `pending` is handled as for other feature uses. `open` answers "area".
- Defined Ranges off: the area picker already drops the `within` check (`useDefinedRanges` in pick-area's bar and layer);
  the server checks no range either.
- A refused square (`MOVE_BLOCKED`, `COMBAT_TARGET_OUT_OF_RANGE`, `COMBAT_TARGET_INVALID`) throws from the send: the
  picker keeps the mode and shows the error under the confirm (pick-area's usual refusal); the player can pick again.

## Tests

- `tests/unit/hud/area-pick.test.tsx`: Shadow Stepper's plan is `point` (Far; drawer `veryFar` gives Very Far;
  `unlimited` no limit; Dark Cloud untouched); the HUD flow: panel situation, "Pick the square", a square past Far keeps
  the confirm disabled, a square within Far sends `point` with the situation choice and shows the result panel; with the
  drawer's Very Far a far square is allowed, a `MOVE_BLOCKED` refusal shows and keeps the pick, a second square goes out.
  The mutation mock now throws an `Error` placed in `results`.
- `tests/e2e/hud-area-pick.spec.ts`: Shadow Stepper through the panel, then a square 3 right / 2 up of Vex picked by
  pointer, "Teleport here": the token is on that square and the Stress is marked.

## Open questions

1. Wording: the banner comes from pick-area's model (not owned): "Pick the centre of **Shadow Stepper** within Far". The
   confirm says "Teleport here". A teleport-specific banner ("Pick the shadow to reappear in") would need pick-area's
   `bannerParts`; left as is.
2. The square pick checks only the range on the client; occupied and blocked squares are left to the server's refusal
   (no amber for them).
3. The range comes from the drawer read; while the drawer has not loaded, the entry's own Far is used (the server refuses
   with its own, upgraded range).
