// Plan homebrew HB6: the Homebrew page's library. Loading, switched off, empty and error states; entries by type with
// counts and a name search; a card opens its editor with every printed field, its holders and its earlier versions;
// the owner's read-only view hides every write. Convex is mocked. docs/tasks/TASK-HB6.md.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HomebrewLibrary } from "@/components/homebrew/library";

import type { Id } from "../../../convex/_generated/dataModel";

let answers: Record<string, unknown> = {};

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref);
    const answer = answers[name];
    if (answer instanceof Error) throw answer;
    return answer;
  },
  useMutation: () => vi.fn(async () => ({ version: 1 })),
}));

afterEach(() => {
  answers = {};
});

const campaignId = "c1" as Id<"campaigns">;

const entry = (over: Record<string, unknown>) => ({ key: "k", mode: "beside", archived: false, version: 1, updatedAt: 1, detail: "Level 1 Blade ability", ...over });

const LIBRARY = {
  enabled: true,
  entries: [
    entry({ type: "card", entryId: "card1", key: "storm-edge", name: "Storm Edge" }),
    entry({ type: "card", entryId: "card2", key: "cinder-grasp", name: "Cinder Grasp", mode: "replace", basedOn: "cinder-grasp", detail: "Level 1 Arcana spell" }),
    entry({ type: "card", entryId: "card3", key: "old", name: "Old Card", archived: true }),
    entry({ type: "adversary", entryId: "adv1", key: "boss", name: "Bandit Boss", detail: "Tier 1 Leader" }),
  ],
};

const CARD_ROW = {
  _id: "card1",
  _creationTime: 1,
  key: "storm-edge",
  mode: "beside",
  schemaVersion: 1,
  version: 3,
  name: "Storm Edge",
  domain: "blade",
  level: 1,
  type: "ability",
  recallCost: 1,
  text: "Thunder rolls.",
  createdAt: 1,
  updatedAt: 1,
};

function answer(library: unknown = LIBRARY) {
  answers = {
    "homebrew:library": library,
    "homebrewCards:list": { enabled: true, cards: [CARD_ROW] },
    "homebrewCards:holders": [{ characterId: "ch1", name: "Ash" }],
    "homebrewCards:revisions": [{ version: 2, createdAt: Date.UTC(2026, 11, 1), name: "Storm Edge", level: 1, recallCost: 2, text: "Older.", hasEffects: false }],
  };
}

