# TASK-HB15: Combat Map client: hand, riders, prompts, results

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB15, bead dcm-jh6d.73. Branch `hb15-combat-map-client` from
master (HB1-HB11, HB14, HBW, HBW2, LT1 merged).

## Goal

Everything the Combat Map shows about a card or feature (hand faces, spells, targets, choices, riders, prompts, results)
comes from the campaign's version.

## Done

No direct SRD card, feature or weapon lookup is left in the owned files (`cardEffect`, `featureEffect`, `DOMAIN_CARDS`,
`DOMAIN_CARD_ART`, `WEAPONS`). Components read `useHomebrewOverlay()` (HB3's provider); pure helpers take the overlay as
an optional last argument (default `NO_HOMEBREW`), so callers outside the owns and the existing tests keep the SRD.
Features resolve through `featureEffectIn(overlay, id)` (HB4), so an equipped homebrew item's feature reads too.

- **Hand** (`actions/hand/face.tsx`, `hud/hand/{body,parts,states}.ts(x)`): `cardDisplay(card, overlay)` reads
  `resolveCard` (text, art); the face's badges, the first ready use's Hope need and limit tag (`LookContext.overlay`), the
  pick session's `effectUses`, an area's use and `formFor` of the played use all read `resolveCardEffect`. A homebrew
  card says "· Homebrew" in its meta line, `data-homebrew="true"` on the face, and a "Source: Homebrew" row in its
  CardDialog. A card without art (made from scratch) keeps the art box without a picture, as before.
- **CardDialog** (`cards/card-dialog.tsx`): `CardDialogCard.homebrew?` (a resolved card's mark fits); shown as a meta row.
  `cards/used-spells.ts`: `usedSpellLines(sheet, cardId, overlay?)`.
- **Results** (`hud/result/{model,parts,index}`): `cardDamageType` / `cardRollWord(…, overlay?)`,
  `cardResultView({ …, overlay })`, `playerResultView(row, overlay?)` (the GM's feed), `cardArt(cardId, overlay?)`.
- **Picking panel art** (`hud/pick/panel.tsx`): `resolveCard(overlay, id).art`.
- **Features** (`hud/pick-feature/model.ts`, `drawer/use/model.ts`, `drawer/prompts/model.ts`): `featurePlan(id, useId,
  range?, overlay?)`, `serverUseOf(…, overlay?)`, `riderPill(o, overlay?)`, `featureOptions(form, riders, overlay?)`,
  `allyRolledUse` / `throwFeatures(…, overlay?)`. The ring, the sheet panel's blocked reasons, the drawer's Use and the
  ally prompts pass the overlay. A use an edit removed plans as `classic` and its drawer Use panel renders nothing.
- **Attack** (`actions/attack/{index,mods,riders}`): `equippedWeapons(sheet, overlay?)` (`resolveWeapon`: a beside weapon
  `hb-<key>` is listed), `sheetMods` / `offersSpiritWeapon(…, overlay?)` (`owned(…, { overlay })`),
  `extraTakesAllies` / `extraCandidates(…, overlay?)`. `use-attack.tsx` also passes the overlay to `derivedTraits`.
- **Reactions** (`src/lib/combat-map/reactions.ts`, shared with the phone): `reactionCard(cardId, overlay?)` resolves the
  card (relative imports, framework-free) and returns `homebrew: boolean`; the hit window and the classic prompt mark it.

## Checks

- `pnpm typecheck` (web + mobile), `pnpm lint`: pass (0 errors; only existing warnings).
- vitest (`--maxWorkers=2`): `tests/unit/homebrew/hud.test.tsx` (8) plus every unit test that imports the touched modules
  (77 files, 883 tests): pass. Phone jest: `incoming.test.tsx`, `shared-imports.test.ts`: pass.
- e2e (own ports): `tests/e2e/homebrew-combat.spec.ts`.
- `scripts/perf/bundle.mjs`, `/campaigns/[campaignId]/combat-map` initial JS raw: master 2,803 KB, this branch 2,804 KB
  (+1; the resolver leaves import the SRD modules these files already imported, and `srd/art.ts` left the files).
  Before this plan it was 2,730 (TASK-HB3): master is already +73, almost all `src/lib/domain/card-effects/run.ts`
  (45 KB) now on the initial JS through `drawer/use/model.ts` (`pickUse`) since HB14's merge.

## Open questions

1. **Bundle acceptance.** "Within 10 KB raw of its number before this plan" (2,730): master stands at 2,803 when HB15
   starts, HB15 adds 1 KB. The +73 came before HB15 (`card-effects/run.ts`, 45 KB, joined the initial JS with HB14);
   `bundle.mjs --why src/lib/domain/card-effects/run.ts` shows `drawer/use/model.ts` -> `run.ts`. Moving `pickUse` (a
   few lines) out of `run.ts` into its own leaf would take it off again; `run.ts` is not in HB15's owns.
2. **An already-open picking panel** keeps the card's uses it read when it opened (`envFor` captures `effectUses`); the
   hand, its faces and badges, and the next Use follow an edit at once. The server decides the use when it is sent.
3. **Feature names and texts in prompts** (`adversaryActionsReads.pending` features, `combatHud.sheet` features) come
   from the server (HB9 / HB10); this tracer adds no Homebrew mark to them (the server sends none).
4. **Out-of-owns:** `src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/domains.tsx` calls
   `usedSpellLines(sheet, card.id)` without the overlay (HB18 / HB21: pass `overlay`, already in scope there). The phone's
   `apps/mobile/src/features/sheet/incoming/pending.tsx` calls `reactionCard(cardId)` without it (HB19).
5. **HB9's `case "item"`** in `drawer/list/model.ts` is not in HB15's owns (`drawer/list/**` is not listed); untouched.
