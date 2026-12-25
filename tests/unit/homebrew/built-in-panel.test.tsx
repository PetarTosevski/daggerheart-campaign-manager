// Plan solid-website SW5 (TASK-HB17 "Out-of-owns" item 3): with a built-in feature switched off by the campaign's copy
// (its own steps), the features panel and the Lunar Phases section offer nothing for it; a text-only copy, or no
// homebrew, changes nothing; held state still shows and ends. Convex is mocked; the overlay comes through
// HomebrewProvider. docs/tasks/TASK-SW5.md.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HOMEBREW_SCHEMA_VERSION, type HomebrewContent, type HomebrewFeatureRow } from "@/lib/homebrew/types";
import { featureEffect } from "@/lib/srd/feature-effects";

import type { CharacterView } from "../../../convex/characters";
import type { Id } from "../../../convex/_generated/dataModel";

let content: HomebrewContent = { cards: [], features: [], items: [] };

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useQueries: (request: Record<string, unknown>) => ("content" in request ? { content } : {}),
  useMutation: () => Object.assign(async () => null, { withOptimisticUpdate: () => async () => null }),
}));

const { FeaturesPanel, HopeFeatureSlot } = await import("@/components/party/features");
const { LunarPhasesSlot } = await import("@/components/party/lunar");
const { HomebrewProvider } = await import("@/components/homebrew/provider");

type Sheet = CharacterView["sheet"];
type Steps = "none" | "book" | "own";

/** A replacing copy of built-in `basedOn`: `own` gives it new steps, `book` keeps the book's (a text-only edit). */
function copyOf(basedOn: string, steps: "book" | "own"): HomebrewFeatureRow {
  const book = featureEffect(basedOn)!;
  const own = { ...book, uses: [{ id: "main", name: "Homebrew", activation: { kind: "action" }, steps: [{ kind: "gainHope", to: "self", amount: { kind: "fixed", value: 1 } }] }] };
  return {
    key: basedOn.replace(/[^a-z]+/g, "-"),
    mode: "replace",
    basedOn,
    source: basedOn.split(":")[0] as HomebrewFeatureRow["source"],
    name: "Homebrew",
    text: "Homebrew words.",
    schemaVersion: HOMEBREW_SCHEMA_VERSION,
    version: 2,
    effects: JSON.stringify(steps === "book" ? book : own),
  };
}

function view(basedOn: string, steps: Steps, sheet: Partial<Sheet>) {
  content = { cards: [], features: steps === "none" ? [] : [copyOf(basedOn, steps)], items: [] };
  const character = {
    _id: "c1" as Id<"characters">,
    ownerId: "u1" as Id<"users">,
    status: "active",
    portraitUrl: null,
    canEdit: true,
    mine: true,
    updatedAt: 0,
    sheet: {
      name: "Mira",
      pronouns: "",
      description: "",
      level: 7,
      classId: "bard",
      subclassId: "troubadour",
      subclassRank: "mastery",
      ancestry: { kind: "single", id: "elf" },
      communityId: "loreborne",
      traits: { agility: 0, strength: -1, finesse: 1, instinct: 2, presence: 1, knowledge: 0 },
      traitMarks: {},
      evasion: 10,
      hpMax: 6,
      hp: 0,
      stressMax: 6,
      stress: 0,
      hope: 5,
      scars: 0,
      armorMarked: 0,
      proficiency: 3,
      primaryWeaponId: "dagger",
      armorId: "gambeson-armor",
      inventory: [],
      gold: { handfuls: 1, bags: 0, chest: false },
      experiences: [],
      domainCards: { owned: [], loadout: [] },
      background: [],
      connections: [],
      notes: "",
      ...sheet,
    } as Sheet,
  } as CharacterView;
  const props = { campaignId: "k1" as Id<"campaigns">, character, canEdit: true, isGm: false, hopeAndFear: true };
  render(
    <HomebrewProvider campaignId={props.campaignId} hasHomebrew={steps !== "none"}>
      <HopeFeatureSlot {...props} />
      <FeaturesPanel {...props} />
      <LunarPhasesSlot {...props} />
    </HomebrewProvider>,
  );
}

const useButton = (name: string) => screen.queryByRole("button", { name: new RegExp(`Use ${name}( · .*)?$`) });

afterEach(cleanup);

describe("built-in features the campaign switched off (HB17)", () => {
  it.each<[string, string, string, string]>([
    ["class:bard:rally", "bard", "troubadour", "Rally"],
    ["hope:rogue", "rogue", "nightwalker", "Rogue.s Dodge"],
    ["class:guardian:unstoppable", "guardian", "stalwart", "Unstoppable"],
  ])("%s: no Use button with steps of its own; unchanged for a text-only copy and without homebrew", (id, classId, subclassId, name) => {
    view(id, "none", { classId, subclassId });
    expect(useButton(name)).toBeInTheDocument();
    cleanup();
    view(id, "book", { classId, subclassId });
    expect(useButton(name)).toBeInTheDocument();
    cleanup();
    view(id, "own", { classId, subclassId });
    expect(useButton(name)).toBeNull();
  });

  it("only the switched-off feature goes: the class's Hope feature stays, and a held Rally Die can still be spent", () => {
    view("class:bard:rally", "own", { heldDice: [{ id: "d1", kind: "rally", sides: 6 }] } as Partial<Sheet>);
    expect(useButton("Rally")).toBeNull();
    expect(useButton("Make a Scene")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Held dice" })).toHaveTextContent("Rally d6");
    expect(screen.getByRole("group", { name: /Rally Die/ })).toBeInTheDocument();
  });

  it("the Hope box keeps a switched-off feature's active effect, with its End button", () => {
    view("hope:rogue", "own", { classId: "rogue", subclassId: "nightwalker", effects: [{ id: "e1", source: "Rogue's Dodge", text: "+2 Evasion", until: "hit" }] } as Partial<Sheet>);
    expect(useButton("Rogue.s Dodge")).toBeNull();
    expect(screen.getByRole("button", { name: "End Rogue's Dodge" })).toBeInTheDocument();
  });

  it("Lunar Phases: no section, no bump and no moon chip with steps of its own; both without homebrew or for a text-only copy", () => {
    const moon = { classId: "witch", subclassId: "moon", sessionFeatures: { moonDie: 3 } } as Partial<Sheet>;
    for (const steps of ["none", "book"] as const) {
      view("subclass:moon:lunar-phases", steps, moon);
      expect(screen.getByTestId("lunar-phases")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Spend a Hope: \+1 to the moon die/ })).toBeInTheDocument();
      expect(screen.getByText("Moon die 3: Waxing")).toBeInTheDocument();
      cleanup();
    }
    view("subclass:moon:lunar-phases", "own", moon);
    expect(screen.queryByTestId("lunar-phases")).toBeNull();
    expect(screen.queryByRole("button", { name: /moon die/ })).toBeNull();
    expect(screen.queryByText(/Moon die 3/)).toBeNull();
  });
});
