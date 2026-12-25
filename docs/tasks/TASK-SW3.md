# TASK-SW3: Stat block contrast check and the adversary editor's failed load

Status: Review. Plan: `.omc/plans/solid-website.yaml`, tracer SW3, beads dcm-yyb0 and dcm-1awr. Branch
`sw3-statblock-contrast`.

## 1. Axe color-contrast on the Combat Map stat block (dcm-yyb0)

- **Cause:** the scan, not the colours. The HUD side panel opens with `hud-panel-in` (`hud.css`): opacity 0 to 1 over
  280 ms. The spec scanned as soon as the body was visible, and axe blends ink and paper with the map by the panel's
  opacity at that moment. Holding the animation still shows the failures only in about the first 0.1 s (at 390 px: 17
  nodes at 40 ms, 10 at 80 ms, none from 120 ms). It is flaky because it depends on how soon axe samples.
- **Settled, the colours pass:** axe finds nothing at 1440 and 390 px. `.hud-stat` and `.hsb-x` are `#5e4529` on
  `#fffaf0` (8.56:1), `.hsb-af-k` is `#6e5430` on `#f4ead2` (5.90:1); AA needs 4.5:1. `ui.css` and `statblock.css` are
  unchanged.
- **Fix:** `tests/e2e/adversary-actions-a11y.spec.ts` waits for the running entrance animations to finish before each
  HUD scan, as `hud-statblock.spec.ts` already does. No axe rule is off and nothing is excluded.

## 2. The custom adversary editor's failed load (dcm-1awr)

- `src/components/adversaries/custom/editor-opener.tsx` (`useEditorOpener`) loads the editor, `custom.ts` and the SRD
  table on the click of New adversary, Edit or either Duplicate & edit. A failed load shows "The adversary editor
  failed to load." with "Try again", scrolled into view: in the stat block for a catalogue entry, under the
  "Custom adversaries" heading for the custom ones (their stat block column is only as tall as the list). A retry shows "Loading the adversary editor…".
- `next/dynamic` is gone here: `React.lazy` keeps a rejected import for good, so its retry could never succeed. It also
  loaded the editor when the section mounted, not on the click.
- Test: `tests/unit/adversary-editor-chunk.test.tsx` (all four buttons: fails, retry fails again, retry opens the
  editor; each try is a new request).
