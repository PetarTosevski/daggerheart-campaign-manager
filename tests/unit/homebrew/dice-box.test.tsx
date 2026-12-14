// Plan homebrew HB18: the dice box reads the campaign's version. It lists a homebrew weapon's damage (a beside weapon and
// a replacing copy of a book weapon) and offers a homebrew feature's situational Hope Die on a Presence Roll. Convex is
// mocked; the overlay comes through HomebrewProvider. docs/tasks/TASK-HB18.md.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { campaignDieMods } from "@/components/party/dice/situations";
import { buildOverlay, NO_HOMEBREW } from "@/lib/homebrew/overlay";
import { HOMEBREW_SCHEMA_VERSION, type HomebrewContent, type HomebrewFeatureRow, type HomebrewWeaponRow } from "@/lib/homebrew/types";

import type { CharacterView } from "../../../convex/characters";
import type { Id } from "../../../convex/_generated/dataModel";

const base = { schemaVersion: HOMEBREW_SCHEMA_VERSION, version: 1 } as const;
const functionName = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);

const situation = "This Presence Roll is made by moonlight";
const label = "Moon Song: d20 Hope Die by moonlight";
const song: HomebrewFeatureRow = {
  ...base,
  key: "moon-song",
  mode: "beside",
  source: "ancestry",
  name: "Moon Song",
  text: "By moonlight, roll a d20 as your Hope Die.",
  effects: JSON.stringify({ featureId: "ancestry:homebrew:moon-song", uses: [{ steps: [{ kind: "effect", label, mods: [{ kind: "dualityDie", die: "hope", sides: 20, situation }] }] }] }),
};
const weapon = (over: Partial<HomebrewWeaponRow>): HomebrewWeaponRow => ({
  ...base,
  key: "w",
  mode: "beside",
  kind: "weapon",
  name: "W",
  slot: "primary",
  category: "physical",
  tier: 1,
  trait: "strength",
  range: "Melee",
  damage: "d8 phy",
  damageType: "physical",
  burden: "one-handed",
  feature: null,
  ...over,
});
const content: HomebrewContent = {
  cards: [],
  features: [song],
  items: [weapon({ key: "star-axe", name: "Star Axe", damage: "d12+3 phy" }), weapon({ key: "keen-dagger", mode: "replace", basedOn: "dagger", name: "Keen Dagger", damage: "d10+1 phy" })],
};

const queries: Record<string, unknown> = {
  "campaigns:fear": 0,
  "characterExtras:get": null,
  "rolls:pendingChoices": { slayer: null, tagTeam: null },
};

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : queries[functionName(ref)]),
  useQueries: (request: Record<string, unknown>) => ("content" in request ? { content } : {}),
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: () => undefined }),
  useMutation: () => Object.assign(async () => null, { withOptimisticUpdate: () => async () => null }),
}));
vi.mock("@/components/party/dice/dice3d", () => ({ play3d: async () => false }));
vi.mock("@/components/party/dice/sound", () => ({ playRollSound: () => undefined }));

const { DiceBox } = await import("@/components/party/dice/dice-box");
const { HomebrewProvider } = await import("@/components/homebrew/provider");

type Sheet = CharacterView["sheet"];

function character(sheet: Partial<Sheet>): CharacterView {
  return {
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
      level: 1,
      classId: "guardian",
      subclassId: "stalwart",
      ancestry: { kind: "single", id: "dwarf" },
      communityId: "ridgeborne",
      traits: { agility: 0, strength: 2, finesse: 1, instinct: 0, presence: 1, knowledge: -1 },
      traitMarks: {},
      evasion: 9,
      hpMax: 7,
      hp: 0,
      stressMax: 6,
      stress: 0,
      hope: 2,
      scars: 0,
      armorMarked: 0,
      proficiency: 2,
      primaryWeaponId: "hb-star-axe",
      secondaryWeaponId: "dagger",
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
  };
}

function view(sheet: Partial<Sheet> = {}, hasHomebrew = true) {
  render(
    <HomebrewProvider campaignId={"k1" as Id<"campaigns">} hasHomebrew={hasHomebrew}>
      <DiceBox campaignId={"k1" as Id<"campaigns">} character={character(sheet)} hopeAndFear />
    </HomebrewProvider>,
  );
  return screen.getByRole("region", { name: "Dice" });
}

describe("dice box with homebrew (HB18)", () => {
  it("lists a homebrew weapon's damage and a replaced weapon's campaign damage, marked Homebrew", () => {
    const box = view();
    fireEvent.click(within(box).getByText("Damage", { exact: true }));
    // Proficiency 2: two of the weapon's dice.
    expect(within(box).getByRole("option", { name: "Primary: Star Axe · Homebrew (2d12+3)" })).toBeInTheDocument();
    expect(within(box).getByRole("option", { name: "Secondary: Keen Dagger · Homebrew (2d10+1)" })).toBeInTheDocument();
  });

  it("without homebrew the book's weapon is listed", () => {
    const box = view({ primaryWeaponId: "dagger", secondaryWeaponId: undefined }, false);
    fireEvent.click(within(box).getByText("Damage", { exact: true }));
    expect(within(box).getByRole("option", { name: /^Primary: Dagger \(2d8/ })).toBeInTheDocument();
  });

  it("offers a homebrew feature's situation on a Presence Roll", () => {
    const box = view({ effects: [{ id: "feat:moon:1", text: label }] } as Partial<Sheet>);
    expect(within(box).queryByTestId("dice-situations")).toBeNull();
    fireEvent.change(within(box).getByRole("combobox", { name: "Trait" }), { target: { value: "presence" } });
    expect(within(box).getByTestId("dice-situations")).toHaveTextContent(`use ${label} (d20 Hope Die)`);
  });

  it("campaignDieMods reads the campaign's effects first, then the SRD tables", () => {
    const lookup = campaignDieMods(buildOverlay(content));
    expect(lookup(label)).toEqual([{ kind: "dualityDie", die: "hope", sides: 20, situation }]);
    expect(campaignDieMods(NO_HOMEBREW)(label)).toEqual([]);
  });
});
