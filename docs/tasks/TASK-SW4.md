# TASK-SW4: less JavaScript on the Dashboard

Status: Review. Plan: `.omc/plans/solid-website.yaml`, tracer SW4, bead dcm-xgbe. Branch `sw4-dashboard-js` from
master a6719877.

## Goal

The Dashboard loads clearly less JavaScript with no change in behaviour or looks, and Load Campaign -> Dashboard is
measured again. Numbers: `docs/performance.md`, section "SW4".

## Done

- **Names from the server.** `partySummary` (`convex/charactersReads.ts`) sends `names: { line, sub }` per row ("Elf
  Bard", "Troubadour · Loreborne"). The field is optional in the validator (a full `CharacterView` is a `PartyMember`
  too, and the phone app's fixtures stay valid); the query always sends it. Homebrew cannot change these names: it has
  cards, features, items and adversaries, but no classes, subclasses, ancestries or communities.
- **Tiles in a leaf.** `src/components/party/party-display-tiles.ts` holds the resource tiles without any SRD import;
  `party-card.tsx` reads only that. `party-display.ts` re-exports it and keeps the roster's and sheet's text helpers.
- **Portraits without the class list.** `portrait-source.ts` takes the letter of a nameless sheet from the class id. A
  stored sheet always has a name, and a test checks the letter for every class.

## Skipped

- **The settings panel itself on open.** Stale candidate: RD4 already made its six sections and the preference rows
  lazy. What is left (`config/shell/panel.tsx`) is 3.0 KB raw / 1.2 KB gzip, not worth a second loading and error
  state in front of the dialog.
- **`DOMAIN_ICONS` and `ancestryLabel` for the character sheet** (`sheet-helpers.ts`, `header.tsx`, `domains.tsx`): the
  sheet uses the SRD lists itself, so a split saves nothing there.

## Follow-ups (outside owns)

1. `src/lib/domain/dice/index.ts` imports `srd/heritage.ts` for `holdsPurposefulDesign`: 20.7 KB raw / 7.0 KB gzip on
   the Dashboard. It is now the only importer there.
2. `src/components/combat-map/hud/feed/model.ts` (`ruleNoteTag`, used by the roll feed) imports `lib/rules/registry.ts`:
   15.7 / 4.9 KB, also the only importer on the Dashboard.
3. `countdowns/chase.tsx` (15.1 / 4.8 KB) and `countdowns/new-dialog.tsx` (10.6 / 3.4 KB) could load when used.
4. A settings section whose chunk failed shows "This section could not load. Close the settings and open them again.",
   but reopening does not retry (React keeps the rejected `lazy`); only a page reload does. Older than this tracer.

## Tests

`tests/convex/characters-summary.test.ts` (names for every class, subclass, ancestry and community, equal to the
roster's `ancestryLabel`; unknown ids; the byte budget), `tests/unit/party-display.test.ts`,
`tests/unit/lazy-boundaries-2.test.ts`, `tests/unit/party/lazy-boundaries-nb3.test.ts` (static imports),
`tests/unit/config/s1-shell.test.tsx` (a failed section chunk shows an error, focus stays in the panel).

`tests/e2e/config-shell.spec.ts` is flaky on the build before this change too: on a hard load of the Combat Map two app
bars exist for 100-200 ms (React's streamed copy; 10 of 20 loads before, 15 of 20 after, always one in the end), and its
`toHaveCount(1)` then `toBeVisible()` can fall into that window. With a wait after each `goto` it passes on this branch.
