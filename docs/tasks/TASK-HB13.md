# TASK-HB13: Items: weapons, armor, loot and consumables

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB13, bead dcm-jh6d.73. Branch `hb13-items` from master
(HB1-HB11, HBW, HBW2, LT1 merged).

## Goal

The GM copies or creates weapons, armor, loot and consumables (loot and consumables from the LT1 list); characters
equip gear under the normal rules, and item features with an effect run from the drawer.

## Done

- **`convex/homebrewItems.ts`** (GM and co-GM wrappers; FEATURE_OFF while the `homebrew` switch is off for the GM):
  - `list` (gmQuery): `{ enabled, items }`, every item row (archived included).
  - `create` (keyed) `{ kind: weapon | armor | loot, basedOn, mode }`: copies a book weapon or armor
    (`equipment-index`) or an LT1 loot item / consumable (`src/lib/srd/loot.ts`: name, text, kind) through
    `insertHomebrew`. No effects (the book has none for items). HOMEBREW_UNKNOWN / HOMEBREW_REPLACED / HOMEBREW_LIMIT.
  - `createNew` (keyed) `{ item }`: every printed field of one kind; beside, no `basedOn`, no effects.
  - `update` `{ entryId, version, change }`: one field (rule 12): `name`, `tier`, `feature` (`{name,text}` or null),
    `slot`, `category`, `trait`, `range`, `damage`, `damageType`, `burden`, `baseThresholds`, `baseScore`,
    `lootKind`, `text`, `effects`. A field the row's kind lacks is INVALID.
  - `setMode`, `archive`, `restore`, `revisions`, `restoreVersion`, `holders` as `homebrewCards` (HB3/HB6).
    `holders`: characters who equip it (weapon slots, armor) or carry it by inventory `ref`.
  - Checks: types and enums from the validators (tier 1-4, trait or choice, range, burden, damage type, slot,
    category); `ITEM_LIMITS` (name 60, text 2,000, thresholds 1-99 Major < Severe, Armor Score 0-12); damage read
    with the engine's own parser (`weaponDice`) through `weaponDamageProblem`; effects are one feature entry
    (`validateEffect("feature")` + `dryRun`) and `assertEffectsRoom`.
- **`src/lib/equipment-rules.ts`**: `assertEquipment(sheet, allowExpansion, { overlay, kept })` resolves through
  `resolveWeapon` / `resolveArmor` (no longer the srd barrel). A new pick of an archived row or of a replacing row's own
  `hb-` id is refused like an unknown item; a homebrew item equal to `kept`'s slot is not checked again (stays
  equipped after an edit or archive; two kept weapons are not paired again). Without an overlay: unchanged.
  `assertArmor(…, overlay, keptId)`. New: `ITEM_LIMITS`, `weaponDamageProblem`, `besideItemIds(map)`.
- **`src/lib/domain/characters/derived.ts`**: `hasPassiveEffects(row)`; `derivedDefense` does not parse the printed
  line (`equipmentModifiers`) of a homebrew item whose effects have a passive use: a bonus counts once.
- **`convex/characters.ts`**: `updateSheet` reads `contentOf` once: the Armor clamp and `assertEquipment` use the
  overlay and `kept: sheet`; `adjustResource` (armor) and `applyDamage` read the campaign's armor. Without homebrew
  the calls get no scope (exactly as before). Character creation stays on the book (wizard: HB18).
