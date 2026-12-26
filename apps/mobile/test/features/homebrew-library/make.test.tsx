import { beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent, waitFor } from "@testing-library/react-native";
import { ConvexError } from "convex/values";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { homebrewMessages } from "../../../../../src/lib/errors/homebrew";
import { api } from "../../../src/convex";
import { CopyScreen, NewScreen } from "../../../src/features/homebrew";
import { fn, renderAsGm } from "../../harness";

import { gmQueries, mounted } from "./fixture";

// Plan homebrew PH1: copying a book entry and making one from scratch.

const mockReplace = jest.fn();
let mockFocused = true;
jest.mock("expo-router", () => ({
  useRouter: () => ({ navigate: jest.fn(), push: jest.fn(), replace: mockReplace, back: jest.fn() }),
  useNavigation: () => ({ isFocused: () => mockFocused }),
}));
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));
jest.mock("../../../src/features/dashboard", () => ({ DashboardScreen: () => null }));

beforeEach(() => {
  resetMotionTest();
  mockReplace.mockClear();
  mockFocused = true;
});

const idempotencyKey = "00000000-0000-4000-8000-000000000001";

test("a card is copied beside its original and its editor opens", async () => {
  const calls: unknown[] = [];
  const screen = await renderAsGm(mounted(<CopyScreen type="card" />), {
    queries: gmQueries(),
    mutations: {
      [fn(api.homebrewCards.create)]: (args) => {
        calls.push(args);
        return { entryId: "card-9", key: "get-back-up" };
      },
    },
  });
  await fireEvent.press(screen.getByRole("radio", { name: "Sits beside it" }));
  await fireEvent.changeText(screen.getByLabelText("Find it in the book"), "get back");
  await fireEvent.press(screen.getByRole("button", { name: /^Copy Get Back Up/ }));
  await waitFor(() => expect(calls).toEqual([{ campaignId: "campaign-1", basedOn: "get-back-up", mode: "beside", idempotencyKey }]));
  expect(mockReplace).toHaveBeenCalledWith("/campaign/campaign-1/homebrew/card/card-9");
});

test("a Hope feature is only replaced, and an original already replaced is refused with the shared message", async () => {
  const screen = await renderAsGm(mounted(<CopyScreen type="feature" />), {
    queries: gmQueries(),
    mutations: {
      [fn(api.homebrewFeatures.create)]: () => {
        throw new ConvexError({ code: "HOMEBREW_REPLACED" });
      },
    },
  });
  await fireEvent.changeText(screen.getByLabelText("Find it in the book"), "Hope feature · Guardian");
  const copy = () => screen.getByRole("button", { name: /^Copy .*Hope feature · Guardian/ });
  await fireEvent.press(screen.getByRole("radio", { name: "Sits beside it" }));
  expect(copy()).toBeDisabled();
  await fireEvent.press(screen.getByRole("radio", { name: "Replaces the original" }));
  await fireEvent.press(copy());
  expect(await screen.findByRole("alert")).toHaveTextContent(homebrewMessages.HOMEBREW_REPLACED);
  expect(screen.getByLabelText("Find it in the book").props.value).toBe("Hope feature · Guardian");
  expect(mockReplace).not.toHaveBeenCalled();
});

test("loot and consumables are copied from the books' list", async () => {
  const calls: unknown[] = [];
  const screen = await renderAsGm(mounted(<CopyScreen type="item" />), {
    queries: gmQueries(),
    mutations: {
      [fn(api.homebrewItems.create)]: (args) => {
        calls.push(args);
        return { entryId: "loot-9", key: "x" };
      },
    },
  });
  await fireEvent.press(screen.getByRole("radio", { name: "Loot or consumable" }));
  await fireEvent.changeText(screen.getByLabelText("Find it in the book"), "minor health potion");
  await fireEvent.press(screen.getByRole("button", { name: /^Copy Minor Health Potion,/ }));
  await waitFor(() => expect(calls).toEqual([{ campaignId: "campaign-1", kind: "loot", basedOn: "minor-health-potion", mode: "replace", idempotencyKey }]));
});

