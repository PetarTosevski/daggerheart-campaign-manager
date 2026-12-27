// Dice follow-ups (plan followups-5 F8): the GM roll form folds away, stored on the account (dcm-bxp.34, config U6e), the
// damage result names the automatic Waxing Moon +2 (dcm-bxp.66), and the Tag Team partner who picks the roll sees
// the confirmation (dcm-bxp.67).
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CharacterView } from "../../convex/characters";
import type { Id } from "../../convex/_generated/dataModel";
import type { RollRecord } from "@/lib/domain/duality";
import { UI_STATE_DEFAULTS } from "@/lib/config/preferences";

const calls: { name: string; args: unknown }[] = [];
const results: Record<string, unknown> = {};
const functionName = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);

const queries: Record<string, unknown> = {
  "campaigns:fear": 2,
  "characterExtras:get": null,
  "rolls:pendingChoices": { slayer: null, tagTeam: null },
};

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : queries[functionName(ref)]),
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: () => undefined }),
  useMutation: (ref: unknown) => {
    const name = functionName(ref);
    const run = async (args: unknown) => {
      calls.push({ name, args });
      return results[name] ?? null;
    };
    return Object.assign(run, { withOptimisticUpdate: () => run });
  },
}));
vi.mock("@/components/party/dice/dice3d", () => ({ play3d: async () => false }));
vi.mock("@/components/party/dice/sound", () => ({ playRollSound: () => undefined }));

const { DiceBox } = await import("@/components/party/dice/dice-box");
const { TagTeam } = await import("@/components/party/dice/tag-team");
const { RollFeedPanel } = await import("@/components/party/dice/roll-feed");

type Sheet = CharacterView["sheet"];

function character(sheet: Partial<Sheet> = {}): CharacterView {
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
      level: 7,
      classId: "witch",
      subclassId: "moon",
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
      hope: 4,
      scars: 0,
      armorMarked: 0,
      proficiency: 1,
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
  };
}

const damage = (values: number[], modifier: number): RollRecord => ({
  kind: "damage",
  dice: values.map((value) => ({ role: "damage" as const, sides: 8, value })),
  modifier,
  total: values.reduce((a, b) => a + b, modifier),
  outcome: "none",
  manual: false,
});

