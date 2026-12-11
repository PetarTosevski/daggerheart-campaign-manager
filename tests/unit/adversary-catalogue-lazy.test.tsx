import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";

// RD4b: the catalogue lists from the light adversary index and loads the full stat blocks in their own chunk; once
// loaded it opens the first entry and searches the texts (features) as before.
vi.mock("@/lib/use-ui-state", () => ({ useUiState: () => ["name", () => {}] }));

const { Catalogue } = await import("@/components/adversaries/catalogue");

describe("Catalogue (lazy stat blocks)", () => {
  it("lists from the index, then opens the first stat block and searches feature text once the table loads", async () => {
    render(createElement(Catalogue, { campaignId: "k1" as Id<"campaigns">, hopeAndFear: false, frameId: "witherwild", renderActions: () => null }));
    expect(screen.getByTestId("catalogue-count")).toHaveTextContent("129 adversaries");
    expect(screen.getByRole("button", { name: /Acid Burrower/ })).toHaveAttribute("aria-current", "true");

    // The first entry's stat block, from the loaded table (its description is not in the index).
    expect(await screen.findByText("A horse-sized insect with digging claws and acidic blood.")).toBeInTheDocument();

    // "Earth Eruption" is one of the Acid Burrower's feature names: only the full table can match it.
    fireEvent.change(screen.getByRole("searchbox", { name: "Search adversaries" }), { target: { value: "earth eruption" } });
    expect(screen.getByRole("button", { name: /Acid Burrower/ })).toBeInTheDocument();
    expect(screen.getByTestId("catalogue-count")).toHaveTextContent(/^1 of 129 shown$/);
  });
});
