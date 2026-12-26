import { beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent, waitFor } from "@testing-library/react-native";

// First: it mocks reanimated for every screen imported below.
import { resetMotionTest } from "../../theme/mock-reanimated";
import { cardEffect } from "../../../../../src/lib/srd/card-effects";
import type { HitView } from "../../../../../src/lib/combat-map/reactions";
import { buildOverlay } from "../../../../../src/lib/homebrew/overlay";
import { classItemsFor, domainCardOptions, emptyWizard, normalizeWizard } from "../../../../../src/lib/party/wizard-logic";
import { getClass } from "../../../../../src/lib/srd";
import { api } from "../../../src/convex";
import { CombatPlaySlot } from "../../../src/features/combat-map/play";
import { CharacterWizard } from "../../../src/features/party/create/wizard";
import { LevelUpSlot } from "../../../src/features/sheet/level-up";
import { fn, renderAsPlayer } from "../../harness";
import { ruleSettingsRecord } from "../../harness/records";
import { characterForAttack, handCard, okCharacterId, slotProps } from "../combat-play/fixtures";
import { sheetCharacter } from "../party/fixture";

import { armorRow, campaignId, campaignQueries, cardRow, inCampaign, NO_CONTENT, weaponRow } from "./fixture";

// Plan homebrew HB19: the fight, the level-up and the character wizard use the campaign's version.

jest.mock("expo-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => children,
  useRouter: () => ({ replace: jest.fn(), back: jest.fn(), push: jest.fn() }),
}));

jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000002" }));

beforeEach(() => {
  resetMotionTest();
});

const shield = cardRow("mirror-shield", "i-am-your-shield", {
  name: "Mirror Shield",
  domain: "valor",
  text: "Take the hit in their place.",
  effects: JSON.stringify(cardEffect("i-am-your-shield")),
});

test("the hand sends the campaign's use, and the attack and the incoming hit show the campaign's version", async () => {
  const props = slotProps();
  const played: unknown[] = [];
  const attacker = characterForAttack();
  // The server lists the campaign's version of the card: its name and its own use.
  const listed = handCard("bolt-beacon", "Guiding Bolt");
  const hand = { ...listed, uses: [{ ...listed.uses[0], useId: "guide", name: "Guide" }] };
  const hit = {
    requestId: "req-1",
    attackerLabel: "Bandit",
    targetCharacterId: "char-2",
    targetName: "Bram",
    awaiting: true,
    cardIds: ["i-am-your-shield"],
    createdAt: 1,
    role: "ally",
  } as unknown as HitView;
  const screen = await renderAsPlayer(inCampaign(<CombatPlaySlot {...props} />), {
    queries: {
      ...campaignQueries("player", {
        cards: [cardRow("guiding-bolt", "bolt-beacon", { name: "Guiding Bolt", domain: "splendor", type: "spell" }), shield],
        items: [weaponRow("moonblade", { name: "Moonblade" })],
      }),
      [fn(api.combatCardsReads.hand)]: { characterId: okCharacterId(props), loadout: [hand], vault: [] },
      [fn(api.charactersReads.get)]: { ...attacker, sheet: { ...attacker.sheet, primaryWeaponId: "hb-moonblade" } },
      [fn(api.adversaryActionsReads.pending)]: [hit],
      [fn(api.ruleSettings.get)]: ruleSettingsRecord(),
    },
    mutations: {
      [fn(api.combatCards.useCard)]: (args) => {
        played.push(args);
        return undefined;
      },
    },
  });
  await fireEvent.press(screen.getByLabelText("Open combat actions"));
  expect(screen.getByText("Guiding Bolt · Homebrew")).toBeTruthy();
  expect(screen.getByText("Moonblade · Homebrew · 1d10+2 phy")).toBeTruthy();
  expect(screen.getByText("Mirror Shield")).toBeTruthy();
  expect(screen.getByText("Valor 1 · Homebrew")).toBeTruthy();
  expect(screen.getByText("Take the hit in their place.")).toBeTruthy();

  await fireEvent.press(screen.getByLabelText("Use Guiding Bolt"));
  await fireEvent.press(screen.getByTestId("combat-card-target-tok-bandit"));
  await fireEvent.press(screen.getByLabelText("Play Guiding Bolt"));
  expect(played[0]).toMatchObject({ cardId: "bolt-beacon", spell: "guide", targetTokenIds: ["tok-bandit"] });
});

