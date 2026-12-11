# TASK-RD1: Shadow Stepper moves the token to the picked square

Plan `.omc/plans/ready-batch-1211.yaml`, tracer RD1; bead dcm-taw5.

## Book and user answer

- CB p.42 (Nightwalker, Shadow Stepper): "When you move into an area of darkness or a shadow cast by another creature or
  object, you can mark a Stress to disappear from where you are and reappear inside another shadow within Far range.
  When you reappear, you are Cloaked."
- CB p.42 (Fleeting Shadow): "You can use your 'Shadow Stepper' feature to move within Very Far range."
- User 2026-11-02 (dcm-taw5): pick a square within Far with the HUD area picker; the server moves the token and applies
  Cloaked; check shadow / darkness only if the map knows it, else a note.

## What changed

`convex/combatFeatures.ts` (`useFeature`, plain path):

- A use whose targets are a `point` and whose steps `teleport` the actor to it (`teleportsToPoint`; today only Shadow
  Stepper) and that is sent with `point` has the square checked before anything is paid (`teleportSquare`):
  - off the map: `COMBAT_TARGET_INVALID`;
  - another token or a blocked square under the token's footprint: `MOVE_BLOCKED`;
  - farther from the token than the use's range: `COMBAT_TARGET_OUT_OF_RANGE` (Far = 12 squares; Fleeting Shadow's
    upgrade makes it Very Far, the whole map). With Defined Ranges off (rule switches ODR2) the range is not checked.
  - No path is checked: a teleport passes walls and creatures.
- The plan's move prompt is marked as the server's (`serverTeleport`), so it is not shown to the table.
- After `resolveFeatureUse` (which pays the Stress and writes Cloaked), in the same undo group (`teleportAfterUse`): the
  token is patched to the square, a `serverMove` request keeps the square it left (undoing the group puts the token back,
  `declineGroupOffers`), and a public feature row says the PC reappears on the picked square with the shadow note.
- Shadow / darkness: the map has a scene light level but no shadow squares, so nothing is checked; the note
  `SHADOW_NOTE` ("the map has no shadows: the table judges that the square is in a shadow (CB p.42)") goes on the use's
  notes and its public row. The player still confirms the situation as before.
- Without `point` the use is unchanged: the move stays a prompt for the table (today's HUD panel keeps working).
- The teleport does not end Cloaked ("When you reappear, you are Cloaked"): no `uncloakAfterMove` is run.

## Tests

- `tests/convex/shadow-stepper.test.ts` (5 tests, pass): within Far the token lands, Stress 1, Cloaked, no move prompt,
  the note; undo puts the token back, clears Cloaked and the Stress; beyond Far refused with
  `COMBAT_TARGET_OUT_OF_RANGE` and nothing written; mastery (Fleeting Shadow) reaches a far corner; an occupied square
  `MOVE_BLOCKED`, an off-map square `COMBAT_TARGET_INVALID`; without a square the move prompt stays.
- `pnpm lint`, `pnpm typecheck` pass.

## Not done here: the HUD picker (needs files outside RD1's owns)

The feature HUD routes a use by `featurePlan` in `src/components/combat-map/hud/pick-feature/model.ts` (a `reads` file
of RD1, not owned). Shadow Stepper is a point-side use without an area, so `pointSideArea` returns null and it opens the
picking panel, which sends no `point`. Sending the square needs:

1. `pick-feature/model.ts`: a point-side use with a teleport step gets an `area`-like plan (one square, `within` = the
   use's upgraded range, no radius), e.g. a `{ kind: "area" }` plan with a synthetic ask, or a new `teleport` plan kind;
   `pick-feature/index.tsx` then calls `startAreaPick` and sends `useFeature({ point })`. The upgraded range (Very Far
   with Fleeting Shadow) must come from the sheet's holdings (`applyUpgrades`) or simply let the server refuse.
2. The existing tests that pin today's panel flow: `tests/unit/hud/area-pick.test.tsx` (lines ~361, ~542: "Shadow
   Stepper ... 'On yourself' ... no target id is sent", `featurePlan(...).kind === "panel"`) and
   `tests/e2e/hud-area-pick.spec.ts` (~line 109, "Shadow Stepper through the panel").

Neither file is in RD1's `owns`; a follow-up tracer should own `src/components/combat-map/hud/pick-feature/**` and those
two tests.

## Open questions

1. Blocked squares: the book says "reappear inside another shadow"; RD1 refuses a destination whose footprint is a
   blocked map square (solid terrain, an object that blocks movement), since a token can't stand inside it. Walls and
   creatures between are not checked (teleport, no path). Narrowest reading; confirm.
2. Range is measured from the token's current footprint to the picked square (as `placeWithin` for point areas).
3. The rider path (a use with an action roll) and the GM's sanction path do not teleport; Shadow Stepper has no roll and
   no creature targets, so it never takes them.
4. Defined Ranges off: no range check (the player places by eye), as Charge and point areas do.
