# TASK-RB5: icon-only Revealed button on narrow Codex tiles

Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB5. Bead dcm-qdct. User answer N3
(`.omc/plans/overnight-questions.md`): on narrow Codex tiles (~150 px) the GM tool
row shows an icon-only Revealed button so the row fits instead of wrapping over the
tile; wide tiles unchanged.

## Change

- `src/app/(gm)/campaigns/[campaignId]/codex/gallery.tsx`: the tile's Revealed / Hidden
  switch is now `RevealToggle` (exported for the test). It is the same `BrandButton`
  (neutral, sm, `aria-pressed`, same title) with an explicit `aria-label`
  ("Revealed" / "Hidden"), a lucide icon (`Eye` / `Lock`, `aria-hidden`) in place of
  the 👁 / 🔒 emoji, and the word in `<span class="cx-tool-label">`.
- `src/app/(gm)/campaigns/[campaignId]/codex/codex.css`: `.cx-thumb` is a size
  container (`container-type: inline-size`). `@container (max-width: 199px)` makes
  `.cx-reveal` a 34 px square like the star and delete icons and hides
  `.cx-tool-label` visually (sr-only clip). It follows the tile width, not the
  viewport, so the base zoom 0.8 (dcm-jkxa) does not matter. Tiles of 200 px and up
  show icon + word as before.

The only change on wide tiles: the emoji is now the lucide icon, so both widths
use the same icon.

## Tests

- `tests/unit/codex-reveal-toggle.test.tsx`: both states keep their aria-label and
  `aria-pressed`, render the lucide eye / lock icon (`aria-hidden`) and the word in
  `.cx-tool-label`; click calls `onToggle`. jsdom has no container queries, so a
  third test reads `codex.css` and checks that `.cx-thumb` is an inline-size container,
  that the `@container (max-width:199px)` block hides `.cx-tool-label` and squares
  `.cx-reveal`, and that nothing outside it hides the label.

## Visual check

A static page with the real `glass-button.css` and `codex.css` and the tile markup
at 150, 180, 200 and 260 px (page zoom 0.8), opened in Playwright Chromium:
the tool row is one line in every tile; the Revealed button is 34 px wide (icon only)
at 150 / 180 / 200 px and 103 px (eye + "Revealed") at 260 px. At 200 px the label
would also fit (about 191 px needed); 199 px is kept as the breakpoint for margin
with other fonts.
