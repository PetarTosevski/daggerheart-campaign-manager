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

// dcm-ku7m: tapping a ticked advancement box unticks that box's pick, as on the website.

beforeEach(() => {
  resetMotionTest();
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
  }
});

/** A level 4 Warrior with a pending level-up to 5 (tier 3: Multiclass opens, trait marks are cleared). */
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

const props = { campaignId: "campaign-1", isGm: false, hopeAndFear: true, character: warrior(), canEdit: true };

async function open(calls: unknown[] = []) {
  const screen = await renderAsPlayer(<LevelUpSlot {...props} />, {
    queries: { [fn(api.ruleSettings.get)]: ruleSettingsRecord({ multiclassSpellcast: "book" }) },
    mutations: {
      [fn(api.levelUp.apply)]: (args) => {
        calls.push(args);
        return { level: 5 };
      },
    },
  });
  await fireEvent.press(screen.getByRole("button", { name: "Level up to 5" }));
  return screen;
}

const EVASION = "Tier 3: +1 Evasion for level 5";
const MULTICLASS = "Tier 3: Multiclass (both picks) for level 5";

test("tapping a ticked advancement again unticks it", async () => {
  const screen = await open();
  expect(screen.getByLabelText(EVASION)).toHaveProp("accessibilityState", { checked: false, disabled: false });
  await fireEvent.press(screen.getByLabelText(EVASION));
  expect(screen.getByLabelText(EVASION)).toHaveProp("accessibilityState", { checked: true, disabled: false });
  expect(screen.getByText(/Level 5: 1 \/ 2 picks/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(EVASION));
  expect(screen.getByLabelText(EVASION)).toHaveProp("accessibilityState", { checked: false, disabled: false });
  expect(screen.getByText(/Level 5: 0 \/ 2 picks/)).toBeTruthy();
});

test("unticking Multiclass drops the pick and its picker; the finish sends no multiclass, as on the web", async () => {
  const calls: unknown[] = [];
  const screen = await open(calls);
  await fireEvent.press(screen.getByLabelText(MULTICLASS));
  // Both picks are used, so another option can't be ticked.
  expect(screen.getByLabelText(EVASION)).toHaveProp("accessibilityState", { checked: false, disabled: true });
  await fireEvent.press(screen.getByRole("button", { name: "Class: Wizard" }));
  await fireEvent.press(screen.getByRole("button", { name: "Domain: Codex" }));
  await fireEvent.press(screen.getByRole("button", { name: "Foundation card: School of Knowledge" }));

  await fireEvent.press(screen.getByLabelText(MULTICLASS));
  expect(screen.getByLabelText(MULTICLASS)).toHaveProp("accessibilityState", { checked: false, disabled: false });
  expect(screen.queryByLabelText("Multiclass for level 5")).toBeNull();
  expect(screen.getByText(/Level 5: 0 \/ 2 picks/)).toBeTruthy();

  // The web keeps the class choice in the draft, so ticking Multiclass again shows it.
  await fireEvent.press(screen.getByLabelText(MULTICLASS));
  expect(screen.getByRole("button", { name: "Class: Wizard, chosen" })).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(MULTICLASS));

  await fireEvent.press(screen.getByLabelText(EVASION));
  await fireEvent.press(screen.getByLabelText("Tier 3: +1 Hit Point slot for level 5"));
  await fireEvent.press(screen.getByText(/1\. New Experience$/));
  await fireEvent.changeText(screen.getByLabelText("New Experience name"), "Arcane Study");
  await fireEvent.press(screen.getByText(/Domain card$/));
  await fireEvent.press(screen.getByRole("button", { name: "Choose Get Back Up for level 5" }));
  await fireEvent.press(screen.getByText(/Finish$/));
  await fireEvent.press(screen.getByRole("button", { name: "Finish level-up" }));
  expect(calls).toHaveLength(1);
  const choice = (calls[0] as { choice: { picks: unknown[]; multiclass?: unknown } }).choice;
  expect(choice.picks).toEqual([
    { option: "evasion", tier: 3 },
    { option: "hp", tier: 3 },
  ]);
  expect(choice.multiclass).toBeUndefined();
});

test("an option taken twice unticks the tapped box's pick, with its chosen traits", async () => {
  const screen = await open();
  const first = "Tier 3: +1 to two unmarked traits for level 5";
  const second = `${first} (second pick)`;
  expect(screen.getByLabelText("Tier 3: +1 to two unmarked traits (2)")).toHaveProp("accessibilityState", { checked: false, disabled: true });
  await fireEvent.press(screen.getByLabelText(first));
  await fireEvent.press(screen.getAllByRole("button", { name: "Agility" })[0]);
  await fireEvent.press(screen.getAllByRole("button", { name: "Strength" })[0]);
  await fireEvent.press(screen.getByLabelText(second));
  expect(screen.getAllByText("Pick two unmarked traits.")).toHaveLength(2);
  await fireEvent.press(screen.getAllByRole("button", { name: "Finesse" }).at(-1)!);
  await fireEvent.press(screen.getAllByRole("button", { name: "Instinct" }).at(-1)!);
  expect(screen.getByText(/Level 5: 2 \/ 2 picks/)).toBeTruthy();

  await fireEvent.press(screen.getByLabelText(first));
  expect(screen.getAllByText("Pick two unmarked traits.")).toHaveLength(1);
  expect(screen.getByText(/Level 5: 1 \/ 2 picks/)).toBeTruthy();
  // The second pick (Finesse, Instinct) is the one left; it now sits in the first box.
  expect(screen.getByText("Finesse")).toBeTruthy();
  expect(screen.getByText("Instinct")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Agility" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Strength" })).toBeTruthy();
  expect(screen.getByLabelText(first)).toHaveProp("accessibilityState", { checked: true, disabled: false });
  expect(screen.getByLabelText(second)).toHaveProp("accessibilityState", { checked: false, disabled: false });
});
