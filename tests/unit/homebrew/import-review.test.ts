// Plan homebrew HB20: the website's photo import review offers the campaign's homebrew, marked, and asks the person to
// choose when a name fits a book entry and a homebrew one. (createElement: a .ts file.) docs/tasks/TASK-HB20.md.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { ReviewForm } from "@/components/party/import/review";
import { buildOverlay } from "@/lib/homebrew/overlay";
import { HOMEBREW_SCHEMA_VERSION } from "@/lib/homebrew/types";
import { getDomainCard, getWeapon } from "@/lib/srd";

import type { Id } from "../../../convex/_generated/dataModel";
import { validDraft } from "../../fixtures/photo-import";

const GM = "gm-id" as Id<"users">;
const base = { schemaVersion: HOMEBREW_SCHEMA_VERSION, version: 1 } as const;
const { id: _w, art: _a, source: _s, ...whirlwind } = getDomainCard("whirlwind")!;
const { id: _r, art: _b, source: _t, ...reckless } = getDomainCard("reckless")!;
const { id: _v, source: _u, classId: _c, ...sword } = getWeapon("advanced-broadsword")!;
void [_w, _a, _s, _r, _b, _t, _v, _u, _c];

const overlay = buildOverlay({
  cards: [
    { ...base, ...whirlwind, key: "tempest", mode: "replace", basedOn: "whirlwind", name: "Tempest Dance" },
    { ...base, ...reckless, key: "reckless", mode: "beside", basedOn: "reckless" },
    { ...base, ...reckless, key: "gone", mode: "beside", basedOn: "reckless", name: "Gone Card", archivedAt: 1 },
  ],
  features: [],
  items: [{ ...base, ...sword, kind: "weapon", key: "sword", mode: "beside", basedOn: "advanced-broadsword" }],
});

function renderForm(uncertain: string[]) {
  const onSave = vi.fn();
  render(createElement(ReviewForm, { initial: validDraft(), unreadable: [], uncertain, unmatched: [], hopeAndFear: false, overlay, owners: [{ userId: GM, name: "Gail (GM)" }], defaultOwner: GM, saving: false, error: null, onSave }));
  return onSave;
}

describe("photo import review with homebrew", () => {
  it("offers homebrew cards and weapons, marked; archived ones are left out", () => {
    renderForm([]);
    const cards = within(screen.getByRole("group", { name: "Domain cards" }));
    expect(cards.getByText(/Tempest Dance · Homebrew \(the book's Whirlwind\)/)).toBeInTheDocument();
    expect(cards.getByText(/^Reckless · Homebrew/)).toBeInTheDocument();
    expect(cards.queryByText(/Gone Card/)).toBeNull();
    const options = within(screen.getByLabelText("Primary weapon")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toContain("Advanced Broadsword");
    expect(options).toContain("Advanced Broadsword · Homebrew");
    expect(screen.queryByText(/more than one/)).toBeNull();
  });

  it("an ambiguous field asks to choose, and the homebrew entry can be picked and saved", () => {
    const onSave = renderForm(["primaryWeaponId", "domainCards", "name"]);
    const select = screen.getByLabelText("Primary weapon");
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveAccessibleDescription("This campaign has more than one “Advanced Broadsword”, and one is homebrew: choose the one this character has.");
    expect(screen.getByRole("group", { name: "Domain cards" })).toHaveAccessibleDescription(expect.stringContaining("more than one “Reckless”"));
    // A field Claude itself was unsure of keeps its own note.
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription("Not sure this is right: check it against the sheet.");

    fireEvent.change(select, { target: { value: "hb-sword" } });
    fireEvent.click(screen.getByRole("button", { name: "Save character" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ primaryWeaponId: "hb-sword" }), GM);
  });
});
