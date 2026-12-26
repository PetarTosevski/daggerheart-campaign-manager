import { beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent, waitFor } from "@testing-library/react-native";

// First: it mocks reanimated for every screen imported below.
import { resetMotionTest } from "../../theme/mock-reanimated";
import type { HomebrewCardRow } from "../../../../../src/lib/homebrew/types";
import { api } from "../../../src/convex";
import { EntryScreen } from "../../../src/features/homebrew";
import { CharacterSheet } from "../../../src/features/sheet";
import { fn, renderAsGm, renderAsPlayer } from "../../harness";
import { ruleSettingsRecord } from "../../harness/records";
import { card, gmQueries, mounted } from "../homebrew-library/fixture";
import { sheetCharacter } from "../party/fixture";

import { campaignQueries, inCampaign } from "./fixture";

// Plan homebrew HB21: one replaced card from the phone's editor to the phone's sheet. The GM changes its name, Recall Cost
// and text; a player whose sheet still holds the book's card id reads the campaign's version, and nothing of the book's.

jest.mock("expo-router", () => ({
  useRouter: () => ({ navigate: jest.fn(), push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useNavigation: () => ({ isFocused: () => true }),
  usePreventRemove: jest.fn(),
}));
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));
jest.mock("../../../src/features/dashboard", () => ({ DashboardScreen: () => null }));

beforeEach(() => {
  resetMotionTest();
});

test("a card the GM edits on the phone is what the player's sheet shows", async () => {
  // The server's row: each save changes one field and moves the version.
  let row = card();
  const editor = await renderAsGm(mounted(<EntryScreen entryId="card-1" type="card" />), {
    queries: gmQueries({ [fn(api.homebrewCards.list)]: () => ({ enabled: true, cards: [row] }) }),
    mutations: {
      [fn(api.homebrewCards.update)]: (args: unknown) => {
        const { version, change } = args as { version: number; change: { field: string; value: unknown } };
        expect(version).toBe(row.version);
        row = { ...row, version: version + 1, [change.field]: change.value };
        return { version: version + 1 };
      },
    },
  });
  await fireEvent.changeText(editor.getByLabelText("Name"), "Rise Again");
  await fireEvent.changeText(editor.getByLabelText("Recall Cost"), "4");
  await fireEvent.changeText(editor.getByLabelText("Card text"), "You stand, whatever the wound.");
  await fireEvent.press(editor.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(row).toMatchObject({ name: "Rise Again", recallCost: 4, text: "You stand, whatever the wound." }));
  await editor.unmount();

  // The player's campaign content is that row, without the server's own fields.
  const { _id, _creationTime, createdAt, updatedAt, ...sent } = row;
  void [_id, _creationTime, createdAt, updatedAt];
  const mira = sheetCharacter({ canEdit: true }, { domainCards: { owned: ["get-back-up"], loadout: [] } });
  const sheet = await renderAsPlayer(inCampaign(<CharacterSheet characterId="char-1" />), {
    queries: { ...campaignQueries("player", { cards: [sent as unknown as HomebrewCardRow] }), [fn(api.charactersReads.get)]: mira, [fn(api.ruleSettings.get)]: ruleSettingsRecord() },
  });
  await fireEvent.press(sheet.getByRole("tab", { name: "Domains" }));
  expect(sheet.getByText("Rise Again · Homebrew · Vault, 4 Stress")).toBeTruthy();
  expect(sheet.queryByText(/Get Back Up/)).toBeNull();
});