describe("HomebrewLibrary", () => {
  it("shows loading, then the switched-off state", () => {
    const { rerender } = render(<HomebrewLibrary campaignId={campaignId} readOnly={false} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading homebrew");
    answer({ enabled: false, entries: [] });
    rerender(<HomebrewLibrary campaignId={campaignId} readOnly={false} />);
    expect(screen.getByText("Homebrew is switched off for this campaign.")).toBeInTheDocument();
  });

  it("shows an alert instead of a blank page when the read fails", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answers = { "homebrew:library": new Error("boom") };
    render(<HomebrewLibrary campaignId={campaignId} readOnly={false} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Homebrew could not load");
  });

  it("lists entries by type with counts and a search, and says when a type is empty", () => {
    answer();
    render(<HomebrewLibrary campaignId={campaignId} readOnly={false} />);
    const types = screen.getByRole("group", { name: "Homebrew types" });
    expect(within(types).getByRole("button", { name: "Domain cards (3)" })).toHaveAttribute("aria-pressed", "true");
    const list = screen.getByRole("list", { name: "Homebrew domain cards" });
    expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Cinder Grasp · Level 1 Arcana spell · Replaces the original",
      "Old Card · Level 1 Blade ability · Archived",
      "Storm Edge · Level 1 Blade ability · New",
    ]);
    fireEvent.change(screen.getByLabelText("Search domain cards"), { target: { value: "storm" } });
    expect(within(list).getAllByRole("button")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Search domain cards"), { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matches “zzz”.")).toBeInTheDocument();

    fireEvent.click(within(types).getByRole("button", { name: "Features (0)" }));
    expect(screen.getByText("No homebrew features yet.")).toBeInTheDocument();
    fireEvent.click(within(types).getByRole("button", { name: "Adversaries (1)" }));
    fireEvent.change(screen.getByLabelText("Search adversaries"), { target: { value: "" } });
    expect(screen.getByText("Bandit Boss")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Copy a domain card" })).toBeNull();
  });

  it("opens a card's editor with every printed field, its holders and its earlier versions", () => {
    answer();
    render(<HomebrewLibrary campaignId={campaignId} readOnly={false} />);
    expect(screen.getByRole("heading", { name: "Copy a domain card" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New domain card" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Storm Edge/ }));
    const editor = screen.getByTestId("homebrew-card-editor");
    expect(editor).toHaveTextContent("New card, beside the book · Version 3");
    const details = within(editor).getByRole("group", { name: "Card details" });
    expect(within(details).getByLabelText("Name")).toHaveValue("Storm Edge");
    expect(within(details).getByLabelText("Domain")).toHaveValue("blade");
    expect(within(details).getByLabelText("Level")).toHaveValue(1);
    expect(within(details).getByLabelText("Type")).toHaveValue("ability");
    expect(within(details).getByLabelText("Recall Cost")).toHaveValue(1);
    expect(within(editor).getByRole("button", { name: "Save card details" })).toBeDisabled();
    fireEvent.change(within(details).getByLabelText("Level"), { target: { value: "2" } });
    expect(within(editor).getByRole("button", { name: "Save card details" })).toBeEnabled();
    // A card from scratch has no original to replace.
    expect(within(editor).queryByRole("button", { name: "Replace the original" })).toBeNull();
    expect(within(editor).getByTestId("homebrew-card-holders")).toHaveTextContent("Held by Ash.");
    expect(within(editor).getByText("No effects: the card shows its text and is used out of combat.")).toBeInTheDocument();
    expect(within(editor).getByRole("button", { name: "Restore version 2" })).toBeInTheDocument();
  });

  it("opens an item's editor; the item forms show only for items, and the read-only view has neither them nor writes (SW5)", () => {
    const item = { _id: "item1", _creationTime: 1, key: "gambeson-armor", mode: "replace", basedOn: "gambeson-armor", schemaVersion: 1, version: 2, kind: "armor", name: "Gambeson Armor", tier: 1, baseThresholds: { major: 5, severe: 11 }, baseScore: 5, feature: null, createdAt: 1, updatedAt: 1 };
    const withItem = () => {
      answer({ enabled: true, entries: [...LIBRARY.entries, entry({ type: "item", entryId: "item1", key: "gambeson-armor", name: "Gambeson Armor", mode: "replace", basedOn: "gambeson-armor", detail: "Tier 1 armor" })] });
      Object.assign(answers, { "homebrewItems:list": { enabled: true, items: [item] }, "homebrewItems:holders": [], "homebrewItems:revisions": [] });
    };
    withItem();
    const { unmount } = render(<HomebrewLibrary campaignId={campaignId} readOnly={false} />);
    expect(screen.queryByRole("heading", { name: "Copy an item" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Items (1)" }));
    expect(screen.getByRole("heading", { name: "Copy an item" })).toBeInTheDocument();
    expect(screen.queryByText(/comes in a later update/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Gambeson Armor/ }));
    const editor = screen.getByTestId("homebrew-item-editor");
    expect(editor).toHaveTextContent("Replaces the original · Version 2");
    expect(within(editor).getByLabelText("Base Armor Score")).toHaveValue(5);
    // Another type closes it.
    fireEvent.click(screen.getByRole("button", { name: "Domain cards (3)" }));
    expect(screen.queryByTestId("homebrew-item-editor")).toBeNull();
    unmount();

    render(<HomebrewLibrary campaignId={campaignId} readOnly />);
    fireEvent.click(screen.getByRole("button", { name: "Items (1)" }));
    expect(screen.queryByRole("heading", { name: "Copy an item" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Gambeson Armor/ }));
    expect(within(screen.getByTestId("homebrew-item-editor")).queryByRole("button", { name: /Save|Archive/ })).toBeNull();
  });

  it("the new card form needs every field before Create", () => {
    answer();
    render(<HomebrewLibrary campaignId={campaignId} readOnly={false} />);
    const form = screen.getByRole("heading", { name: "New domain card" }).closest("section")!;
    const create = within(form).getByRole("button", { name: "Create card" });
    expect(create).toBeDisabled();
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Storm Edge" } });
    expect(create).toBeDisabled();
    fireEvent.change(within(form).getByLabelText("Text"), { target: { value: "Thunder rolls." } });
    expect(create).toBeEnabled();
  });

  it("the owner's read-only view hides every write", () => {
    answer();
    render(<HomebrewLibrary campaignId={campaignId} readOnly />);
    expect(screen.queryByRole("heading", { name: "Copy a domain card" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "New domain card" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Storm Edge/ }));
    const editor = screen.getByTestId("homebrew-card-editor");
    expect(within(editor).queryByRole("button", { name: /Save|Archive|Restore/ })).toBeNull();
  });
});
