import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CharacterView } from "../../convex/characters";
import type { Id } from "../../convex/_generated/dataModel";
import type { HitView } from "../../src/lib/combat-map/reactions";

// dcm-zh1h: an attack that waits for the player shows on every page of the character sheet, not only on the first.

let canEdit = true;
let pending: HitView[] = [];
const functionName = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);

function character(): CharacterView {
  return {
    _id: "c1" as Id<"characters">,
    ownerId: "u1" as Id<"users">,
    status: "active",
    portraitUrl: null,
    canEdit,
    mine: canEdit,
    updatedAt: 0,
    sheet: {
      name: "Mira",
      pronouns: "",
      description: "",
      level: 1,
      classId: "bard",
      subclassId: "troubadour",
      ancestry: { kind: "single", id: "elf" },
      communityId: "loreborne",
      traits: { agility: 0, strength: -1, finesse: 1, instinct: 0, presence: 2, knowledge: 1 },
      traitMarks: {},
      evasion: 10,
      hpMax: 5,
      hp: 1,
      stressMax: 6,
      stress: 0,
      hope: 2,
      scars: 0,
      armorMarked: 0,
      proficiency: 1,
      primaryWeaponId: "rapier",
      armorId: "gambeson-armor",
      inventory: [],
      gold: { handfuls: 1, bags: 0, chest: false },
      experiences: [],
      domainCards: { owned: ["deft-deceiver"], loadout: ["deft-deceiver"] },
      background: [],
      connections: [],
      notes: "",
      levelUpPending: false,
    } as unknown as CharacterView["sheet"],
  };
}

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    const name = functionName(ref);
    if (name === "charactersReads:get") return character();
    if (name === "charactersReads:listByCampaign") return [character()];
    if (name === "adversaryActionsReads:pending") return pending;
    return undefined;
  },
  useMutation: () => {
    const run = async () => null;
    return Object.assign(run, { withOptimisticUpdate: () => run });
  },
}));

vi.mock("@/app/(gm)/campaigns/[campaignId]/campaign-shell", () => ({
  useCampaign: () => ({ _id: "k1", frameId: "witherwild", options: { hopeAndFear: false } }),
}));

const { CharacterSheetView } = await import("@/app/(gm)/campaigns/[campaignId]/party/[characterId]/sheet");

const hit: HitView = {
  requestId: "req-1" as Id<"combatRequests">,
  attackerLabel: "Bandit",
  targetCharacterId: "c1" as Id<"characters">,
  targetName: "Mira",
  awaiting: true,
  cardIds: [],
  createdAt: 1,
  role: "target",
  damage: 14,
  severity: "major",
  direct: false,
  maxSlots: 1,
  armorPreview: [
    { slots: 0, severity: "major", hp: 2 },
    { slots: 1, severity: "minor", hp: 1 },
  ],
};

const prompt = () => screen.queryAllByLabelText("Incoming hit: Bandit hit Mira", { selector: "section" });
const open = (tab: string) => fireEvent.click(screen.getByText(tab, { selector: "[role=tab]" }));

describe("an incoming hit on the character sheet", () => {
  beforeEach(() => {
    canEdit = true;
    pending = [hit];
  });

  it("shows once, outside the page panels, on every page", () => {
    render(<CharacterSheetView characterId="c1" />);
    for (const tab of ["Character Sheet", "Story & Advancement", "Domains", "Character Sheet"]) {
      open(tab);
      expect(prompt(), tab).toHaveLength(1);
      expect(prompt()[0]!.closest("[role=tabpanel]"), tab).toBeNull();
    }
  });

  it("appears while the player is on Domains", () => {
    pending = [];
    const { rerender } = render(<CharacterSheetView characterId="c1" />);
    open("Domains");
    expect(prompt()).toHaveLength(0);
    pending = [hit];
    rerender(<CharacterSheetView characterId="c1" />);
    expect(prompt()).toHaveLength(1);
  });

  it("stays hidden from a viewer who can't edit the sheet", () => {
    canEdit = false;
    render(<CharacterSheetView characterId="c1" />);
    open("Domains");
    expect(prompt()).toHaveLength(0);
  });
});
