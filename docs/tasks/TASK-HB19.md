# TASK-HB19: Phone app uses the campaign version

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB19, beads dcm-jh6d.73, dcm-jh6d.73.2, dcm-le52. Branch
`hb19-phone-homebrew` on `hb-integration` (master plus HB12b).

## Goal

On the phone the sheet, level-up, wizard, dice, incoming hits and the fight show and use the campaign's version, and the
existing adversary editor keeps an adversary's effects and mode (its effect editing is PH3).

## Done

- **One subscription** (`apps/mobile/src/shell/campaign-provider.tsx`): `homebrew.content`, only while `campaigns.get`
  says `hasHomebrew`. `useHomebrewOverlay()` is empty outside a campaign, while loading and without homebrew;
  `useHomebrewLoading()` for a screen that would drop unknown ids meanwhile. The content has no adversaries.
- **Sheet**: `catalog.ts` resolves through `resolveCard` / `resolveWeapon` / `resolveArmor`, lists items with
  `besideItemIds` and the Domain deck with `cardsWithin`. Cards, weapons, armor and loot lines from the list show the
  campaign's name, " · Homebrew" and numbers. With homebrew in the campaign, Evasion, Armor Score, thresholds and
  clamped Armor Slots read the whole sheet with its active effects and the overlay (as the website's `useDefense`);
  without homebrew the old call stays.
- **Homebrew features** (`features/homebrew.tsx`, new): every homebrew feature the character holds (`owned`): replacing
  copies, given ones, those of equipped homebrew items.
- **A given feature that takes another's place** (HB12b, `homebrewReplaces`): the replaced one no longer counts in Evasion,
  Armor Score or thresholds, and the section names it ("Unwavering · Replaced by Tide Reader"). `catalog.ts` is the only
  phone file that picks sheet fields by hand for these numbers; the other readers pass the whole parsed sheet.
- **Built-ins with their own steps** (HB17): their class features entry is hidden (`builtInKeyOff`); the dice box, Lunar
  Phases, the moon chip and Take damage pass the overlay. The Homebrew features row says that the new steps run from the
  website's Combat Map. A text-only copy keeps its button, with the campaign's name and text. Held state still ends.
- **Level-up**: deck, draft check, ribbon. **Wizard**: `opts.overlay`, homebrew marks, a Shapeshifter form's replaced
  feature; it opens once the homebrew has loaded, so a restored homebrew pick is not dropped by the first tap.
- **Fight**: weapons, the hand's mark (the server already lists the campaign's uses), reaction cards and the ally-only
  check.
- **Adversaries** (GM): `campaign-blocks.tsx` builds an overlay from the GM-only `customAdversaries.list`. The catalogue,
  picker and environments list a replaced entry once, as the campaign's; the tracker's stat block is the campaign's.
  Archived blocks can't be added.
- **Adversary editor**: Save sends only the fields changed since it opened, with the homebrew `version`, so mode and
  resistance stay and a concurrent edit refuses. A feature's effect follows it (follow-up, with HB16's `linkEffects`,
  `swapFeatures`, `unlinkFeature`, `effectsTextOf`): a rename or a move (new ↑ / ↓ buttons) keeps it, a removed feature
  takes it along, and `effects` is sent when they changed (not while the homebrew switch is off: the server refuses it).
  Attack modifier and countdown (new field) take a number or the printed text, read with `readAttackModifier` /
  `readCountdown`; stat blocks show the countdown in either form.

## Checks

- eslint on the changed files: 0 errors.
- jest `--maxWorkers=2 --testTimeout=120000` (the laptop is throttled): `test/features/homebrew` (new: `sheet`, `play`,
  `adversaries`) and the related sheet*, combat-play, adversaries, party*, shell and shared-imports suites: pass.
- Not run here (orchestrator, GitHub Actions): `pnpm typecheck`, the full jest and vitest suites. No screen was opened in
  an emulator.

## Out-of-owns changes needed

1. `apps/mobile/src/features/party/card.tsx`: the roster's Evasion reads the campaign's equipment.

   ```diff
   +import { useCampaign, useHomebrewOverlay } from "../../shell/campaign-provider";
   -  const evasion = defenseOf(sheet).evasion;
   +  const { options } = useCampaign();
   +  const overlay = useHomebrewOverlay();
   +  const evasion = defenseOf(sheet, [], { hopeAndFear: options.hopeAndFear, ikonis: false, overlay }).evasion;
   ```

## Open questions

1. **No feature drawer on the phone**: a feature's own steps (built-in copies, given features, item effects) can't be
   used there. The row says so for switched-off built-ins only.
2. **Beastform with its own steps**: the Druid's Beastform launcher (`characterExtras.setBeastform`) still transforms, on
   the phone as on the website; the server does not refuse it.
3. **A failed `homebrew.content`** shows the campaign's error screen with Try again. The website falls back to the book's
   version (`useQueries`), which the phone's test harness does not mock.
4. **Homebrew switch off, blocks kept**: `customAdversaries.list` does not say that the switch is off, so the GM's phone
   still shows a replacing copy while the server runs the book's block.
5. **Tracker and an unopened block**: when only numbers or features of a replacing copy changed, the tracker reads the
   copy when a stat block is opened, so a changed Relentless (X) counts from then on. A flag from `encounters.get`
   would remove this.
6. **Cards' "when you choose this card" picks** (Vitality) are still not asked by the phone's level-up, homebrew or not.
7. **Domain deck and multiclass**: with the shared `cardsWithin`, the deck no longer lists multiclass-domain cards above
   half the level (CB p.111), which the server refused. This changes campaigns without homebrew too.
8. **Numbers without homebrew**: the phone's old Evasion / Armor Score / threshold call leaves out ancestry, card and
   effect bonuses that the website counts. Kept, so that nothing changes for those campaigns; worth its own fix.
   Fixed in dcm-uuhb (2026-12-27): `catalog.ts` reads the whole sheet with its effects, with or without homebrew.
