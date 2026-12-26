// Plan homebrew HB16: a replaced adversary is listed once in the catalogue, as the campaign's version, and the book's
// can still be read; the tracker reads the same version and says which numbers "Update numbers" would change (Q7 a).
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { CampaignBlock } from "@/components/homebrew/adversaries/use-campaign-adversaries";
import { rulesFor, staleNumbers } from "@/components/adversaries/tracker/rules";
import { fromSrd } from "@/lib/adversaries/custom";
import { ADVERSARIES } from "@/lib/srd/adversaries";

import type { Id } from "../../convex/_generated/dataModel";

vi.mock("@/lib/use-ui-state", () => ({ useUiState: () => ["name", () => {}] }));

// jsdom has no matchMedia; a wide screen, so picking an entry does not scroll.
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));

const { Catalogue } = await import("@/components/adversaries/catalogue");

const BEAR = ADVERSARIES.find((a) => a.id === "bear")!;
const DIRE = {
  ...fromSrd(BEAR),
  _id: "c1",
  _creationTime: 1,
  campaignId: "k1",
  name: "Dire Bear",
  tier: 2,
  difficulty: 16,
  hp: 9,
  attack: { modifier: "+2d4", name: "Maul", range: "Melee", damage: "2d8 phy" },
  features: [{ name: "Relentless (3)", kind: "passive", text: "Three spotlights." }, { name: "Den", kind: "action", text: "Dig in.", countdown: "Countdown (Loop 1d6)" }],
  key: "dire-bear",
  mode: "replace",
  version: 2,
  createdAt: 1,
  updatedAt: 1,
} as unknown as CampaignBlock;
const versions = new Map([["bear", DIRE]]);

describe("the catalogue with a replaced adversary", () => {
  it("lists it once, as the campaign's version in its own tier, and opens the original to read", async () => {
    render(
      <Catalogue
        campaignId={"k1" as Id<"campaigns">}
        hopeAndFear={false}
        frameId="witherwild"
        versions={versions}
        renderActions={(a, shown) => (
          <span>
            {a.id} {shown}
          </span>
        )}
      />,
    );
    expect(screen.getByTestId("catalogue-count")).toHaveTextContent("129 adversaries");
    const list = screen.getByRole("region", { name: "Adversary list" });
    expect(within(list).queryByRole("button", { name: /^Bear\b/ })).toBeNull();

    // The search reads the campaign's texts once the stat blocks load.
    await screen.findByRole("article");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search adversaries" }), { target: { value: "three spotlights" } });
    const row = within(within(list).getByRole("group", { name: /Tier 2/ })).getByRole("button", { name: /Dire Bear/ });
    expect(row).toHaveTextContent("Homebrew");
    fireEvent.click(row);
    const block = screen.getByRole("article", { name: "Dire Bear stat block" });
    expect(block).toHaveTextContent("ATK +2d4");
    expect(block).toHaveTextContent("Countdown (Loop 1d6)");
    expect(block).toHaveTextContent("bear campaign");

    fireEvent.click(within(block).getByRole("button", { name: "Read the original" }));
    const book = screen.getByRole("article", { name: "Bear stat block" });
    expect(book).toHaveTextContent(BEAR.attack.name);
    expect(book).toHaveTextContent("bear original");
    expect(within(book).queryByText("Homebrew")).toBeNull();
    fireEvent.click(within(book).getByRole("button", { name: "Back to the campaign’s version" }));
    expect(screen.getByRole("article", { name: "Dire Bear stat block" })).toBeInTheDocument();
  });
});

describe("the tracker with a replaced adversary", () => {
  const source = { kind: "srd", adversaryId: "bear" } as const;
  const stats = { difficulty: 14, major: 9, severe: 17, hpMax: 7, stressMax: 2 };

  it("reads the campaign's version and lists the numbers that changed", () => {
    const rules = rulesFor(source, [], versions)!;
    expect(rules.block).toMatchObject({ id: "bear", name: "Dire Bear", homebrew: true, attack: { modifier: "+2d4" } });
    expect(rules.relentless).toBe(3);
    expect(staleNumbers({ stats }, rules)).toEqual(["Difficulty 14 → 16", "HP 7 → 9"]);
    expect(staleNumbers({ stats: { ...stats, difficulty: 16, hpMax: 9 } }, rules)).toEqual([]);
  });

  it("the book's block never offers an update", () => {
    const rules = rulesFor(source, [])!;
    expect(rules.block.name).toBe("Bear");
    expect(staleNumbers({ stats: { ...stats, hpMax: 1 } }, rules)).toEqual([]);
  });
});