test("the level-up deck offers the campaign's cards, and one of them finishes the level", async () => {
  const applied: unknown[] = [];
  const character = sheetCharacter({ canEdit: true }, { level: 4, levelUpPending: true });
  const screen = await renderAsPlayer(
    inCampaign(<LevelUpSlot campaignId={campaignId} canEdit character={character} hopeAndFear isGm={false} />),
    {
      queries: {
        ...campaignQueries("player", {
          cards: [
            cardRow("bone-song", undefined, { name: "Bone Song", level: 5 }),
            cardRow("calm", "vitality", { name: "Calm", level: 5 }),
            cardRow("lost-song", undefined, { name: "Lost Song", archivedAt: 1 }),
          ],
        }),
        [fn(api.ruleSettings.get)]: ruleSettingsRecord(),
      },
      mutations: {
        [fn(api.levelUp.apply)]: (args) => {
          applied.push(args);
          return { level: 5 };
        },
      },
    },
  );
  await fireEvent.press(screen.getByRole("button", { name: "Level up to 5" }));
  await fireEvent.changeText(screen.getByLabelText("New Experience name"), "Gate Watcher");
  await fireEvent.press(screen.getByText(/Advancements/));
  await fireEvent.press(screen.getByLabelText("Tier 3: +1 Evasion for level 5"));
  await fireEvent.press(screen.getByLabelText("Tier 3: +1 Hit Point slot for level 5"));
  await fireEvent.press(screen.getByText(/Domain card$/));
  expect(screen.getByText("Calm · Homebrew")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Choose Vitality for level 5" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Choose Lost Song for level 5" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Choose Bone Song for level 5" }));
  await fireEvent.press(screen.getByText(/Finish$/));
  expect(screen.getByText("Domain card: Bone Song")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Finish level-up" }));
  expect(applied[0]).toMatchObject({ choice: { cardId: "hb-bone-song" } });
});

test("the wizard waits for the campaign's homebrew, then keeps a restored homebrew pick and offers the campaign's cards", async () => {
  const items = [weaponRow("moonblade", { name: "Moonblade" }), armorRow("thick-leather", "leather-armor", { name: "Thick Leather" })];
  const cards = [cardRow("bone-song", undefined, { name: "Bone Song", domain: "valor" })];
  const opts = { hopeAndFear: true, overlay: buildOverlay({ ...NO_CONTENT, cards, items }) };
  const stored = normalizeWizard(
    {
      ...emptyWizard(),
      step: 5,
      classId: "guardian",
      subclassId: "stalwart",
      ancestryMode: "single",
      ancestryId: "dwarf",
      communityId: "ridgeborne",
      traits: { agility: 1, strength: 2, finesse: -1, instinct: 0, presence: 1, knowledge: 0 },
      name: "Brakka",
      primaryWeaponId: "hb-moonblade",
      armorId: "leather-armor",
      potion: "Minor Health Potion",
      classItem: classItemsFor(getClass("guardian"))[0] ?? "",
      experiences: ["Bodyguard", "Soldier"],
      domainCards: ["hb-bone-song", domainCardOptions("guardian", opts)[0].id],
    },
    opts,
  );
  expect(stored.primaryWeaponId).toBe("hb-moonblade");
  const draft = { [fn(api.drafts.get)]: { schemaVersion: 1, data: JSON.stringify(stored), updatedAt: 0 } };
  const rest = { [fn(api.charactersReads.listByCampaign)]: [], [fn(api.ruleSettings.get)]: ruleSettingsRecord() };

  const waiting = await renderAsPlayer(inCampaign(<CharacterWizard />), { queries: { ...campaignQueries("player", undefined), ...draft, ...rest } });
  expect(waiting.getByRole("progressbar", { name: "Loading character creation" })).toBeTruthy();
  await waiting.unmount();

  const screen = await renderAsPlayer(inCampaign(<CharacterWizard />), { queries: { ...campaignQueries("player", { cards, items }), ...draft, ...rest } });
  await waitFor(() => expect(screen.getByRole("header", { name: "Starting Equipment" })).toBeTruthy());
  expect(screen.getByRole("radio", { name: "Moonblade" }).props.accessibilityState).toMatchObject({ checked: true });
  expect(screen.getByText("Moonblade · Homebrew")).toBeTruthy();
  expect(screen.getByText("Thick Leather · Homebrew")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: /^Step 8: Domain Cards/ }));
  expect(screen.getByText("Bone Song · Homebrew")).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "Choose Bone Song" }).props.accessibilityState).toMatchObject({ checked: true });
});