beforeEach(() => {
  calls.length = 0;
  delete queries["uiState:get"];
  for (const k of Object.keys(results)) delete results[k];
  try {
    window.localStorage.clear();
  } catch {
    // jsdom storage is always there; nothing to clear otherwise.
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the optional target picker (dcm-vx5n)", () => {
  it("offers the seen enemies on action rolls, sends the picked one once, and then clears it", async () => {
    queries["combatActionsReads:forRoll"] = [{ tokenId: "t1", name: "Bear" }, { tokenId: "t2", name: "Ogre" }];
    const roll: RollRecord = { kind: "action", dice: [{ role: "hope", sides: 12, value: 8 }, { role: "fear", sides: 12, value: 5 }], modifier: 0, total: 13, outcome: "successHope", manual: false };
    results["rolls:actionRoll"] = { entryId: "e1", roll, prompts: [] };
    try {
      render(<DiceBox campaignId={"k1" as Id<"campaigns">} character={character()} hopeAndFear />);
      const box = screen.getByRole("region", { name: "Dice" });
      // Nothing is read until Roll options opens.
      expect(within(box).queryByTestId("dice-targets")).toBeNull();
      const details = within(box).getByText("Roll options").closest("details")!;
      await act(async () => {
        details.open = true;
        fireEvent(details, new Event("toggle"));
      });
      const targets = within(box).getByRole("group", { name: "Rolling at (optional)" });
      fireEvent.click(within(targets).getByRole("checkbox", { name: "Ogre" }));
      await act(async () => void fireEvent.click(within(box).getByRole("button", { name: "Roll Hope & Fear" })));
      expect(calls.filter((c) => c.name === "rolls:actionRoll").map((c) => (c.args as { targetTokenIds?: string[] }).targetTokenIds)).toEqual([["t2"]]);
      expect(within(targets).getByRole("checkbox", { name: "Ogre" })).not.toBeChecked();
      fireEvent.click(within(box).getByText("Reaction", { exact: true }));
      expect(within(box).queryByTestId("dice-targets")).toBeNull();
    } finally {
      delete queries["combatActionsReads:forRoll"];
    }
  });
});

describe("dice pills and Roll options (dcm-bxp.40)", () => {
  it("names the pills 'Roll Hope & Fear' and 'Roll damage', and Roll options starts closed", () => {
    render(<DiceBox campaignId={"k1" as Id<"campaigns">} character={character()} hopeAndFear />);
    const box = screen.getByRole("region", { name: "Dice" });
    expect(within(box).getByRole("button", { name: "Roll Hope & Fear" })).toBeInTheDocument();
    expect(within(box).getByText("Roll options").closest("details")).not.toHaveAttribute("open");
    fireEvent.click(within(box).getByText("Damage", { exact: true }));
    expect(within(box).getByRole("button", { name: "Roll damage" })).toBeInTheDocument();
    expect(within(box).queryByRole("button", { name: "Roll Hope & Fear" })).toBeNull();
  });

  it("opens Roll options when a Tag Team Roll waits for this character's pick", () => {
    const roll = damage([5], 3);
    queries["rolls:pendingChoices"] = { slayer: null, tagTeam: { entryId: "e1", rolls: [{ characterId: "c1", entryId: "e1", roll, name: "Mira" }] } };
    try {
      render(<DiceBox campaignId={"k1" as Id<"campaigns">} character={character()} hopeAndFear />);
      const box = screen.getByRole("region", { name: "Dice" });
      expect(within(box).getByText("Roll options").closest("details")).toHaveAttribute("open");
    } finally {
      queries["rolls:pendingChoices"] = { slayer: null, tagTeam: null };
    }
  });
});

describe("damage result under a Waxing moon (dcm-bxp.66)", () => {
  async function rollDamage(sheet: Partial<Sheet>) {
    results["rolls:damageRoll"] = { entryId: "e1", roll: damage([5], 3) };
    render(<DiceBox campaignId={"k1" as Id<"campaigns">} character={character(sheet)} hopeAndFear />);
    const box = screen.getByRole("region", { name: "Dice" });
    fireEvent.click(within(box).getByText("Damage", { exact: true }));
    await act(async () => {
      fireEvent.click(within(box).getByRole("button", { name: "Roll damage" }));
    });
    return box;
  }

  it("names the automatic +2 in the result line and lists it under Roll options", async () => {
    const box = await rollDamage({ sessionFeatures: { moonDie: 2 } });
    expect(within(box).getByText("Waxing Moon +2 (always)")).toBeInTheDocument();
    const last = within(box).getByTestId("last-roll");
    expect(last).toHaveTextContent("Primary: Dagger (1d8+1) · Waxing Moon +2 (5 + 3)");
    expect(calls.find((c) => c.name === "rolls:damageRoll")?.args).toMatchObject({ options: [] });
  });

  it("says nothing about the moon in any other phase", async () => {
    const box = await rollDamage({ sessionFeatures: { moonDie: 4 } });
    expect(within(box).getByTestId("last-roll")).toHaveTextContent("Primary: Dagger (1d8+1)");
    expect(within(box).getByTestId("last-roll")).not.toHaveTextContent("Waxing");
  });
});

describe("Tag Team partner confirmation (dcm-bxp.67)", () => {
  const roll: RollRecord = {
    kind: "action",
    dice: [
      { role: "hope", sides: 12, value: 4 },
      { role: "fear", sides: 12, value: 9 },
    ],
    modifier: 1,
    total: 14,
    outcome: "successFear",
    manual: false,
  };
  const pending = {
    entryId: "e1" as Id<"actionLog">,
    rolls: [
      { characterId: "c0" as Id<"characters">, entryId: "e1" as Id<"actionLog">, roll, name: "Bryn" },
      { characterId: "c1" as Id<"characters">, entryId: "e2" as Id<"actionLog">, roll, name: "Kai" },
    ],
  };

  it("keeps the 'counts for both' line after the pick in a box whose panel was never opened, until closed", async () => {
    results["rolls:tagTeamApply"] = { fearGained: 1 };
    const kai = character({ name: "Kai" });
    const view = render(<TagTeam campaignId={"k1" as Id<"campaigns">} character={kai} disabled={false} pending={pending} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Use Kai’s roll" }));
    });
    expect(calls.find((c) => c.name === "rolls:tagTeamApply")?.args).toMatchObject({ entryId: "e1", pick: "c1" });
    // The pick lands: rolls.pendingChoices empties.
    view.rerender(<TagTeam campaignId={"k1" as Id<"campaigns">} character={kai} disabled={false} pending={null} />);
    const panel = screen.getByRole("region", { name: "Tag Team Roll" });
    expect(within(panel).getByRole("status")).toHaveTextContent("Kai’s roll counts for both; the GM gains 1 Fear.");
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("region", { name: "Tag Team Roll" })).toBeNull();
    expect(screen.getByRole("button", { name: "Tag Team Roll…" })).toBeInTheDocument();
  });
});

describe("GM roll form collapse (dcm-bxp.34)", () => {
  const panel = () => render(<RollFeedPanel campaignId={"k1" as Id<"campaigns">} isGm />);

  it("is open by default; folding it hides only the form and is stored on the account (config U6e)", () => {
    const first = panel();
    const toggle = screen.getByRole("button", { name: "Secret GM roll" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-controls", "gm-roll-form");
    expect(screen.getByRole("form", { name: "GM roll" })).toHaveAttribute("id", "gm-roll-form");
    fireEvent.click(toggle);
    expect(calls).toContainEqual({ name: "uiState:set", args: { change: { key: "gmRollFormCollapsed", value: true } } });
    first.unmount();

    // The account now says folded: the form is hidden, the feed below stays.
    queries["uiState:get"] = { ...UI_STATE_DEFAULTS, gmRollFormCollapsed: true };
    panel();
    expect(screen.getByRole("button", { name: "Secret GM roll" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("form", { name: "GM roll" })).toBeNull();
    expect(screen.getByText(/No rolls yet/)).toBeInTheDocument();
    calls.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Secret GM roll" }));
    expect(calls).toContainEqual({ name: "uiState:set", args: { change: { key: "gmRollFormCollapsed", value: false } } });
    expect(window.localStorage.getItem("dcm:gm-roll-form-collapsed")).toBeNull();
  });

  it("players never see the form or its toggle", () => {
    render(<RollFeedPanel campaignId={"k1" as Id<"campaigns">} isGm={false} />);
    expect(screen.queryByRole("button", { name: "Secret GM roll" })).toBeNull();
    expect(screen.queryByRole("form", { name: "GM roll" })).toBeNull();
  });
});
