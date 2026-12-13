# TASK-HB3: Slice: one domain card copied, one number edited, replacing the original, used

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB3, bead dcm-jh6d.73. Branch `hb3-card-slice` from master
(HB1, HB2, LT1 merged).

## Goal

The GM opens Homebrew, copies a domain card, changes one number of its effect and its text and saves; a player who
already has that card sees the new text on their sheet at once, and using it from the hand rolls and pays the new
number.

## Done

- **`convex/homebrew.ts`** `content` (`campaignQuery`, need view): the campaign's homebrew cards, features and items
  for every member, never an adversary (the returns validator has no `adversaries` field); rows without id, campaign
  and times. Empty while the counts are 0 or the switch is off for the GM (`homebrewRowsOf`).
- **`convex/homebrewCards.ts`** (GM and co-GM wrappers; FEATURE_OFF while the `homebrew` switch is off for the
  campaign's GM, read as `contentOf` reads it):
  - `list` (gmQuery): `{ enabled, cards }`, every card row of the campaign (archived included) with `_id` and
    `version`, for the Homebrew page.
  - `create` (keyed): `{ basedOn, mode }` copies an SRD card (printed fields + its SRD effect as JSON text, checked
    with `validateEffect`) through `insertHomebrew`; key from `homebrewKeyFor(name)`. HOMEBREW_UNKNOWN,
    HOMEBREW_REPLACED, HOMEBREW_LIMIT.
  - `update` `{ entryId, version, change: { field: "text" | "effects", value } }` (rule 12: one field). Effects text
    runs `validateEffect("card", text, row.schemaVersion)` and `dryRun` (a use that throws in the runner refuses),
    then `assertEffectsRoom`; INVALID names the path (`uses[0].steps[1].kind: …`). Text: 1 to 4,000 characters.
  - `setMode` `{ entryId, version, mode }`, `archive` / `restore` `{ entryId, version }` (restore = back from the
    archive; a replacing copy refuses HOMEBREW_REPLACED while another live copy replaces its original).
  - Every write: `assertVersion` (HOMEBREW_CHANGED), `saveRevision` of the previous version, `version + 1`.
- **Engine, the four card files** (every card and feature lookup goes through the resolver leaves):
  - `convex/lib/cardRunner.ts`: `pickCard(sheet, cardId, spell, overlay?)`, `cardActor(…, spellcastMode, overlay?)`
    (loadout / vault domains), `pcCombatant(id, sheet, overlay?)` (taken for wave 4, unused yet),
    `sheetModsOn(sheet, overlay?)`, `instanceModsOn(instance, overlay?)`, `entryStepsOf` (private). `buildRun` reads
    `contentOf(ctx, req.campaign)` once and returns it as `BuiltRun.overlay`.
  - `convex/lib/cardHandView.ts`: `usageOf(overlay, cardId)` (a copy keeps its original's CA0 usage; a card from
    scratch is out of combat), `handCard(…, overlay?)`, `handOf(sheet, overlay?)`, `recallRiderOptions(…, overlay?)`.
  - `convex/lib/cardHand.ts`: `moveCardFor` reads the overlay (level, Recall Cost, name, riders);
    `recallReductions(…, overlay?)`, `runRestTiming(…, overlay?)`.
  - `convex/lib/cardRows.ts`: `usesLookup(overlay?)` (= `srdUses` for an empty overlay, so the SRD step cache keeps
    working; a campaign lookup is never cached), `isSpell(cardId, overlay?)`. `srdUses` itself stays SRD only.
  - `convex/combatCards.ts`: `useCard` / `sanction` read the overlay into the request (`UseRequest.overlay`); the
    pick, the rider host's domain, `swapWithVault`'s level check, the instance writes (`usesLookup(built.overlay)`) and
    `isSpell` use it. `convex/combatCardsReads.ts`: `hand` and `pending` names resolve through it.
- **Client**: `src/components/homebrew/provider.tsx` (`HomebrewProvider`, `useHomebrewOverlay`): subscribes to
  `homebrew.content` only while `campaigns.get` says `hasHomebrew`, through `useQueries` (a failed read is no homebrew,
  never an error screen); imports no SRD list. Mounted in `campaign-shell.tsx` around every campaign page.
  `party/[characterId]/sections/domains.tsx` resolves the loadout and vault through it and marks a homebrew card
  ("· Homebrew" in the meta line, `data-homebrew`).
- **Homebrew page** `src/app/(gm)/campaigns/[campaignId]/homebrew/` (`page.tsx`, `error.tsx`) with
  `src/components/homebrew/cards/index.tsx`: find a card, copy it (Replaces the original / Sits beside it), the list,
  and an editor (Card text, Effects (JSON) as indented JSON, mode, Archive / Restore, version shown, errors in an
  alert). Players see a line saying the page is the GM's.

## API for later tracers

```ts
// server
const overlay = await contentOf(ctx, campaign);            // HB1
pickCard(sheet, cardId, spell, overlay); cardActor(id, sheet, cardId, trait, spellcastMode, overlay);
pcCombatant(id, sheet, overlay); sheetModsOn(sheet, overlay); instanceModsOn(instance, overlay);
handOf(sheet, overlay); handCard(sheet, id, place, overlay); recallRiderOptions(sheet, campaign, overlay); usageOf(overlay, id);
recallReductions(sheet, campaign, cost, riders, overlay); runRestTiming(sheet, actorId, at, rng, mode, overlay);
usesLookup(overlay) /* SourceLookup */; isSpell(cardId, overlay); built.overlay /* BuiltRun */
// client
<HomebrewProvider campaignId hasHomebrew>; const overlay = useHomebrewOverlay();
// public functions
api.homebrew.content; api.homebrewCards.{list, create, update, setMode, archive, restore}
```

## Checks

- `pnpm typecheck`, `pnpm lint`: pass.
- vitest (`--maxWorkers=2`): `tests/convex/homebrew-cards.test.ts`, `tests/convex/authz/homebrew-cards.test.ts`,
  `tests/unit/homebrew/provider.test.tsx`, plus authz-matrix, unauthenticated-sweep, schema-guard, combat-cards,
  combat-cards-authz, homebrew-foundation, combat-riders, lane3-e1a-use-paths, lane-e2-ends.
- e2e (own ports, servers started by hand, `E2E_REUSE_SERVERS=1`): `tests/e2e/homebrew-card.spec.ts`,
  `tests/e2e/unauthenticated.spec.ts` (adds `/homebrew`): pass.
- `scripts/perf/bundle.mjs` (initial JS, raw KB, before -> after): every campaign route grows by 1-2 KB (the provider,
  overlay and ids in the shell): `/campaigns/[campaignId]` 1,170 -> 1,171, `party/[characterId]` 1,920 -> 1,921,
  `combat-map` 2,730 -> 2,732, `adversaries` 1,053 -> 1,055; the new `/homebrew` is 1,029 (its card list imports
  `domain-cards.ts`; no zod, no descriptor).

## Open questions

1. **Opener.** Q2 a opens Homebrew from Campaign settings and the Adversaries tab; neither file is HB3's
   (`src/components/config/shell/panel.tsx` is HB6's, `adversaries/page.tsx` HB16's). In HB3 the page is reached by
   its URL (`/campaigns/<id>/homebrew`).
2. **Effect editing is raw JSON** (the full effect editor is HB11). The server is the check: `validateEffect` and the
   dry run; the page does not import the descriptor or zod (bundle).
3. **`restore`** is read as "back from the archive" (it pairs with `archive`); bringing back an older version
   (`homebrewRevisions`) is HB6's acceptance and can be its own function there.
4. **`update` covers `text` and `effects` only** (the slice's goal); HB6 adds the other printed fields to the same
   `change` union.
5. **Usage of a homebrew card** (`usageOf`): a copy keeps its original's CA0 classification (combat / passive /
   out of combat); a card made from scratch is out of combat until HB6 decides otherwise (its acceptance says so).
6. **Out-of-owns callers keep the SRD** until wave 4 (default `NO_HOMEBREW`): `convex/lib/adversaryFeatures.ts`
   `entrySteps` (named in the acceptance, but not in HB3's owns: it still calls `srdUses`), `combatActions.ts`,
   `allyPicks.ts`, `incomingHits.ts`, `adversaryHits.ts`, `adversaryActions.ts`, `rolls.ts`, `levelUp.ts`,
   `featurePrompts.ts`, `combatAreas.ts` (`sheetModsOn` / `instanceModsOn`), `rests.ts` (`runRestTiming`). A homebrew
   card used through those paths (a rider on an attack, a reaction, a rest timing) still runs the book's entry.
7. **The Combat Map Hand's faces** read the card text on the client (HB15); the server's `hand` already returns the
   campaign's name, Recall Cost and uses.
8. **No rate limit** on the homebrew writes: `RATE_LIMITS` lives in `convex/lib/functions.ts` (not owned) and has no
   general "edit" bucket; the writes are GM-only and version-checked.
