# TASK-LT1: SRD loot and consumables list

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer LT1, bead dcm-jh6d.73 (user 2026-12-13: "Can we add a loot
list from all default items that currently exist?"). Branch `lt1-loot-tables` from master.

## Goal

The loot (item) and consumable tables of the Core Rulebook (CB pp.129-133) and Hope & Fear (HF pp.54-59) as typed
SRD data, generated from the book text like `src/lib/srd/adversaries.ts`, so HB12 can copy them and the inventory can
pick from them.

## Done

- `scripts/srd/gen-loot.mjs --core <core.txt> --hf <hopefear.txt> [--check]` writes `src/lib/srd/loot.ts`; `--check`
  prints the cross-checks and writes nothing. The book text is read from the main checkout's
  `.reference-private/text` and is not committed.
- `src/lib/srd/loot-types.ts`: `LootDef` (id, name, kind, roll, rarities, text, source, page), `LootKind`,
  `LootRarity` and `LOOT_RARITY_DICE` (the books' rolling guide).
- `src/lib/srd/loot.ts` (generated): `LOOT`, 240 entries in book order. It imports only `./loot-types` and nothing
  imports it yet, so no route bundle changes.
- `tests/unit/srd-loot.test.ts`: unique slug ids, rolls 1-60 with no gaps per table and the table's pages, rarities
  from the dice, verbatim spot checks, no extraction debris, no frame gear, no other SRD import.

## Counts

| Table | Rows | Pages |
| --- | --- | --- |
| Core items | 60 | CB 129-131 |
| Core consumables | 60 | CB 132-133 |
| Hope & Fear items | 60 | HF 54-56 |
| Hope & Fear consumables | 60 | HF 57-59 |

No entry was unreadable; none is left out.

## Notes

- **Pages.** In both text files the PDF page n carries the printed page n - 1. The script checks the running footer
  ("<page> Chapter 2: Loot / Items / Consumables") on every page it reads; all eleven agree.
- **Names.** The text puts name and description on one line. The name is taken as the Title Case words before the
  description's first word; two rows where the description starts with two capitalised words are fixed by name in
  `NAME_OVERRIDES` (HF item 50 Temporal Sanctuary, HF item 55 Phobophage's Circlet). All 240 names were read
  against the text.
- **Text.** Only the extraction's spacing is changed: runs of spaces collapsed, the space before a full stop or comma
  dropped ("becomes Hidden ."), one hyphen at a line end joined (Pipeweed, "non-intoxicating").
- **Rarity.** The books print no rarity per row, only the rolling guide (Common 1d12 or 2d12, Uncommon 2d12 or 3d12,
  Rare 3d12 or 4d12, Legendary 4d12 or 5d12). `rarities` lists every rarity whose dice can roll the number, so rows
  4-24 carry all four.
- **Frame gear.** Andaluria's monster-hunting equipment and Colossus' Tools of the Trade are printed in the frame
  chapters, outside these tables, and are not read.
