# TASK-RB4: GM-owned combat areas (dcm-r5g7)

Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB4. Branch `ready-batch/RB4`. User answers M1-M3 of 2026-11-14
(`.omc/plans/overnight-questions.md`, "Answers 2026-11-14 (Afk 2026-11-13 list)"): new area owner defaults to the GM;
the GM and co-GMs remove GM areas; GM-owned area steps run with the GM as source.

## What changed

- **M1, the draw form's owner** (`src/components/combat-map/hud/areas/index.tsx`): "Belongs to" starts on "GM"
  (`GM_OWNER`) even with PC tokens on the map; picking a PC still sends its `characterId`. The classic `AreaTools` in
  `map-view/area-overlay.tsx` (not in this tracer's owns) still starts on the first PC; `drawOwner` there is unchanged.
- **M2, who removes a GM-owned area**: no code change was needed. `combatAreas.remove` (`convex/combatAreas.ts`) takes
  `ctx.permission` from `permissionFor` (`enough: "owner"`); campaign `owner` is the GM and every co-GM (config G1), so
  both remove any area. A player falls through to the caster check: a GM-owned area has no caster, so FORBIDDEN.
  `need: "edit"` would not be the right gate: on a campaign, `edit` is a grant a player can hold, and a co-GM is
  `owner`, not `edit`. No public function's auth changed, so the authz entries are unchanged.
- **M3, enter / cross steps** (`convex/lib/combatAreas.ts`, `areasAfterMove`): a GM-owned area is no longer skipped.
  A token entering, passing through or crossing one whose spec has `onEnter` / `onCross` steps gets the area's public
  feed row ("Bryn enters Rune Circle", no `characterId`) and the move returns the area's note. The owner-leaves end
  still applies only to an area with a caster.

## Open: running the steps with the GM as source

The steps themselves are not run for a GM-owned area. `runTriggeredUse` runs them through the card runner
(`buildRun` / `runCard` in `convex/lib/cardRunner.ts`), which needs a PC actor: its sheet (costs, limits, Spellcast),
its view of the map (`viewOf`, sight to the subject) and a sheet to save afterwards. There is no GM actor in the
runner, so "the GM as source" needs decisions this tracer may not make (which sight rules apply, whether a GM area's
damage on a PC goes through incoming hits, what a cost or a `self` step means for the GM) and code outside its owns
(`cardRunner.ts`). Until then the feed row is the table's, as it is for a PC area whose steps the server can't write.

In practice no live row reaches this today: a GM-owned area comes only from `combatAreaEdits.draw`, whose `featureId`
is `gm:hand` (no spec, so no steps); adversary features' area steps are not placed as rows.

## Tests

- `tests/convex/gm-owned-areas.test.ts`: GM removes, co-GM removes, player and other player FORBIDDEN
  (`ConvexError.data.code`); entering an `onEnter` GM area, crossing an `onCross` GM wall and passing through a GM
  circle each log the row with no caster and return the note; a hand-drawn GM area gets no row and leaving it ends
  nothing.
- `tests/unit/hud/areas-owner.test.tsx`: the form starts on "GM" with two PC tokens on the map and the draw sends no
  `characterId`; a picked PC is sent.
