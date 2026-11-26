// RB5 (answer N3, dcm-qdct): on a narrow Codex tile the GM's Revealed / Hidden switch is icon-only. jsdom has no
// container queries, so this checks the structure (eye / lock icon, the word in .cx-tool-label, a stable aria-label)
// and that codex.css hides .cx-tool-label inside a container query on .cx-thumb.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RevealToggle } from "@/app/(gm)/campaigns/[campaignId]/codex/gallery";

describe("Codex RevealToggle", () => {
  it("Revealed: eye icon, a label element and aria-label 'Revealed', pressed", () => {
    const onToggle = vi.fn();
    render(<RevealToggle shown onToggle={onToggle} />);
    const btn = screen.getByRole("button", { name: "Revealed" });
    expect(btn.getAttribute("aria-label")).toBe("Revealed");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.classList.contains("cx-reveal")).toBe(true);
    const icon = btn.querySelector("svg");
    expect(icon?.classList.contains("lucide-eye")).toBe(true);
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    const label = btn.querySelector(".cx-tool-label");
    expect(label?.textContent).toBe("Revealed");
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("Hidden: lock icon and aria-label 'Hidden', not pressed", () => {
    render(<RevealToggle shown={false} onToggle={() => undefined} />);
    const btn = screen.getByRole("button", { name: "Hidden" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.querySelector("svg")?.classList.contains("lucide-lock")).toBe(true);
    expect(btn.querySelector(".cx-tool-label")?.textContent).toBe("Hidden");
  });

  it("codex.css makes the tile a container and hides the label visually on narrow tiles only", () => {
    const css = readFileSync(join(process.cwd(), "src/app/(gm)/campaigns/[campaignId]/codex/codex.css"), "utf8");
    expect(css).toMatch(/\.cx-thumb\{container-type:inline-size;/);
    const block = /@container \(max-width:199px\)\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(block).toMatch(/\.cx-tools \.cx-tool-label\{[^}]*clip:rect\(0,0,0,0\)/);
    expect(block).toMatch(/\.cx-tools \.gb\.cx-reveal\{width:34px;padding:0\}/);
    // Outside the container query the label is not hidden: wide tiles are unchanged.
    expect(css.replace(/@container[\s\S]*?\n\}/, "")).not.toMatch(/cx-tool-label/);
  });
});
