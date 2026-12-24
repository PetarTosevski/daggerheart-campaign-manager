# TASK-LT2: Inventory picks loot and consumables from the list

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer LT2, bead dcm-jh6d.73 (user 2026-12-13: "Can we add a loot
list from all default items that currently exist?"). Branch `lt2-inventory-loot` from master.

## Goal

On the website sheet the inventory adds loot items and consumables from the campaign's list (LT1's book entries with the
campaign's copies in their place, plus its homebrew ones), shows their text, counts and uses up consumables, and the
GM can give one to a character.

## Done

- **List** `src/components/party/inventory/catalog.ts` (pure, shared by server and sheet): `lootOf(overlay, ref)` (the
  campaign's row first, then `LOOT`), `lootList(overlay)` (240 book entries, a live replacing copy in the book's place
  under the book id, then live beside / new entries as `hb-<key>`; archived ones are left out), `filterLoot(list,
  { query, kind, rarity })`, `MAX_CONSUMABLES` = 5, `maxCountOf(kind)`.
- **Server** `convex/inventory.ts`:
  - `add` (keyedUserMutation; owner or GM): `{ characterId, ref, count }` -> `{ itemId }`. One intent; a second add of
    the same entry raises its line's count. INVALID for an unknown or archived entry, a count outside 1..max, a sixth
    consumable, or a 61st line.
  - `use` (keyedUserMutation; owner or GM): `{ characterId, itemId }`. A consumable's line loses one (the last one
    removes the line); a public, undoable `feature` row "<name> used <item>: <text>" carries the sheet before, so the
    feed's undo gives it back. NOT_FOUND for a line already gone, INVALID for a plain line or an item.
  - `give` (keyedGmMutation; GM and co-GMs): `{ campaignId, characterId, ref, count }`, as `add` for any character of
    the campaign (NOT_FOUND for another campaign's), posted "<name> received <n> × <item>" and undoable.
- **Sheet** (`sections/story.tsx`): a line with `ref` shows the campaign's name (overlay), the count (x2) and, from the
  lazily loaded `LootDetail`, its text, source page, a Homebrew mark and Use for a consumable (optimistic: one fewer at
  once). "Add from the loot list" (owner) / "Give from the loot list" (GM) opens `LootPicker` (next/dynamic): search by
  name, kind, rarity, how many (1-5); each entry's button sends one intent. Plain-text lines and the "Add an item" form
  are unchanged.
- **Tests**: `tests/convex/inventory-loot.test.ts` (4), `tests/convex/authz/inventory-loot.*` (3 functions),
  `tests/unit/inventory-loot.test.tsx` (5: list, filters, picker Add / Give, lazy boundary), e2e
  `tests/e2e/inventory-loot.spec.ts` (add 2, Use, GM Give live, axe on the picker).

## API for later tracers (PH1)

```ts
api.inventory.add({ characterId, ref, count, idempotencyKey })            // -> { itemId }
api.inventory.use({ characterId, itemId, idempotencyKey })                // -> null
api.inventory.give({ campaignId, characterId, ref, count, idempotencyKey }) // -> { itemId }
lootOf(overlay, ref); lootList(overlay); filterLoot(list, { query, kind, rarity }); MAX_CONSUMABLES; maxCountOf(kind)
```

## Bundle

`src/lib/srd/loot.ts` and `catalog.ts` load only with the picker or a loot line (`index.tsx` holds the two
`next/dynamic` wrappers). The sheet's static additions are `resolveLoot` (overlay only) and the two wrappers.
`scripts/perf/bundle.mjs`, `/campaigns/[id]/party/[characterId]`: initial JS 1,986,706 B raw before and after (+0 B;
gzip -2 B), lazy chunks +70.8 KB raw (the loot list and picker), CSS +0.7 KB. No other route changed.

## Open questions

1. **Count of reusable items.** The books cap consumables only (CB p.132); an item line may hold up to 99 (the sheet
   schema's cap). The picker offers 1-5 for either kind.
2. **Use while unable to act.** `use` does not refuse a dead, away or unconscious character (no rule says a potion
   cannot be given or drunk then); the GM can undo it from the feed.
3. **No "change count" intent.** A line loses one through Use and goes with the existing remove button
   (`updateSheet`); an item's count goes up only through another add or give.
4. **Archived homebrew.** Holders keep an archived entry and can still use it; no picker offers it and `add` / `give`
   refuse it (INVALID).
5. **Feed text.** The row's summary is cut at 300 characters (`SUMMARY_MAX`); the longest book texts are shorter.
6. **Optimistic add.** Only Use is optimistic; Add / Give wait for the server (the picker shows "Added ..." / "Gave
   ..."), because the new line's id comes from the server.
7. **Drawer.** Carried loot with effects as held features is HB12b's patch (TASK-HB13 out-of-owns 2), not part of LT2.
