// Label colour for the World Map terrain brushes (RB6, bead dcm-o9z0): each brush button shows its label on its paint
// colour (BRUSHES[].bg), so the label is dark or white, whichever contrasts more (WCAG 2 relative luminance).

/** The dark label colour (the Impassable paint, the board's near-black). */
export const BRUSH_LABEL_DARK = "#0b0907";
/** The light label colour. */
export const BRUSH_LABEL_LIGHT = "#ffffff";

/** WCAG 2 relative luminance of a `#rrggbb` colour. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two `#rrggbb` colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The label colour for a brush button on `bg`: dark or white, whichever contrasts more. */
export function brushLabelColour(bg: string): string {
  return contrastRatio(BRUSH_LABEL_DARK, bg) > contrastRatio(BRUSH_LABEL_LIGHT, bg) ? BRUSH_LABEL_DARK : BRUSH_LABEL_LIGHT;
}
