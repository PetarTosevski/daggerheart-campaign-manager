# TASK-RB4-HEX-CRAWL: the Horizon hex crawl answers of 2026-10-30

Plan `.omc/plans/ready-batch-1228.yaml`, tracer RB4. Bead dcm-bxp.17. Follows `TASK-LN-N1.md` (its questions 1 to 8).
Status: Review. Frame: Journey to Horizon only (frame-exclusive; the server refuses other frames).

## Rules and the user's answers

| # | Rule (Hope & Fear) | User answer 2026-10-30 | State |
|---|---|---|---|
| 1 | p.170: a region rolled twice as Shadowblighted "has been completely overtaken and is nigh impossible to traverse" | Moving the party in is refused unless the GM confirms an override | Built here |
| 2 | p.171, Encounter table 2: "Roll on this table twice and combine the resulting entries" | Rolled twice automatically; a further 2 is rerolled (no chains) | Built here |
| 3 | p.171, entries 4 and 12 "(optional)" bonuses | A campaign switch | Built before (`horizonEncounterBonuses`) |
| 4 | p.176, Locate Soul Echoes | A downtime move and the GM button | Built before (lanes-2 E8.3) |
| 5 | p.176: "the nearest sanctuary with a Soul Echo" | On a tie the GM picks which bearing the players get | Built here |
| 6 | p.177: collecting a Soul Echo | Allowed anywhere, with a warning when the party is not in the sanctuary's hex | Built here |
| 7 | p.170: "The shape of the region can be whatever you want, as long as you don't encircle empty hexes." | Painting that leaves a region in more than one piece or encircles empty hexes is refused | Built here |
| 8 | pp.174-175: sanctuary and settlement-name generators | Add both | NOT built: the tables' text is not in the repository |

## What changed

- `src/lib/world/hex-regions.ts` (new, pure): `pieces`, `enclosedHexes`, `paintProblem`, `unpaintProblem`.
- `src/lib/world/hex-crawl.ts`: `rollEncounterEntries` (a 2 becomes two entries marked `combine`; a 2 is never
  stored); `generateRegion` and `addRegionEncounter` use it; `nearestEchoes` returns every sanctuary at the nearest
  distance (replaces `nearestEcho`, which broke ties by marker id). `regionSchema` encounters take the optional
  `combine` (widening only; stored rows need no migration).
- `convex/maps.ts`:
  - `moveToHex` takes `override`. A hex painted with an overtaken region is refused with `TRACKER_RULE` without it.
  - `updateHex`, on a region change, refuses with `INVALID`: a hex that is not next to its region (a region's first
    hex goes anywhere); a paint that closes a ring around an empty hex; taking out a hex that splits its region;
    clearing a hex that a region encircles. Other fields of a hex are not checked.
- `convex/trackers/horizon.ts`:
  - `locateEchoes` answers `{ ties }` (each with its bearing) and stores nothing when sanctuaries tie; called again
    with `tokenId` (one of the ties) it stores that bearing. One nearest sanctuary: as before.
  - `collectEcho` answers `{ outside: true, sanctuary }` and changes nothing when the party is on the crawl in
    another hex; `confirmOutside` collects. No party on the crawl: no warning.
- World page (`src/app/(gm)/campaigns/[campaignId]/world/`): the travel box shows a checkbox "... is completely
  overtaken ... Move the party in anyway" and keeps "Move the party here" disabled until it is ticked; Collect shows
  "The party is not in X's hex. Collect anyway / Cancel"; Locate shows one button per tied sanctuary; an entry rolled
  from a 2 says to combine it with the other.

## Limits

- Regions are matched to hexes by name, as before (`hex.region` is the region's name). Renaming is not offered.
- "Place the party here (no travel)" is not refused for an overtaken region: it is the GM's correction tool.
- The shape checks read the crawl's hexes once per region change (at most 4000 rows) and count at most 400 hexes of
  one region. Hexes painted before this change are not rechecked; a region already in pieces may still shrink.
- An older client that calls `collectEcho` without `confirmOutside` gets the warning answer; the page is deployed
  together with the server.

## Tests

- `tests/unit/world/hex-regions.test.ts` (8): pieces, encircled hexes, paint and unpaint refusals, the 2 with fixed
  dice, ties.
- `tests/convex/horizon-crawl-answers.test.ts` (4): the override, the GM's pick, the collect warning, region shapes
  through `maps.updateHex`. Codes asserted: `TRACKER_RULE`, `INVALID`.
- `tests/e2e/horizon.spec.ts`: Collect now goes through "Collect anyway" (the party stands in another hex).
