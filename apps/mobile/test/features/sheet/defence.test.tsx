import { beforeEach, expect, jest, test } from "@jest/globals";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { NO_HOMEBREW } from "../../../../../src/lib/homebrew/overlay";
import { api } from "../../../src/convex";
import { CharacterSheet } from "../../../src/features/sheet";
import { defenseOf, thresholdsOf } from "../../../src/features/sheet/catalog";
import { fn, renderAsPlayer } from "../../harness";
import { ruleSettingsRecord } from "../../harness/records";
import { campaignRecord, inCampaign, sheetCharacter } from "../party/fixture";

// dcm-uuhb: without homebrew too, the phone's Evasion, Armor Score and thresholds count what the website's sheet counts.

jest.mock("expo-crypto", () => ({
  randomUUID: () => "00000000-0000-4000-8000-000000000001",
}));

beforeEach(() => {
  resetMotionTest();
});

/** Mira (level 1, Leather Armor 6/13 with score 3, base Evasion 11) with these fields changed. */
const mira = (sheet: Record<string, unknown> = {}) => sheetCharacter({ canEdit: true }, sheet);
const scope = { hopeAndFear: false, ikonis: false, overlay: NO_HOMEBREW };
const numbers = (sheet: Record<string, unknown> = {}, hopeAndFear = false) => {
  const s = mira(sheet).sheet;
  const at = { ...scope, hopeAndFear };
  return { ...defenseOf(s, [], at), ...thresholdsOf(s, at) };
};

const DODGE = { id: "dodge", source: "Rogue's Dodge", text: "+2 Evasion", until: "rest", mods: { evasion: 2 } };

test("ancestry features, a card's permanent bonus and active effects count", () => {
  expect(numbers()).toEqual({ evasion: 11, armorScore: 3, armorMarked: 0, major: 7, severe: 14 });
  // Simiah's Nimble: +1 Evasion. Galapa's Shell: + Proficiency to both thresholds.
  expect(numbers({ ancestry: { kind: "single", id: "simiah" } }).evasion).toBe(12);
  expect(numbers({ ancestry: { kind: "single", id: "galapa" } })).toMatchObject({ major: 8, severe: 15 });
  // Earthkin's Stoneskin (Hope & Fear): +1 Armor Score and both thresholds.
  expect(numbers({ ancestry: { kind: "single", id: "earthkin" } }, true)).toMatchObject({ armorScore: 4, major: 8, severe: 15 });
  // Vitality's "+2 bonus to your damage thresholds" (CB p.330), as level-up records it.
  expect(numbers({ slotBonuses: ["card:vitality:major+2", "card:vitality:severe+2"] })).toMatchObject({ major: 9, severe: 16 });
  expect(numbers({ effects: [DODGE] }).evasion).toBe(13);
});

test("the sheet shows them", async () => {
  const character = mira({ ancestry: { kind: "single", id: "galapa" }, effects: [DODGE] });
  const screen = await renderAsPlayer(inCampaign("player", <CharacterSheet characterId="char-1" />), {
    queries: {
      [fn(api.campaigns.get)]: campaignRecord("player"),
      [fn(api.charactersReads.get)]: character,
      [fn(api.ruleSettings.get)]: ruleSettingsRecord({ stressOverflow: "book", fullStressVulnerable: "book" }, { locked: false, canEdit: false }),
    },
  });
  expect(screen.getByText(/Evasion: 13$/)).toBeTruthy();
  expect(screen.getByText(/Leather Armor · Major 8 · Severe 15$/)).toBeTruthy();
});
