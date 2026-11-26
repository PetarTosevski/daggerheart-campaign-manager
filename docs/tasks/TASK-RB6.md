# TASK-RB6: World Map brush label contrast

Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB6, bead dcm-o9z0.

## Problem

The terrain brush buttons in the World Map paint toolbar (`world-board.tsx`) show a white label on the brush's
button colour (`BRUSHES[].bg` in `src/lib/world/terrain.ts`). Road (`#8f897c`, 3.48:1) and Plains (`#a8962a`,
2.97:1) fail WCAG AA 4.5:1, so GLASS-G6's paint-toolbar axe scan excluded `.brush`.

## Change

- `world/paint-brush-label.tsx`: WCAG 2 `relativeLuminance` and `contrastRatio`, and `brushLabelColour(bg)`, which
  picks dark `#0b0907` or white, whichever contrasts more with the button colour.
- `world-board.tsx`: each brush button sets `color: brushLabelColour(b.bg)`. The paint colours (`BRUSHES`,
  `TERRAIN_COLOURS`) are unchanged.
- `tests/e2e/visual/GLASS-G6.spec.ts`: the paint-toolbar axe scan no longer excludes `.brush`.

The toolbar has fixed colours (no light/dark theme variant), so one choice per brush covers both themes.

| Brush | bg | label | contrast |
| --- | --- | --- | --- |
| Road | #8f897c | dark | 5.72 |
| Wilds | #3f7a46 | white | 5.14 |
| Plains | #a8962a | dark | 6.68 |
| Deep wilds | #1a4f2a | white | 9.56 |
| Hills | #b85a14 | white | 4.66 |
| Wetlands | #3f6e66 | white | 5.78 |
| Mountains | #9a3a2e | white | 6.96 |
| Water | #3a5a9a | white | 6.75 |
| Impassable | #0b0907 | white | 19.88 |

## Tests

- `tests/unit/world-brush-contrast.test.ts`: every brush label reaches 4.5:1 on its button colour; Road and Plains
  get the dark label.
- `tests/e2e/visual/GLASS-G6.spec.ts` (`E2E_VISUAL=1`): the World Map paint toolbar axe scan includes the brushes.

## Open

The GLASS-G6 World Map test fails on master before the paint step: `expectAtLeast44` at the 1100 px viewport
measures the "✎" button at 27 px (under the 34.7 px floor), likely since the 0.8 html zoom (dcm-1i3z). Not RB6's
scope. With that check bypassed in a throwaway copy, the rest of the test, including the paint toolbar's axe scan
without the `.brush` exclusion, passes.
