import { describe, expect, it } from "vitest";

import {
  BRUSH_LABEL_DARK,
  BRUSH_LABEL_LIGHT,
  brushLabelColour,
  contrastRatio,
} from "@/app/(gm)/campaigns/[campaignId]/world/paint-brush-label";
import { BRUSHES } from "@/lib/world/terrain";

describe("World Map brush label contrast (RB6)", () => {
  it("computes WCAG contrast ratios", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 5);
  });

  it.each(BRUSHES.map((b) => [b.label, b.bg] as const))("%s label reaches 4.5:1 on its paint colour", (_label, bg) => {
    expect(contrastRatio(brushLabelColour(bg), bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("Road and Plains get the dark label, the dark brushes the white one", () => {
    const colour = (code: string) => brushLabelColour(BRUSHES.find((b) => b.code === code)!.bg);
    expect(colour("r")).toBe(BRUSH_LABEL_DARK);
    expect(colour("p")).toBe(BRUSH_LABEL_DARK);
    expect(colour("#")).toBe(BRUSH_LABEL_LIGHT);
    expect(colour("d")).toBe(BRUSH_LABEL_LIGHT);
  });
});
