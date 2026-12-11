# TASK-RD4: NB3's 'What is left' list

Status: Review. Plan: `.omc/plans/ready-batch-1211.yaml`, tracer RD4, bead dcm-xgbe. Branch `rd4-bundle-trims` from
master 3a8704c3.

## Goal

Work the 'What is left' list of `docs/performance.md` (section "NB3") in order of payoff, with no change in behaviour,
and record `bundle.mjs` numbers before and after.

## Result (`node scripts/perf/bundle.mjs`, raw / gzip KB of initial JS)

| Route | Before | After |
|---|---:|---:|
| Dashboard | 1,295 / 498 | 1,169 / 454 |
| Party | 1,102 / 431 | 1,028 / 401 |
| Character sheet | 1,999 / 699 | 1,916 / 666 |
| Combat Map | 2,778 / 963 | 2,721 / 939 |
| Adversaries | 1,411 / 497 | 1,337 / 468 |
| Other campaign routes | | −74 raw each |

Full table: `docs/performance.md`, section "RD4".

## Done

- Dice index on a leaf: `src/lib/domain/dice/index.ts` checks Purposeful Design from the ancestry data and no longer
  imports `feature-effects/owned.ts`. Test: `tests/unit/purposeful-design.test.ts` (agrees with `owned` for every
  ancestry, single, mixed and Shapeshifter, Hope & Fear on and off).
- Config panel on open: `src/components/config/shell/panel.tsx` (sections by `next/dynamic`),
  `src/components/config/shell/preferences.tsx` (preference rows by `next/dynamic`).
- Sheet pages two and three lazy: `src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sheet.tsx`. Tests
  `tests/unit/sheet-render.test.ts` and `tests/unit/domain-deck-level-up.test.ts` wait for the page after a tab click.

## Skipped (needs files outside RD4's owns)

1. **partySummary sends display names.** The query is `api.charactersReads.partySummary` in
   `convex/charactersReads.ts` (the owns list `convex/party*.ts`, which matches no file). Needs:
   `convex/charactersReads.ts` (return shape and its `returns` validator), `src/components/party/party-card.tsx` and
   `src/components/party/slots.ts` (the card's text lines; also the optimistic `store.setQuery` in party-card.tsx),
   `src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/portrait-frame.tsx` (its `setQuery` copy),
   `tests/convex/authz/characters.entries.ts` if the shape check is there.
2. **Combat Map: `derived.ts` off the `@/lib/srd` barrel.** The file is `src/lib/domain/characters/derived.ts` (the
   owns name `src/lib/srd/derived.ts`, which does not exist). Needs that file: import `getArmor` / `getWeapon` from a
   leaf (an equipment lookup over `srd/equipment.ts` + `srd/equipment-tiers.ts`) instead of `../../srd/index`.
3. **Combat Map: per-class lazy card and feature effect registries.** `cardEffect` / `featureEffect`
   (`src/lib/srd/card-effects/index.ts`, `src/lib/srd/feature-effects/index.ts`) are synchronous; loading a class's
   table on demand makes them async (or needs a preload step), so every client caller changes:
   `src/components/combat-map/hud/result/model.ts`, `drawer/prompts/model.ts`, `hud/hand/states.ts`,
   `hud/hand/body.tsx`, `actions/hand/face.tsx`, `drawer/use/model.ts`, `actions/attack/mods.ts`,
   `actions/attack/riders.tsx`, `hud/pick-feature/model.ts`, `src/components/party/dice/situations.ts`,
   `src/components/cards/used-spells.ts`, and `src/lib/domain/rest/feature-moves.ts`,
   `src/lib/domain/feature-effects/passives.ts`, `src/lib/domain/level-up/card-choices.ts` (Convex keeps the sync
   registry).
4. **A lighter adversary catalogue list.** `src/app/(gm)/campaigns/[campaignId]/adversaries/page.tsx` reads
   `ADVERSARIES` (`adversariesFor`, line 204) on first load, so changing `src/components/adversaries/catalogue/**`
   alone leaves `srd/adversaries.ts` (321 KB) on the route. Needs page.tsx and a light list module (e.g.
   `src/lib/srd/adversary-index.ts`: id, name, tier, role, source, frame), with `src/lib/domain/adversaries/index.ts`
   (`adversariesFor`) able to filter it.
5. **Load Campaign → Dashboard** re-measure (`node scripts/perf/measure.mjs --profile wan`): needs the e2e servers;
   not run in this tracer.
