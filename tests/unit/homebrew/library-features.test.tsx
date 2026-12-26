// Plan homebrew HB12b: the library opens the feature editor (copy, new, editor), and a type without an editor is only
// listed; the GM gives a feature in place of one the character has from the editor and from the sheet (only features the
// server accepts are offered); a new effect of a feature starts from HB14's starting points and saves its id, source and
// owner. Convex is mocked. docs/tasks/TASK-HB12b.md.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FeatureEffectsPanel } from "@/components/homebrew/features/effects";
import { SheetHomebrewFeatures } from "@/components/homebrew/features/grants";
import { HomebrewLibrary } from "@/components/homebrew/library";
import { validateEffect } from "@/lib/homebrew/effect-schema/validate";
import { buildOverlay } from "@/lib/homebrew/overlay";
import type { HomebrewFeatureRow } from "@/lib/homebrew/types";

import type { Id } from "../../../convex/_generated/dataModel";

let answers: Record<string, unknown> = {};
const calls: { name: string; args: Record<string, unknown> }[] = [];

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]),
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => async (args: Record<string, unknown>) => {
    calls.push({ name: getFunctionName(ref), args });
    return null;
  },
}));

const QUICK_ROW = { key: "quick-feet", mode: "beside", source: "ancestry", name: "Quick Feet", text: "Light on your feet.", schemaVersion: 1, version: 1 } as HomebrewFeatureRow;
const QUICK = "ancestry:homebrew:quick-feet";
const NIMBLE = "ancestry:simiah:nimble";
const overlay = buildOverlay({ cards: [], features: [QUICK_ROW], items: [] });
vi.mock("@/components/homebrew/provider", () => ({ useHomebrewOverlay: () => overlay }));

afterEach(() => {
  answers = {};
  calls.length = 0;
});

const campaignId = "c1" as Id<"campaigns">;
const characterId = "ch1" as Id<"characters">;
const sheet = (over: object = {}) => ({
  name: "Ash",
  classId: "warrior",
  subclassId: "call-of-the-brave",
  subclassRank: "foundation",
  ancestry: { kind: "single", id: "simiah" },
  communityId: "highborne",
  level: 1,
  ...over,
});
const entry = (over: object) => ({ key: "k", mode: "beside", archived: false, version: 1, updatedAt: 1, detail: "Ancestry feature", ...over });

function answer(over: object = {}) {
  answers = {
    "homebrew:library": {
      enabled: true,
      entries: [entry({ type: "feature", entryId: "f1", key: "quick-feet", name: "Quick Feet" }), entry({ type: "adversary", entryId: "adv1", key: "boss", name: "Bandit Boss", detail: "Tier 1 Leader" })],
    },
    "homebrewFeatures:list": { enabled: true, features: [{ ...QUICK_ROW, _id: "f1", _creationTime: 1, featureId: QUICK, createdAt: 1, updatedAt: 1 }] },
    "homebrewFeatures:holders": [],
    "homebrewFeatures:revisions": [],
    "charactersReads:listByCampaign": [{ _id: characterId, sheet: sheet(over) }],
    "charactersReads:get": { _id: characterId, sheet: sheet(over) },
  };
}

