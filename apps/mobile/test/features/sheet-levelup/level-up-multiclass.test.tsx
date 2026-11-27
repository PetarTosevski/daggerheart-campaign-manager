import { webcrypto } from "node:crypto";

import { beforeEach, expect, test } from "@jest/globals";
import { fireEvent } from "@testing-library/react-native";

import { fn, renderAsPlayer } from "../../harness";
import { ruleSettingsRecord } from "../../harness/records";
import { resetMotionTest } from "../../theme/mock-reanimated";
import { api, type Id } from "../../../src/convex";
import { readSheet } from "../../../../../convex/lib/characterSheet";
import { LevelUpSlot } from "../../../src/features/sheet/level-up";
import type { SheetCharacter } from "../../../src/features/sheet/types";

// dcm-p0vw: the phone level-up's multiclass picker (class, domain, foundation card, Spellcast trait), as the website's.

beforeEach(() => {
  resetMotionTest();
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
  }
});

/** A level 4 Warrior (no Spellcast trait) with a pending level-up to 5, where Multiclass opens (tier 3). */
function warrior(): SheetCharacter {
  const sheet = readSheet({
    schemaVersion: 2,
    name: "Mira",
    pronouns: "she/her",
    description: "",
    level: 4,
    classId: "warrior",
    subclassId: "call-of-the-brave",
    ancestry: { kind: "single", id: "human" },
    communityId: "ridgeborne",
    traits: { agility: 2, strength: 1, finesse: 1, instinct: 0, presence: 0, knowledge: -1 },
    traitMarks: {},
    evasion: 11,
    hp: 2,
    hpMax: 6,
    stress: 1,
    stressMax: 6,
    hope: 2,
    scars: 0,
    armorMarked: 0,
    proficiency: 1,
    primaryWeaponId: "broadsword",
    armorId: "leather-armor",
    inventory: [],
    gold: { handfuls: 0, bags: 0, chest: false },
    experiences: [{ id: "exp-1", name: "Watch", value: 2 }],
    domainCards: { owned: [], loadout: [] },
    background: [],
    connections: [],
    notes: "",
    levelUpPending: true,
  });
  return {
    _id: "char-1" as Id<"characters">,
    ownerId: "player-1" as Id<"users">,
    status: "active",
    mine: true,
    canEdit: true,
    portraitUrl: null,
    updatedAt: 1,
    sheet,
  };
}

const props = {
  campaignId: "campaign-1",
  isGm: false,
  hopeAndFear: true,
  character: warrior(),
  canEdit: true,
};

async function openMulticlass(mode: string, calls: unknown[] = []) {
  const screen = await renderAsPlayer(<LevelUpSlot {...props} />, {
    queries: { [fn(api.ruleSettings.get)]: ruleSettingsRecord({ multiclassSpellcast: mode }) },
    mutations: {
      [fn(api.levelUp.apply)]: (args) => {
        calls.push(args);
        return { level: 5 };
      },
    },
  });
  await fireEvent.press(screen.getByRole("button", { name: "Level up to 5" }));
  expect(screen.queryByLabelText("Multiclass for level 5")).toBeNull();
  await fireEvent.press(screen.getByLabelText("Tier 3: Multiclass (both picks) for level 5"));
  expect(screen.getByLabelText("Multiclass for level 5")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Class: Wizard" }));
  await fireEvent.press(screen.getByRole("button", { name: "Domain: Codex" }));
  await fireEvent.press(screen.getByRole("button", { name: "Foundation card: School of Knowledge" }));
  return screen;
}

async function finish(screen: Awaited<ReturnType<typeof openMulticlass>>) {
  await fireEvent.press(screen.getByText(/1\. New Experience$/));
  await fireEvent.changeText(screen.getByLabelText("New Experience name"), "Arcane Study");
  await fireEvent.press(screen.getByText(/Domain card$/));
  await fireEvent.press(screen.getByRole("button", { name: "Choose Get Back Up for level 5" }));
  await fireEvent.press(screen.getByText(/Finish$/));
  await fireEvent.press(screen.getByRole("button", { name: "Finish level-up" }));
}

test("the multiclass picker shows once the Multiclass advancement is ticked; Book fixes the new subclass's trait", async () => {
  const calls: unknown[] = [];
  const screen = await openMulticlass("book", calls);
  expect(screen.getByText("You had no Spellcast trait, so your Spellcast Rolls use School of Knowledge's: Knowledge.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Spellcast trait:/ })).toBeNull();
  await finish(screen);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    characterId: "char-1",
    choice: {
      picks: [{ option: "multiclass", tier: 3 }],
      multiclass: { classId: "wizard", domainId: "codex", subclassId: "school-of-knowledge" },
    },
  });
  expect((calls[0] as { choice: { multiclass: { spellcastTrait?: string } } }).choice.multiclass.spellcastTrait).toBeUndefined();
});

test("Any trait offers all six traits (the new subclass's preselected) and sends the pick", async () => {
  const calls: unknown[] = [];
  const screen = await openMulticlass("anyTrait", calls);
  expect(screen.getByText(/House rule \(not in the books\): you had no Spellcast trait, so you may use any trait\./)).toBeTruthy();
  const traits = screen.getAllByRole("button", { name: /^Spellcast trait:/ });
  expect(traits).toHaveLength(6);
  expect(screen.getByRole("button", { name: "Spellcast trait: Knowledge (School of Knowledge), chosen" })).toBeTruthy();
  expect(screen.queryByText(/halved/)).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Spellcast trait: Strength" }));
  expect(screen.getByRole("button", { name: "Spellcast trait: Strength, chosen" })).toBeTruthy();
  await finish(screen);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    choice: { multiclass: { classId: "wizard", domainId: "codex", subclassId: "school-of-knowledge", spellcastTrait: "strength" } },
  });
});

test("Any trait, halved marks the other traits halved", async () => {
  const screen = await openMulticlass("anyTraitHalved");
  expect(screen.getByText(/A trait other than School of Knowledge's counts half \(rounded down\)\./)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Spellcast trait: Strength (halved)" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Spellcast trait: Knowledge (School of Knowledge), chosen" })).toBeTruthy();
});
