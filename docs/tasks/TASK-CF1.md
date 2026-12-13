# TASK-CF1: rule-switch follow-ups

Status: Review. Plan `.omc/plans/config-close.yaml`, tracer CF1, bead dcm-jh6d.69. Branch `cf1-rule-followups`. Follows
`TASK-RULES-DEF.md` ("Not done" 3-5) and `TASK-RULES-RFC.md` ("Not done" 2).

## Found done already

- The sheet edits' X1 note (`characters.adjustResource`, `applyDamage`, `updateSheet`), undo clearing `deathMoveSpent`,
  and the GM's death record (DEF).
- Every `instanceWrites` call of a rider passes the campaign's modes; `allyPicks.completeRider` posts its RFC notes;
  `featurePrompts` posts them through `featureRunner.resolveFeatureUse`. No change in `convex/allyPicks.ts`,
  `convex/featurePrompts.ts` or `convex/combatActions.ts`.
- The "R3 stays Book here" comment is gone from `convex/combatCards.ts`.

## Done

| Item | Behaviour | Code |
|---|---|---|
| X1 Manual (CB p.106) | Every save that makes the death move due leaves the note "<name> marked their last HP: their death move is made at the table."; the character's next logged row posts it in its group (undone with it), as the C4 wake note does. Covers card and feature costs and marks, Stress overflow, an adversary's direct marks, the breath countdown. A hit keeps its own note (one note). It names no character: that would be their "latest row" for the Slayer choice and Tag Team | `noteLastHp` (`convex/lib/characterSheet.ts`), `postLastHpNote` (`convex/lib/actionLog.ts`) |
| Follow-up rolls (CB p.90, p.100) | A PC's follow-up with a roll of its own (Telekinesis' throw, CB p.329) posts the R3 and R2 Manual notes and moves the spotlight (S1 Manual asks once per use) | `afterPcUseRolls` (`convex/lib/rollAftermath.ts`), used by cards and features |
| Rider notes | D2, M1, C1 and D4 Manual notes of the riders on a weapon attack, a card or feature use, and a `riderPick`; a line the attack or use already posted is not repeated | `riderRuleNotes` (`convex/lib/cardRows.ts`) |
| Optimistic HP / Stress on tokens | `applyMark` gets the campaign's modes: D8 Manual greys no token, D4 Manual marks no HP; Book until `ruleSettings.get` is loaded | `src/components/combat-map/tokens/use-tokens.ts` |

Double Swipe (Mountain Troll) is an adversary's feature: its rolls are the GM's d20, so R3 and S1 never apply to it. The
item is the PC follow-ups.

## Open questions

1. A follow-up roll takes no second Spotlight Tracker token (CB p.89), ticks no armed countdown (K1, CB p.162) and no
   breath countdown (CB p.168): the use's main roll does, once. Should the follow-up's roll count for them too?
2. A Minion group's token under D8 Manual: the token view does not say it is a group, so its last Minion greys only when
   the server answers (a group always falls with its last Minion, D6). It needs a field on the token view.

## Tests

`tests/convex/rule-followups.test.ts`, `tests/unit/defeated-button.test.tsx`, `tests/unit/defeated-button-hud.test.tsx`,
`tests/unit/death-record.test.tsx`.
