import { beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent } from "@testing-library/react-native";

// First: it mocks reanimated for every screen imported below.
import { resetMotionTest } from "../../theme/mock-reanimated";
import { buildOverlay } from "../../../../../src/lib/homebrew/overlay";
import type { HomebrewFeatureRow } from "../../../../../src/lib/homebrew/types";
import { api } from "../../../src/convex";
import { CharacterSheet } from "../../../src/features/sheet";
import { defenseOf, thresholdsOf } from "../../../src/features/sheet/catalog";
import { FeaturesSlot } from "../../../src/features/sheet/features";
import type { SheetCharacter } from "../../../src/features/sheet/types";
import { fn, renderAsPlayer } from "../../harness";
import { convexReturns } from "../../harness/convex-returns";
import { scanGmFunctions } from "../../harness/gm-functions";
import { ruleSettingsRecord } from "../../harness/records";
import { sheetCharacter } from "../party/fixture";

import { armorRow, builtInCopy, campaignId, campaignQueries, cardRow, featureRow, inCampaign, weaponRow } from "./fixture";

// Plan homebrew HB19: the phone's sheet shows and uses the campaign's version of cards, equipment and features.

jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));

beforeEach(() => {
  resetMotionTest();
});

const content = {
  cards: [
    cardRow("stand-fast", "get-back-up", { name: "Stand Fast", recallCost: 3 }),
    cardRow("bone-song", undefined, { name: "Bone Song" }),
    cardRow("lost-song", undefined, { name: "Lost Song", archivedAt: 1 }),
  ],
  features: [featureRow("tide-reader", undefined, { name: "Tide Reader", text: "You read the tides." })],
  items: [
    weaponRow("moonblade", { name: "Moonblade", feature: { name: "Moonlit", text: "It glows at night." } }),
    armorRow("thick-leather", "leather-armor", { name: "Thick Leather" }),
  ],
};

const mira = (sheet: Record<string, unknown> = {}) =>
  sheetCharacter({ canEdit: true }, { primaryWeaponId: "hb-moonblade", homebrewFeatures: ["class:homebrew:tide-reader"], ...sheet });

function sheetQueries(character: SheetCharacter, campaign: Record<string, unknown>) {
  return { ...campaign, [fn(api.charactersReads.get)]: character, [fn(api.ruleSettings.get)]: ruleSettingsRecord() };
}

const open = (character: SheetCharacter, campaign: Record<string, unknown>) =>
  renderAsPlayer(inCampaign(<CharacterSheet characterId="char-1" />), { queries: sheetQueries(character, campaign) });