describe("features in the library", () => {
  it("opens the feature editor from the list; adversaries have no editor yet", () => {
    answer();
    render(<HomebrewLibrary campaignId={campaignId} readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Features (1)" }));
    expect(screen.getByRole("heading", { name: "Copy a feature" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New feature" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Copy a domain card" })).toBeNull();
    const item = within(screen.getByRole("list", { name: "Homebrew features" })).getByRole("button", { name: /^Quick Feet/ });
    fireEvent.click(item);
    expect(item).toHaveAttribute("aria-pressed", "true");
    const editor = screen.getByTestId("homebrew-feature-editor");
    expect(editor).toHaveTextContent("New feature, beside the book · Version 1");
    expect(within(editor).getByLabelText("Feature name")).toHaveValue("Quick Feet");
  });

  it("the owner's read-only view opens the editor without writes", () => {
    answer();
    render(<HomebrewLibrary campaignId={campaignId} readOnly />);
    fireEvent.click(screen.getByRole("button", { name: "Features (1)" }));
    expect(screen.queryByRole("heading", { name: "New feature" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Quick Feet/ }));
    const editor = screen.getByTestId("homebrew-feature-editor");
    expect(within(editor).queryByRole("button", { name: /Save|Archive|Give/ })).toBeNull();
  });

  it("gives a feature in place of one the character has; only replaceable features are offered", async () => {
    answer();
    render(<HomebrewLibrary campaignId={campaignId} readOnly={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Features (1)" }));
    fireEvent.click(screen.getByRole("button", { name: /^Quick Feet/ }));
    const place = screen.getByLabelText("Takes the place of (Ash)");
    const names = within(place).getAllByRole("option").map((o) => o.textContent);
    expect(names[0]).toBe("No feature (add it)");
    expect(names).toEqual(expect.arrayContaining(["Nimble", "Natural Climber"]));
    // The Hope feature and a class feature that runs on built-in code.
    expect(names).not.toContain("No Mercy");
    expect(names).not.toContain("Combat Training");
    fireEvent.change(place, { target: { value: NIMBLE } });
    fireEvent.click(screen.getByRole("button", { name: "Give Quick Feet to Ash" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ name: "homebrewFeatures:give", args: { campaignId, characterId, featureId: QUICK, replaces: NIMBLE } });
  });
});

describe("given features on the sheet", () => {
  it("the GM picks what it takes the place of; without a pick it is added", async () => {
    answer();
    render(<SheetHomebrewFeatures campaignId={campaignId} characterId={characterId} given={[]} isGm />);
    fireEvent.change(screen.getByLabelText("Give a homebrew feature"), { target: { value: QUICK } });
    fireEvent.click(screen.getByRole("button", { name: "Give" }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.args).not.toHaveProperty("replaces");
    await waitFor(() => expect(screen.getByLabelText("Give a homebrew feature")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Give a homebrew feature"), { target: { value: QUICK } });
    fireEvent.change(screen.getByLabelText("Takes the place of"), { target: { value: NIMBLE } });
    fireEvent.click(screen.getByRole("button", { name: "Give" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]!.args).toMatchObject({ featureId: QUICK, replaces: NIMBLE });
  });

  it("says what a held one replaces, to the player too", () => {
    answer({ homebrewFeatures: [QUICK], homebrewReplaces: [{ given: QUICK, replaced: NIMBLE }] });
    render(<SheetHomebrewFeatures campaignId={campaignId} characterId={characterId} given={[QUICK]} isGm={false} />);
    expect(screen.getByTestId("sheet-homebrew-features")).toHaveTextContent("Quick Feet · Homebrew · in place of Nimble: Light on your feet.");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the feature effects panel", () => {
  const panel = (over: object = {}) => {
    const onSave = vi.fn<(text: string) => Promise<boolean>>(async () => true);
    render(<FeatureEffectsPanel text={undefined} featureId={QUICK} builtIn={undefined} replacing={false} readOnly={false} busy={false} onSave={onSave} {...over} />);
    return onSave;
  };

  it("starts a new effect from a starting point and saves a valid entry that names the feature", async () => {
    const onSave = panel();
    fireEvent.change(screen.getByLabelText("Start from"), { target: { value: "passive" } });
    fireEvent.click(screen.getByRole("button", { name: "Add effects" }));
    fireEvent.click(screen.getByRole("button", { name: "Save effects" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const text = onSave.mock.calls[0]![0];
    expect(JSON.parse(text)).toMatchObject({ featureId: QUICK, source: "ancestry", owner: "homebrew", uses: [{ id: "passive" }] });
    expect(validateEffect("feature", text, 1).ok).toBe(true);
  });

  it("a replaced built-in feature says its code runs until steps of its own are saved", () => {
    panel({ featureId: "class:bard:rally", builtIn: "Rally", replacing: true });
    expect(screen.getByTestId("homebrew-built-in")).toHaveTextContent("Rally runs on built-in code.");
  });
});
