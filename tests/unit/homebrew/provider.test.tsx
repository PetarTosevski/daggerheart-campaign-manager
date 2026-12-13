// Plan homebrew HB3: the HomebrewProvider subscribes to `homebrew.content` only while the campaign has homebrew, builds
// the overlay the resolver reads (a replacing card answers under the original's id), and treats a failed read as no
// homebrew instead of throwing. Convex is mocked. docs/tasks/TASK-HB3.md.
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HomebrewProvider, useHomebrewOverlay } from "@/components/homebrew/provider";
import { resolveCard } from "@/lib/homebrew/resolve/card";
import type { HomebrewContent } from "@/lib/homebrew/types";
import { DOMAIN_CARDS } from "@/lib/srd/domain-cards";

import type { Id } from "../../../convex/_generated/dataModel";

const requests: Record<string, unknown>[] = [];
let answer: HomebrewContent | Error | undefined;

vi.mock("convex/react", () => ({
  useQueries: (request: Record<string, unknown>) => {
    requests.push(request);
    return "content" in request && answer !== undefined ? { content: answer } : {};
  },
}));

afterEach(() => {
  requests.length = 0;
  answer = undefined;
});

const card = DOMAIN_CARDS[0]!;
const campaignId = "c1" as Id<"campaigns">;
const content: HomebrewContent = {
  cards: [{ key: "mine", mode: "replace", basedOn: card.id, schemaVersion: 1, version: 2, name: card.name, domain: card.domain, level: card.level, type: card.type, recallCost: card.recallCost, text: "Campaign text." }],
  features: [],
  items: [],
};

function CardText() {
  const resolved = resolveCard(useHomebrewOverlay(), card.id);
  return (
    <p data-testid="text" data-homebrew={resolved?.homebrew ? "yes" : "no"}>
      {resolved?.text}
    </p>
  );
}

const view = (hasHomebrew: boolean) =>
  render(
    <HomebrewProvider campaignId={campaignId} hasHomebrew={hasHomebrew}>
      <CardText />
    </HomebrewProvider>,
  );

describe("HomebrewProvider", () => {
  it("does not subscribe for a campaign without homebrew, and readers get the book's card", () => {
    answer = content;
    view(false);
    expect(requests.every((r) => Object.keys(r).length === 0)).toBe(true);
    expect(screen.getByTestId("text")).toHaveTextContent(card.text);
    expect(screen.getByTestId("text")).toHaveAttribute("data-homebrew", "no");
  });

  it("subscribes with the campaign and answers the original's id with the campaign's version", () => {
    answer = content;
    view(true);
    expect(requests.at(-1)).toMatchObject({ content: { args: { campaignId } } });
    expect(screen.getByTestId("text")).toHaveTextContent("Campaign text.");
    expect(screen.getByTestId("text")).toHaveAttribute("data-homebrew", "yes");
  });

  it("reads a failed or loading subscription as no homebrew", () => {
    answer = new Error("boom");
    const { unmount } = view(true);
    expect(screen.getByTestId("text")).toHaveTextContent(card.text);
    unmount();
    answer = undefined;
    view(true);
    expect(screen.getByTestId("text")).toHaveAttribute("data-homebrew", "no");
  });

  it("outside a provider, readers get no homebrew", () => {
    render(<CardText />);
    expect(screen.getByTestId("text")).toHaveTextContent(card.text);
  });
});
