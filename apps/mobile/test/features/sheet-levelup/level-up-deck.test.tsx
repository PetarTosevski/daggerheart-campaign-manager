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

// dcm-znjd: the phone level-up's Domain card step lists the cards the character may take at the new level from its
// domains (and a multiclass domain picked this level), as the website's Domain Deck in level-up mode.

beforeEach(() => {
  resetMotionTest();
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
  }
});

/** A level 4 Warrior (Blade and Bone) owning Get Back Up, with a pending level-up to 5 (tier 3). */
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
    domainCards: { owned: ["get-back-up"], loadout: ["get-back-up"] },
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
    queries: { [fn(api.ruleSettings.get)]: ruleSettingsRecord({ domainCardLevels: "book" }) },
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

type Screen = Awaited<ReturnType<typeof open>>;

const choose = (name: string) => ({ name: `Choose ${name} for level 5` });

async function toDeck(screen: Screen) {
  await fireEvent.press(screen.getByText(/Domain card$/));
}

test("the step lists the reachable cards of the character's domains; owned and too-high cards are absent", async () => {
  const screen = await open();
  await toDeck(screen);
  // Blade and Bone up to level 5.
  for (const name of ["Whirlwind", "Not Good Enough", "Reckless", "Scramble", "Deadly Focus", "Vitality", "Untouchable", "Ferocity", "Signature Move"]) {
    expect(screen.getByRole("button", choose(name))).toBeTruthy();
  }
  // Owned.
  expect(screen.queryByRole("button", choose("Get Back Up"))).toBeNull();
  // Above level 5.
  expect(screen.queryByRole("button", choose("Battle-Hardened"))).toBeNull();
  expect(screen.queryByRole("button", choose("Rapid Riposte"))).toBeNull();
  // Not of the character's domains.
  expect(screen.queryByRole("button", choose("Book of Ava"))).toBeNull();
  expect(screen.getByText("Level 5: choose 1 domain card below.")).toBeTruthy();

  // The domain filter narrows the list.
  await fireEvent.press(screen.getByRole("button", { name: "Show Bone" }));
  expect(screen.getByRole("button", choose("Untouchable"))).toBeTruthy();
  expect(screen.queryByRole("button", choose("Whirlwind"))).toBeNull();
});

test("with a multiclass domain picked this level, its cards within half the level appear", async () => {
  const screen = await open();
  await toDeck(screen);
  expect(screen.queryByRole("button", choose("Book of Ava"))).toBeNull();

  await fireEvent.press(screen.getByText(/Advancements/));
  await fireEvent.press(screen.getByLabelText("Tier 3: Multiclass (both picks) for level 5"));
  await fireEvent.press(screen.getByRole("button", { name: "Class: Wizard" }));
  await fireEvent.press(screen.getByRole("button", { name: "Domain: Codex" }));
  await toDeck(screen);
  // Codex reach at level 5 is 3 (half the level, rounded up; CB 110).
  for (const name of ["Book of Ava", "Book of Sitil", "Book of Korvax"]) expect(screen.getByRole("button", choose(name))).toBeTruthy();
  expect(screen.queryByRole("button", choose("Book of Exota"))).toBeNull();
  expect(screen.queryByRole("button", choose("Teleport"))).toBeNull();
  expect(screen.getByRole("button", { name: "Show Codex" })).toBeTruthy();
});

test("the picked card goes into levelUp.apply; undo clears it", async () => {
  const calls: unknown[] = [];
  const screen = await open(calls);
  await fireEvent.changeText(screen.getByLabelText("New Experience name"), "Gate Watcher");
  await fireEvent.press(screen.getByText(/Advancements/));
  await fireEvent.press(screen.getByLabelText("Tier 3: +1 Evasion for level 5"));
  await fireEvent.press(screen.getByLabelText("Tier 3: +1 Hit Point slot for level 5"));
  await toDeck(screen);
  await fireEvent.press(screen.getByRole("button", choose("Vitality")));
  await toDeck(screen);
  expect(screen.getByText("Chosen for level 5")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Undo choice of Vitality" }));
  expect(screen.getByText("Level 5: choose 1 domain card below.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", choose("Deadly Focus")));
  await fireEvent.press(screen.getByText(/Finish$/));
  await fireEvent.press(screen.getByRole("button", { name: "Finish level-up" }));
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ characterId: "char-1", choice: { cardId: "deadly-focus" } });
});

test("an Extra domain card advancement takes the second chosen card as its target", async () => {
  const calls: unknown[] = [];
  const screen = await open(calls);
  await fireEvent.changeText(screen.getByLabelText("New Experience name"), "Gate Watcher");
  await fireEvent.press(screen.getByText(/Advancements/));
  await fireEvent.press(screen.getByLabelText("Tier 3: Extra domain card for level 5"));
  await fireEvent.press(screen.getByLabelText("Tier 3: +1 Evasion for level 5"));
  await toDeck(screen);
  expect(screen.getByText("Level 5: choose 2 domain cards below.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", choose("Whirlwind")));
  await toDeck(screen);
  await fireEvent.press(screen.getByRole("button", choose("Vitality")));
  await fireEvent.press(screen.getByText(/Finish$/));
  await fireEvent.press(screen.getByRole("button", { name: "Finish level-up" }));
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    choice: {
      cardId: "whirlwind",
      picks: [
        { option: "domainCard", tier: 3, targets: ["vitality"] },
        { option: "evasion", tier: 3 },
      ],
    },
  });
});
