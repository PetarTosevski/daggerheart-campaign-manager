# TASK-RB1-BEGUILE: Beguiled asks on any PC's roll with Fear

Plan `.omc/plans/ready-batch-1228.yaml`, tracer RB1. Bead dcm-a2he (vocabulary gap dcm-zi3k).
Status: Review (Convex and unit tests; no browser run).

## Rule

Gobstalker, Tentacle Rays, beam 1 (HF p.75): "While Beguiled, the target sees the Gobstalker as a friend and can't
attack it. Additionally, when a PC rolls with Fear, a Beguiled PC must mark a Stress or attack a target chosen by the
Gobstalker."

User answers:

- 2026-11-01: the player picks; picking the attack opens a forced-attack request at the GM-chosen target.
- 2026-12-28: ANY PC's roll with Fear asks every Beguiled PC's player, not only the Beguiled PC's own roll.

## What happens

- After a PC's **action** roll with Fear, while an encounter is running, each party PC that carries Beguiled gets one
  pick on their own screen: **Mark a Stress** or **Attack**. The roller gets one too when Beguiled. A reaction roll, a
  roll with Hope and a roll outside a running encounter open nothing.
- The pick is an `allyPick` request with one chooser and the new source `bearer` (validator widened, rule 7). It shows
  in the existing pick card of the combat HUD; the Beguiled PC's player or the GM answers (`allyPicks.answer`).
- **Mark a Stress**: 1 Stress on the Beguiled PC, in a public row of the roll's undo group.
- **Attack**: a `forcedAttack` request from the Gobstalker for that PC with no locked target (the GM chooses it with
  the player). With no living Gobstalker in the encounter, no request opens and the GM gets a line instead.
- Undoing the roll declines an unanswered pick and takes back an answered one's Stress and forced attack. A pick
  answered after the condition ended applies nothing.
- A plain dice-box roll gets an undo group when it opens a pick.

## Code

- `convex/lib/fearRollRiders.ts` (new): plan, open and complete the picks. It reads the condition's `bearerRider` on
  `pcRollsWithFear` whose first step is a `choose`, so any later condition written that way works the same.
- `convex/lib/rollAftermath.ts`: the plan lists the picks (`fearRollPicks`), the apply step opens them. Every PC
  action-roll path already goes through it.
- `convex/lib/allyPicks.ts`: the last answer of a `bearer` row runs `completeBearerPick`.
- `convex/lib/validators/combatRequests.ts`: `allyPickBearerSourceValidator`.
- `src/lib/srd/adversary-effects/t2-hf.ts`: Beguiled carries `cannotAttackTarget` and the rider (`BEGUILED_PICK`).

## Not done

- "Can't attack the Gobstalker" is still a reminder: no server check reads `cannotAttackTarget` (dcm-zi3k).
- The pick uses the existing pick card (two option chips and Choose), not a new two-half popup.
- Covered in Spiders (HF p.63) still does not ask the player; its `choose` sits in an `actionRoll` rider, which runs
  with the roll and cannot wait for a pick.
- The Tag Team's two rolls: only the applied roll goes through the aftermath, so only it asks.

## Tests

`tests/convex/beguile.test.ts`, `tests/unit/adversary-effects/t2-hf.test.ts`.