test("a new item's fields go out together; a refusal keeps the form, and no screen is changed under a GM who left", async () => {
  const calls: { item?: unknown }[] = [];
  const create = jest.fn((args: unknown) => {
    calls.push(args as { item?: unknown });
    return { entryId: "loot-9", key: "x" };
  });
  create.mockImplementationOnce(() => {
    throw new ConvexError({ code: "HOMEBREW_LIMIT" });
  });
  const screen = await renderAsGm(mounted(<NewScreen type="item" />), { queries: gmQueries(), mutations: { [fn(api.homebrewItems.createNew)]: create } });
  await fireEvent.press(screen.getByRole("radio", { name: "Loot or consumable" }));
  expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText("Name"), "Moon Draught");
  await fireEvent.changeText(screen.getByLabelText("Text"), "Clear a Stress.");
  await fireEvent.press(screen.getByRole("radio", { name: "Consumable" }));
  await fireEvent.press(screen.getByRole("button", { name: "Create" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(new RegExp(`^${homebrewMessages.HOMEBREW_LIMIT} What you typed is still here`));
  expect(screen.getByLabelText("Text").props.value).toBe("Clear a Stress.");
  mockFocused = false;
  await fireEvent.press(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(calls.map((call) => call.item)).toEqual([{ kind: "loot", name: "Moon Draught", lootKind: "consumable", text: "Clear a Stress." }]));
  expect(mockReplace).not.toHaveBeenCalled();
});

test("new cards, features, weapons and armor send every printed field", async () => {
  const made: unknown[] = [];
  const record = (args: unknown) => {
    const { campaignId: _c, idempotencyKey: _k, ...rest } = args as Record<string, unknown>;
    made.push(rest);
    return { entryId: "x", key: "x" };
  };
  const mutations = { [fn(api.homebrewCards.createNew)]: record, [fn(api.homebrewFeatures.createNew)]: record, [fn(api.homebrewItems.createNew)]: record };

  const card = await renderAsGm(mounted(<NewScreen type="card" />), { queries: gmQueries(), mutations });
  await fireEvent.changeText(card.getByLabelText("Name"), "Ember");
  await fireEvent.changeText(card.getByLabelText("Card text"), "Burn.");
  await fireEvent.press(card.getByRole("button", { name: "Create" }));
  await card.unmount();

  const feature = await renderAsGm(mounted(<NewScreen type="feature" />), { queries: gmQueries(), mutations });
  await fireEvent.press(feature.getByRole("radio", { name: "Ancestry feature" }));
  await fireEvent.changeText(feature.getByLabelText("Feature name"), "Gills");
  await fireEvent.changeText(feature.getByLabelText("Feature text"), "Breathe.");
  await fireEvent.press(feature.getByRole("button", { name: "Create" }));
  await feature.unmount();

  const item = await renderAsGm(mounted(<NewScreen type="item" />), { queries: gmQueries(), mutations });
  await fireEvent.changeText(item.getByLabelText("Name"), "Pike");
  await fireEvent.press(item.getByRole("button", { name: "Create" }));
  await fireEvent.press(item.getByRole("radio", { name: "Armor" }));
  await fireEvent.changeText(item.getByLabelText("Name"), "Plate");
  await fireEvent.press(item.getByRole("button", { name: "Create" }));

  await waitFor(() => expect(made).toHaveLength(4));
  expect(made).toEqual([
    { name: "Ember", domain: "arcana", type: "ability", level: 1, recallCost: 0, text: "Burn." },
    { source: "ancestry", name: "Gills", text: "Breathe." },
    {
      item: { kind: "weapon", name: "Pike", slot: "primary", category: "physical", tier: 1, trait: "agility", range: "Melee", damage: "d8 phy", damageType: "physical", burden: "one-handed", feature: null },
    },
    { item: { kind: "armor", name: "Plate", tier: 1, baseThresholds: { major: 5, severe: 11 }, baseScore: 3, feature: null } },
  ]);
});