- **Sheet**: `sections/equipment.tsx` pickers list the campaign's weapons and armor (a replacing copy under the book's
  id, live beside / new ones under `hb-<key>`, an archived one only while equipped), mark "· Homebrew", and show the
  campaign's numbers. `sections/hp-stress.tsx`: thresholds and armor name from the overlay; free Armor Slots never
  below 0. Both pass `{ hopeAndFear, ikonis, overlay }` to `derivedDefense` / `derivedThresholds` /
  `subclassBonuses` always (orchestrator, as HB12's `useDefense`), so homebrew passives and items change them live.
- **Drawer**: `drawer/list/model.ts` `sectionOf` puts source `item` under "Other features" (compiles before and after
  the server lists it; see out-of-owns 2).
- **Homebrew page components** `src/components/homebrew/items/`: `CopyItem` (kind, search, mode; a book item a live
  copy replaces shows as the copy), `NewItem`, `ItemEditor` (details per kind with the damage message under the
  field, feature line, "Save item details" sends each changed field on the version the previous wrote, mode,
  archive / restore, holders, earlier versions, the printed-bonus note), `ItemEffectsPanel` (HB11's `EditorProvider`
  + `ObjectFields` on root `feature`, loaded with next/dynamic), `list.ts` (`bookItems(kind, overlay)`,
  `printedBonusNote`).
- Tests: `tests/convex/homebrew-items.test.ts` (7), `tests/convex/authz/homebrew-items.*` (10 functions),
  `tests/unit/equipment-rules.test.ts` (+6), `tests/e2e/homebrew-item.spec.ts`.

## API for later tracers

```ts
api.homebrewItems.{list, create, createNew, update, setMode, archive, restore, revisions, restoreVersion, holders}
assertEquipment(sheet, allowExpansion, { ikonis, code, overlay, kept }); assertArmor(sheet, allowExpansion, code, overlay, keptId);
weaponDamageProblem(damage); ITEM_LIMITS; besideItemIds(overlay.weapons | overlay.armor | overlay.loot);
hasPassiveEffects(row) /* derived.ts */;
<CopyItem campaignId onCopied />; <NewItem campaignId onCreated />; <ItemEditor campaignId entryId readOnly />; bookItems(kind, overlay); printedBonusNote(text, row)
```

## Out-of-owns changes needed

1. **Open the item editor from the library** (`src/components/homebrew/library/index.tsx`, HB6's): import
   `CopyItem, ItemEditor, NewItem` from `../items`; `openEntry = data.entries.find((e) => e.entryId === selected && e.type === type)`,
   `openItem` for `type === "item"`; render `CopyItem` / `NewItem` for `type === "item"`, item list entries as
   buttons, `<ItemEditor key={openItem} … />`; leave the "later update" line for features / adversaries only.
   Applied locally for the e2e run and reverted (diff in the hand-off report).
2. **Loot and consumables run from the drawer, and item features are listed** (HB9 Open question 1):
   `src/lib/domain/feature-effects/owned.ts` (`itemFeature` reads `overlay.loot`; `owned()` holds the loot rows the
   inventory carries by `ref`; `OwnedSheet` picks `inventory`), `passives.ts` `featureEffectIn` (`overlay.loot`),
   `ids.ts` `overlayFeatureIds` (loot keys), `convex/lib/featureDrawer.ts` (`v.literal("item")` in `source`, drop the
   `listed` filter). Verified locally with a convex test (a carried consumable is listed and its use clears a Stress),
   then reverted; the diff and the test are in the hand-off report.
3. **`sheet-context.tsx` `useDefense`**: HB12 passes the overlay scope (orchestrator); nothing left here.

## Checks

- `pnpm typecheck`, `pnpm lint` (owned files): pass.
- vitest (`--maxWorkers=2`): homebrew-items, authz/homebrew-items, authz-matrix, unauthenticated-sweep,
  homebrew-foundation, unit equipment-rules, spellcast-trait, homebrew/derived, homebrew/held-features,
  homebrew/library, derived, derived-moon, feature-passives, class-features-core, expiry-effects,
  beastform-integration, extras-motherboard, sheet-drawer, drawer-prompts, hud/*, party/lazy-boundaries-nb3,
  convex characters, character-intents, character-extras, rules-sheet-options, session-features-sheet,
  archived-character-writes: pass.
- e2e: see the hand-off report.

## Open questions

1. **Item effects' stored `source`** must be a FeatureSource for `validateEffect("feature")`; a new effect stores
   `source: "class"`, `featureId: item:<hb-key>:feature`, `owner: <hb-key>`. The engine overrides all three on read
   (`featureEffectIn`), so they carry no meaning.
2. **Kept items**: only a homebrew item already in its slot skips the checks; a book item is checked as before.
3. **Consumables are not used up** by a drawer use (no count change): LT2 owns counts and "Use removes one".
4. **Printed bonus vs effects**: an item whose effects have any passive use gets no bonus from its printed line; the
   editor says so when the line has a bonus.
5. **Damage limits**: at most 30 dice at Proficiency 6, flat part at most 30, an optional type word
   `phy` / `mag` / `phy/mag` (not checked against Damage type, so one field changes at a time).
6. **Copies of Hope & Fear loot** are allowed in any campaign (the GM's choice); weapons and armor keep the book's
   source, so the Hope & Fear rule still applies to their picks.
7. **Character creation** offers book equipment only (wizard: HB18).
