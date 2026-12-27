# TASK: Bearer riders run when their wording says (dcm-l715)

Status: Complete.

## Problem

What a PC carries can act on their own action rolls (a `bearerRider`). Every one ran before the roll. User 2026-11-01:
honour each rider's own timing.

## Change

`BearerRider.timing` already existed (default after) and the data already sets it. The roll engine now reads it.

| Rider | Printed | Runs |
| --- | --- | --- |
| Poisoned | "must roll a d6 before they make an action roll" | before |
| Sleepy | "before they make an action roll" | before |
| Shadow Shackles | "must spend a Hope to make an action roll" | before (a cost always is) |
| Envelop | "an additional Stress when they make an action roll" | after |
| Ignite | "takes 1d4 magic damage when they make an action roll" | after |
| Covered in Spiders | "must roll a d6 when they make an action roll" | after; its pick stays a reminder |

"After" is once nothing changes the roll any more, on the sheet the roll's Hope and Stress left. So a critical's cleared
Stress takes back Poisoned's Stress but not Envelop's. An attack held for an after-roll feature runs them once, when it
resolves. `resolveDuality` returns `afterRiders`; its callers run it: `duality` (dice box), the map attack and the Finesse
roll of a Cloaked or Hidden PC, whose public row now names what the riders did.

Adversaries that carry a rider are unchanged (`convex/lib/adversaryActions.ts`).

## Tests

`tests/convex/lane4-e1b-attack.test.ts`, `lane4-e1b-pure.test.ts`, `rules-hidden-vulnerable.test.ts`.
