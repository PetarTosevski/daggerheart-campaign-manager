import { beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent, waitFor } from "@testing-library/react-native";
import { ConvexError } from "convex/values";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { LOOT } from "../../../../../src/lib/srd/loot";
import { api, type Id } from "../../../src/convex";
import { InventoryLines } from "../../../src/features/sheet/inventory";
import { usedOne } from "../../../src/features/sheet/inventory/used-one";
import { fn, renderAsGm, renderAsPlayer } from "../../harness";
import type { HomebrewLootRow } from "../../../../../src/lib/homebrew/types";
import { campaignQueries, inCampaign } from "../homebrew/fixture";

// Plan homebrew PH1: the phone sheet's inventory picks, uses and (GM) gives loot and consumables, as LT2 on the website.

jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));

beforeEach(() => {
  resetMotionTest();
});

const row = (key: string, fields: Partial<HomebrewLootRow> = {}): HomebrewLootRow => ({
  key,
  mode: "beside",
  schemaVersion: 1,
  version: 1,
  kind: "loot",
  name: key,
  lootKind: "consumable",
  text: "Homebrew words.",
  ...fields,
});
const content = {
  items: [
    row("strong-potion", { name: "Strong Potion", mode: "replace", basedOn: "minor-health-potion" }),
    row("moon-draught", { name: "Moon Draught" }),
    row("lost-draught", { name: "Lost Draught", archivedAt: 1 }),
  ],
};
const lines = [
  { id: "torch", name: "Torch" },
  { id: "potion", name: "Minor Health Potion", ref: "minor-health-potion", count: 2 },
];
const characterId = "char-1" as Id<"characters">;
const ui = (canEdit = true) => inCampaign(<InventoryLines canEdit={canEdit} characterId={characterId} inventory={lines} onRemoveItem={() => undefined} />);

test("a line of the list shows the campaign's version, its count and text; a consumable is used one at a time", async () => {
  const used: unknown[] = [];
  const screen = await renderAsPlayer(ui(), {
    queries: campaignQueries("player", content),
    mutations: {
      [fn(api.inventory.use)]: (args) => {
        used.push(args);
        return null;
      },
    },
  });
  expect(screen.getByText("Strong Potion · Homebrew ×2")).toBeTruthy();
  expect(screen.getByText("Homebrew words.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Use Torch" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Use Strong Potion" }));
  await waitFor(() => expect(used).toEqual([{ characterId, itemId: "potion", idempotencyKey: expect.any(String) }]));
  expect(usedOne(lines, "potion")).toEqual([lines[0], { ...lines[1], count: 1 }]);
  expect(usedOne([{ ...lines[1], count: 1 }], "potion")).toEqual([]);
});

test("the owner adds from the list: search, kind, how many; archived homebrew is not offered", async () => {
  const added: unknown[] = [];
  const screen = await renderAsPlayer(ui(), {
    queries: campaignQueries("player", content),
    mutations: {
      [fn(api.inventory.add)]: (args) => {
        added.push(args);
        return { itemId: "new" };
      },
    },
  });
  await fireEvent.press(screen.getByRole("button", { name: "Add from the loot list" }));
  expect(screen.getByText(new RegExp(`^${LOOT.length + 1} of ${LOOT.length + 1}\\.`))).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Search loot by name"), "draught");
  expect(screen.queryByText("Lost Draught")).toBeNull();
  await fireEvent.press(screen.getByRole("radio", { name: "2" }));
  await fireEvent.press(screen.getByRole("button", { name: "Add Moon Draught" }));
  await waitFor(() => expect(added).toEqual([{ characterId, ref: "hb-moon-draught", count: 2, idempotencyKey: expect.any(String) }]));
  expect(await screen.findByText("Added 2 × Moon Draught.")).toBeTruthy();
});

test("the GM gives; a refusal (six of one consumable) shows the server's words", async () => {
  const give = jest.fn((_args: unknown): unknown => ({ itemId: "potion" }));
  const screen = await renderAsGm(ui(), { queries: campaignQueries("gm", content), mutations: { [fn(api.inventory.give)]: give } });
  await fireEvent.press(screen.getByRole("button", { name: "Give from the loot list" }));
  await fireEvent.changeText(screen.getByLabelText("Search loot by name"), "strong potion");
  await fireEvent.press(screen.getByRole("button", { name: "Give Strong Potion" }));
  await waitFor(() => expect(give).toHaveBeenCalledWith({ campaignId: "campaign-1", characterId, ref: "minor-health-potion", count: 1, idempotencyKey: expect.any(String) }));
  expect(await screen.findByText("Gave Strong Potion.")).toBeTruthy();
  give.mockImplementationOnce(() => {
    throw new ConvexError({ code: "INVALID", message: "A character carries at most 5 of each consumable." });
  });
  await fireEvent.press(screen.getByRole("button", { name: "Give Strong Potion" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("A character carries at most 5 of each consumable.");
});

test("a reader sees the lines and no buttons", async () => {
  const screen = await renderAsPlayer(ui(false), { queries: campaignQueries("player", content) });
  expect(screen.getByText("Strong Potion · Homebrew ×2")).toBeTruthy();
  expect(screen.queryAllByRole("button")).toEqual([]);
});