test("a homebrew weapon, a replaced armor and a granted feature show on a player's sheet, marked Homebrew", async () => {
  const screen = await open(mira({ armorMarked: 1 }), campaignQueries("player", content));
  expect(screen.getByText(/Moonblade · Homebrew, agility, Melee, 1d10\+2 phy/)).toBeTruthy();
  expect(screen.getByText(/Thick Leather · Homebrew, score 5, 7\/15/)).toBeTruthy();
  expect(screen.getByText(/Thick Leather · Homebrew · Major 8 · Severe 16/)).toBeTruthy();
  expect(screen.getByText("Tide Reader · Homebrew")).toBeTruthy();
  expect(screen.getByText("You read the tides.")).toBeTruthy();
  // The equipped homebrew weapon's own feature line.
  expect(screen.getByText("Moonlit · Homebrew")).toBeTruthy();
  // One subscription, and nothing of the GM's.
  expect(screen.client.subscribed.filter((name) => name === fn(api.homebrew.content))).toHaveLength(1);
  const gm = new Set(scanGmFunctions());
  expect(screen.client.subscribed.filter((name) => gm.has(name))).toEqual([]);

  // The dice box rolls the campaign's weapon.
  await fireEvent.press(screen.getByRole("radio", { name: "Damage" }));
  expect(screen.getByText("Primary: Moonblade · Homebrew (1d10+2)")).toBeTruthy();

  // The picker offers the book's list with the copy in its place, and the campaign's own.
  await fireEvent.press(screen.getByRole("button", { name: "Change armor" }));
  expect(screen.getByRole("button", { name: "Thick Leather · Homebrew" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Leather Armor" })).toBeNull();
});

test("a replaced card shows the campaign's name and Recall Cost, and the deck offers the campaign's live cards", async () => {
  const taken: unknown[] = [];
  const screen = await renderAsPlayer(inCampaign(<CharacterSheet characterId="char-1" />), {
    queries: sheetQueries(mira({ domainCards: { owned: ["get-back-up"], loadout: [] } }), campaignQueries("player", content)),
    mutations: {
      [fn(api.characters.takeCard)]: (args) => {
        taken.push(args);
        return null;
      },
    },
  });
  await fireEvent.press(screen.getByRole("tab", { name: "Domains" }));
  expect(screen.getByText("Stand Fast · Homebrew · Vault, 3 Stress")).toBeTruthy();
  expect(screen.queryByText(/Get Back Up/)).toBeNull();
  expect(screen.queryByText(/Lost Song/)).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Take Bone Song · Homebrew" }));
  expect(taken).toEqual([{ characterId: "char-1", cardId: "hb-bone-song" }]);
});

test("without homebrew nothing is subscribed and the book's version shows; while it loads too", async () => {
  const book = await open(sheetCharacter({ canEdit: true }), campaignQueries("player", undefined, false));
  expect(book.client.subscribed).not.toContain(fn(api.homebrew.content));
  expect(book.getByText(/Leather Armor, score 3, 6\/13/)).toBeTruthy();
  expect(book.queryByText(/Homebrew/)).toBeNull();
  await book.unmount();

  const loading = await open(sheetCharacter({ canEdit: true }), campaignQueries("player", undefined));
  expect(loading.client.subscribed).toContain(fn(api.homebrew.content));
  expect(loading.getByText(/Leather Armor, score 3, 6\/13/)).toBeTruthy();
});

test("the content a member receives has no place for adversaries", () => {
  const returns = convexReturns().returns[fn(api.homebrew.content)];
  if (returns?.type !== "object") throw new Error("homebrew.content returns an object");
  expect(Object.keys(returns.value).sort()).toEqual(["cards", "features", "items"]);
});

test("marked Armor Slots above a lowered homebrew Armor Score are clamped on read", () => {
  const { sheet } = mira({ armorMarked: 3, primaryWeaponId: "broadsword" });
  const overlay = buildOverlay({ cards: [], features: [], items: [armorRow("thin", "leather-armor", { baseScore: 2 })] });
  expect(defenseOf(sheet, [], { hopeAndFear: true, ikonis: false, overlay })).toMatchObject({ armorScore: 2, armorMarked: 2 });
  // No homebrew in the scope: the stored number, as before.
  expect(defenseOf(sheet).armorMarked).toBe(3);
});

test("a given feature takes the place of a subclass feature: its name says so and its bonus is gone (HB12b)", async () => {
  // Stalwart's Unwavering: +1 to both thresholds (CB p.38).
  const guardian = (sheet: Record<string, unknown> = {}) => mira({ classId: "guardian", subclassId: "stalwart", primaryWeaponId: "broadsword", armorId: "leather-armor", ...sheet });
  const replaces = { homebrewReplaces: [{ given: "class:homebrew:tide-reader", replaced: "subclass:stalwart:unwavering" }] };
  const scope = (rows: HomebrewFeatureRow[]) => ({ hopeAndFear: true, ikonis: false, overlay: buildOverlay({ cards: [], features: rows, items: [] }) });
  expect(thresholdsOf(guardian().sheet, scope(content.features))).toEqual({ major: 8, severe: 15 });
  expect(thresholdsOf(guardian(replaces).sheet, scope(content.features))).toEqual({ major: 7, severe: 14 });
  // Homebrew switched off (an empty overlay): the replaced feature is back; no overlay at all: the pair as it stands.
  expect(thresholdsOf(guardian(replaces).sheet, scope([]))).toEqual({ major: 8, severe: 15 });
  expect(thresholdsOf(guardian(replaces).sheet)).toEqual({ major: 7, severe: 14 });

  const screen = await features(guardian(replaces), content.features);
  expect(screen.getByText("Tide Reader · Homebrew")).toBeTruthy();
  expect(screen.getByText("Unwavering · Replaced by Tide Reader")).toBeTruthy();
});

function bard(sheet: Record<string, unknown> = {}) {
  return sheetCharacter({ canEdit: true }, { classId: "bard", subclassId: "troubadour", level: 5, ...sheet });
}

function features(character: SheetCharacter, rows: HomebrewFeatureRow[]) {
  return renderAsPlayer(inCampaign(<FeaturesSlot campaignId={campaignId} canEdit character={character} hopeAndFear isGm={false} />), {
    queries: { ...campaignQueries("player", { features: rows }), [fn(api.charactersReads.listByCampaign)]: [] },
  });
}

test("a built-in feature with its own steps loses its button; a text-only copy keeps it with the campaign's words", async () => {
  const book = await features(bard(), []);
  expect(book.getByRole("button", { name: /^Use Rally($| ·)/ })).toBeTruthy();
  await book.unmount();

  const text = await features(bard(), [builtInCopy("class:bard:rally", "War Song", "book")]);
  expect(text.getByRole("button", { name: /^Use War Song/ })).toBeTruthy();
  expect(text.queryByText(/its own steps/)).toBeNull();
  await text.unmount();

  // A Rally Die already held still shows and can be spent.
  const own = await features(bard({ heldDice: [{ id: "d1", kind: "rally", sides: 6, until: "session" }] }), [builtInCopy("class:bard:rally", "War Song", "own")]);
  expect(own.queryByRole("button", { name: /^Use (Rally|War Song)($| ·)/ })).toBeNull();
  expect(own.getByRole("button", { name: /^Use Rally Die: clear Stress/ })).toBeTruthy();
  expect(own.getByText("Rally d6")).toBeTruthy();
  expect(own.getByText("War Song · Homebrew")).toBeTruthy();
  expect(own.getByText("This campaign gave it its own steps: use it from the Combat Map on the website.")).toBeTruthy();
});

test("Lunar Phases with its own steps hides the moon section and its chip", async () => {
  const witch = sheetCharacter(
    { canEdit: true },
    { classId: "witch", subclassId: "moon", subclassRank: "mastery", level: 8, sessionFeatures: { moonDie: 3 } },
  );
  const text = await features(witch, [builtInCopy("subclass:moon:lunar-phases", "Tides", "book")]);
  expect(text.getByTestId("lunar-phases")).toBeTruthy();
  await text.unmount();
  const own = await features(witch, [builtInCopy("subclass:moon:lunar-phases", "Tides", "own")]);
  expect(own.queryByTestId("lunar-phases")).toBeNull();
  expect(own.queryByText(/^Moon die 3/)).toBeNull();
});
