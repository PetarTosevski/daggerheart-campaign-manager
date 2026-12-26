import { beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent } from "@testing-library/react-native";

import { resetMotionTest } from "../../theme/mock-reanimated";
import HomebrewPage from "../../../app/campaign/[campaignId]/(gm)/homebrew";
import EntryPage from "../../../app/campaign/[campaignId]/(gm)/homebrew/[type]/[entryId]";
import CopyPage from "../../../app/campaign/[campaignId]/(gm)/homebrew/[type]/copy";
import NewPage from "../../../app/campaign/[campaignId]/(gm)/homebrew/[type]/new";
import { api } from "../../../src/convex";
import { CampaignSettingsScreen } from "../../../src/features/settings/campaign-settings";
import { fn, renderAsGm, renderAsPlayer, scanGmFunctions } from "../../harness";

import { campaign, gmQueries, mounted } from "./fixture";

// Plan homebrew PH1: Homebrew is the GM's and co-GMs', and only while its switch is on.

const mockNavigate = jest.fn();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mockNavigate, push: mockPush, replace: jest.fn(), back: jest.fn() }),
  useNavigation: () => ({ isFocused: () => true }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));
jest.mock("../../../src/features/dashboard", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Text } = require("react-native") as typeof import("react-native");
  return { DashboardScreen: () => <Text accessibilityRole="header">Dashboard</Text> };
});

beforeEach(() => {
  resetMotionTest();
  mockNavigate.mockClear();
  mockPush.mockClear();
  mockParams = { type: "card", entryId: "card-1" };
});

const ROUTES = [
  ["the library", <HomebrewPage key="library" />],
  ["an entry", <EntryPage key="entry" />],
  ["the copy screen", <CopyPage key="copy" />],
  ["the new screen", <NewPage key="new" />],
] as const;

test.each(ROUTES)("a player's link to %s lands on the dashboard and reads nothing of the GM's", async (_name, route) => {
  const screen = await renderAsPlayer(mounted(route), { queries: { [fn(api.campaigns.get)]: campaign("player") } });
  expect(screen.getByRole("header", { name: "Dashboard" })).toBeTruthy();
  expect(screen.client.subscribed).toEqual([fn(api.campaigns.get)]);
});

test.each(ROUTES)("with the switch off %s says so and shows nothing else", async (_name, route) => {
  const screen = await renderAsGm(mounted(route), { queries: gmQueries({ [fn(api.homebrew.library)]: { enabled: false, entries: [] } }) });
  expect(screen.getByText("Homebrew is switched off for this campaign.")).toBeTruthy();
  expect(screen.client.subscribed).toEqual([fn(api.campaigns.get), fn(api.homebrew.library)]);
});

test("every homebrew function the screens call is a GM function on the server, which refuses a player", () => {
  const gm = scanGmFunctions();
  for (const table of [api.homebrewCards, api.homebrewFeatures, api.homebrewItems]) {
    for (const ref of [table.list, table.create, table.createNew, table.update, table.setMode, table.archive, table.restore, table.revisions, table.restoreVersion, table.holders]) {
      expect(gm).toContain(fn(ref));
    }
  }
  for (const ref of [api.homebrew.library, api.homebrewFeatures.give, api.homebrewFeatures.take, api.inventory.give]) expect(gm).toContain(fn(ref));
});

test("a link that names no type, or no entry, says not found", async () => {
  mockParams = { type: "spaceship", entryId: "x" };
  const type = await renderAsGm(mounted(<EntryPage />), { queries: gmQueries() });
  expect(type.getByRole("header", { name: "Not found" })).toBeTruthy();
  await type.unmount();
  mockParams = { type: "card", entryId: "gone" };
  const entry = await renderAsGm(mounted(<EntryPage />), { queries: gmQueries() });
  expect(entry.getByText("This card is no longer in the campaign.")).toBeTruthy();
});

test("Campaign settings opens Homebrew for the GM while the switch is on", async () => {
  const screen = await renderAsGm(mounted(<CampaignSettingsScreen />), { queries: gmQueries() });
  await fireEvent.press(screen.getByRole("button", { name: "Open Homebrew" }));
  expect(mockNavigate).toHaveBeenCalledWith("/campaign/campaign-1/homebrew");
  await screen.unmount();

  const off = await renderAsGm(mounted(<CampaignSettingsScreen />), { queries: gmQueries({ [fn(api.homebrew.library)]: { enabled: false, entries: [] } }) });
  expect(off.queryByRole("button", { name: "Open Homebrew" })).toBeNull();
  await off.unmount();

  const player = await renderAsPlayer(mounted(<CampaignSettingsScreen />), { queries: { [fn(api.campaigns.get)]: campaign("player") } });
  expect(player.queryByRole("button", { name: "Open Homebrew" })).toBeNull();
  expect(player.client.subscribed).not.toContain(fn(api.homebrew.library));
});

test("the library lists entries by type with a search, and a row opens its editor", async () => {
  const screen = await renderAsGm(mounted(<HomebrewPage />), { queries: gmQueries() });
  await fireEvent.press(screen.getByRole("button", { name: "Stand Fast, Level 1 Bone ability, Replaces the original" }));
  expect(mockPush).toHaveBeenLastCalledWith("/campaign/campaign-1/homebrew/card/card-1");
  await fireEvent.press(screen.getByRole("radio", { name: "Items (3)" }));
  expect(screen.getByText("Moonblade")).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Search items"), "leather");
  expect(screen.queryByText("Moonblade")).toBeNull();
  expect(screen.getByText("Thick Leather")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Copy an item from the book" }));
  expect(mockPush).toHaveBeenLastCalledWith("/campaign/campaign-1/homebrew/item/copy");
});

test("adversaries are listed, copied and made like the rest, and open in the phone's adversary editor", async () => {
  const screen = await renderAsGm(mounted(<HomebrewPage />), { queries: gmQueries() });
  await fireEvent.press(screen.getByRole("radio", { name: "Adversaries (1)" }));
  await fireEvent.press(screen.getByRole("button", { name: "Copy an adversary from the book" }));
  expect(mockPush).toHaveBeenLastCalledWith("/campaign/campaign-1/homebrew/adversary/copy");
  await fireEvent.press(screen.getByRole("button", { name: "Open Adversaries" }));
  expect(mockNavigate).toHaveBeenCalledWith("/campaign/campaign-1/adversaries");
  await screen.unmount();

  mockParams = { type: "adversary" };
  const copy = await renderAsGm(mounted(<CopyPage />), { queries: gmQueries() });
  expect(copy.getByRole("header", { name: "Copy an adversary" })).toBeTruthy();
  await copy.unmount();
  const made = await renderAsGm(mounted(<NewPage />), { queries: gmQueries() });
  expect(made.getByRole("header", { name: "New custom adversary" })).toBeTruthy();
  await made.unmount();

  mockParams = { type: "adversary", entryId: "custom-Ash Bear" };
  const editor = await renderAsGm(mounted(<EntryPage />), { queries: gmQueries() });
  expect(editor.getByRole("header", { name: "Edit Ash Bear" })).toBeTruthy();
  expect(editor.getByText("Homebrew, replaces Bear in this campaign.")).toBeTruthy();
  expect(editor.queryByText(/on the website/)).toBeNull();
});
