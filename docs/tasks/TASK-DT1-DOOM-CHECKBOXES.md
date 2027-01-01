# TASK-DT1-DOOM-CHECKBOXES: 44 px targets for the Doom Track checkboxes

Plan `.omc/plans/answers-0101.yaml`, tracer DT1. Bead dcm-7acn (found by `TASK-ZT2-GLASS-TOUCH.md`).
Status: Review.

## What changed

`src/app/(gm)/campaigns/[campaignId]/trackers/horizon.tsx`, in the one component that draws every row (`BoxItem`, all
four tiers and every nesting level):

- The label now holds the checkbox and its text, and is at least 44 x 44 CSS px (`min-h-11 min-w-11`), like the label
  rows in `countdowns/track.tsx` and the settings dialog. Clicking anywhere in it toggles the box.
- The drawn box is still 16 CSS px, beside the first line of its text. Ids, accessible names, focus, the mutations and
  the rules are as they were.
- The 6 px gaps between rows are now 3 px of padding inside each label, so neighbouring targets touch but do not
  overlap.
- The "Occurred" button stays outside the label, and is centred on its row instead of aligned to the top.

## Sizes

Target (label) in screen pixels, with `#doom-1a` marked. "Before" heights are ZT2's measurements; it gave no widths.

| Viewport | Before, height | After, `1a` | After, `1a1`, `1a2`, `1a3` | Floor |
|---|---|---|---|---|
| 390 x 844, touch | 19.3 (`1a`), 38.5 (the others) | 199.0 x 44.5 | 245.0 x 44.5 | 44 |
| 1024 x 768, touch | 19.3 | 405.0 x 44.0 | 451.0 x 44.0 | 44 |
| 1440 x 900, mouse (zoom 0.8) | 15.4 | 237.8 x 35.2 | 272.8 x 35.2 | 35.2 |

axe `target-size` measures the checkbox itself, not its label. It passes because the boxes are now far enough apart
(its spacing exception: 24 px circles that do not meet), not because the box grew.

## Layout

The track is visibly longer. A one-line row takes 44 CSS px instead of about 25 (19.25 + the 6 px gap); rows of two or
more lines keep their old spacing within about half a pixel.

## Tests

`tests/e2e/horizon.spec.ts`, "dcm-7acn": every Doom Track checkbox at the three sizes (height, width, box inside its
label, no overlaps), clicks 2 px in from two opposite corners of a target, and axe on the whole card at 1440 x 900 with
nothing left out. `GLASS-G4.spec.ts` is unchanged here; tracer ZH1 removes its axe `exclude`.
