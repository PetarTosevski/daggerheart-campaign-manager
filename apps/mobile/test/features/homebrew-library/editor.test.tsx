import { beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent, waitFor } from "@testing-library/react-native";
import { ConvexError } from "convex/values";
import { StyleSheet } from "react-native";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { homebrewMessages } from "../../../../../src/lib/errors/homebrew";
import { weaponDamageProblem } from "../../../../../src/lib/equipment-rules";
import { api } from "../../../src/convex";
import { EntryScreen } from "../../../src/features/homebrew";
import { fn, renderAsGm } from "../../harness";
import { characterRow } from "../../harness/records";
import { featureRow } from "../homebrew/fixture";
import { sheetCharacter } from "../party/fixture";

import { armor, card, feature, gmQueries, loot, mounted, weapon } from "./fixture";

// Plan homebrew PH1: one entry's editor. Every write names a version and sends one field; typed text is never lost.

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

type Call = { version: number; change: { field: string; value: unknown } };

/** A card the fake server keeps: a save moves its version and the live list. */
const cardScreen = (offline = false) => mounted(<EntryScreen entryId="card-1" type="card" />, offline);

/** The fake client does not push: `screen.rerender(cardScreen())` is the live update arriving. */
function liveCard() {
  let row = card();
  const calls: Call[] = [];
  return {
    calls,
    edit(fields: Record<string, unknown>) {
      row = { ...row, version: (row.version as number) + 1, ...fields };
    },
    queries: { [fn(api.homebrewCards.list)]: () => ({ enabled: true, cards: [row] }) },
    update(args: unknown) {
      const { version, change } = args as Call;
      calls.push({ version, change });
      if (version !== row.version) throw new ConvexError({ code: "HOMEBREW_CHANGED" });
      row = { ...row, version: version + 1, [change.field]: change.value };
      return { version: version + 1 };
    },
  };
}

test("every printed field of a card is edited, one field per write on the version the one before wrote", async () => {
  const server = liveCard();
  const screen = await renderAsGm(cardScreen(), {
    queries: gmQueries(server.queries),
    mutations: { [fn(api.homebrewCards.update)]: server.update },
  });
  expect(screen.getByText(/Domain card · Replaces the original \(Get Back Up\) · Version 3/)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Name"), "Stand Firm");
  await fireEvent.press(screen.getByRole("radio", { name: "Blade" }));
  await fireEvent.press(screen.getByRole("radio", { name: "Spell" }));
  await fireEvent.changeText(screen.getByLabelText("Level"), "4");
  await fireEvent.changeText(screen.getByLabelText("Recall Cost"), "2");
  await fireEvent.changeText(screen.getByLabelText("Card text"), "You hold.");
  await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(server.calls).toHaveLength(6));
  expect(server.calls).toEqual([
    { version: 3, change: { field: "name", value: "Stand Firm" } },
    { version: 4, change: { field: "domain", value: "blade" } },
    { version: 5, change: { field: "type", value: "spell" } },
    { version: 6, change: { field: "level", value: 4 } },
    { version: 7, change: { field: "recallCost", value: 2 } },
    { version: 8, change: { field: "text", value: "You hold." } },
  ]);
  await screen.rerender(cardScreen());
  expect(screen.getByRole("header", { name: "Stand Firm" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull();
});

test("a stale version is refused with the shared message; the typed text stays and the next save goes through", async () => {
  const server = liveCard();
  const refuse = jest.fn(server.update);
  // The other GM's save has not reached this screen yet.
  refuse.mockImplementationOnce(() => {
    server.edit({ level: 2 });
    throw new ConvexError({ code: "HOMEBREW_CHANGED" });
  });
  const screen = await renderAsGm(cardScreen(), {
    queries: gmQueries(server.queries),
    mutations: { [fn(api.homebrewCards.update)]: refuse },
  });
  await fireEvent.changeText(screen.getByLabelText("Card text"), "My long words.");
  await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(`${homebrewMessages.HOMEBREW_CHANGED} What you typed is still here. Check the entry as it is now, then try again.`);
  await screen.rerender(cardScreen());
  expect(screen.getByLabelText("Card text").props.value).toBe("My long words.");
  expect(screen.getByLabelText("Level").props.value).toBe("2");
  await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(server.calls).toEqual([{ version: 4, change: { field: "text", value: "My long words." } }]));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a field saved by someone else while it is edited is never overwritten silently", async () => {
  const server = liveCard();
  const screen = await renderAsGm(cardScreen(), {
    queries: gmQueries(server.queries),
    mutations: { [fn(api.homebrewCards.update)]: server.update },
  });
  await fireEvent.changeText(screen.getByLabelText("Card text"), "Mine");
  server.edit({ text: "Theirs" });
  await screen.rerender(cardScreen());
  await fireEvent.changeText(screen.getByLabelText("Card text"), "Mine!");
  expect(screen.getByText(/Card text changed while you were editing it\. Saved now: “Theirs”/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await fireEvent.press(screen.getByRole("button", { name: "Keep what I typed for Card text" }));
  await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(server.calls).toEqual([{ version: 4, change: { field: "text", value: "Mine!" } }]));

  await screen.rerender(cardScreen());
  await fireEvent.changeText(screen.getByLabelText("Card text"), "Again");
  server.edit({ text: "Theirs again" });
  await screen.rerender(cardScreen());
  await fireEvent.press(screen.getByRole("button", { name: "Use the saved Card text" }));
  expect(screen.getByLabelText("Card text").props.value).toBe("Theirs again");
});

test("offline the typed text stays, saving waits, and the screen says why", async () => {
  const server = liveCard();
  const queries = gmQueries(server.queries);
  const screen = await renderAsGm(cardScreen(), { queries, mutations: { [fn(api.homebrewCards.update)]: server.update } });
  await fireEvent.changeText(screen.getByLabelText("Card text"), "Half a sentence");
  await screen.rerender(cardScreen(true));
  expect(screen.getByText("Offline: changes are paused until the connection is back. What you typed is still here.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await fireEvent.changeText(screen.getByLabelText("Card text"), "Half a sentence more");
  await screen.rerender(cardScreen());
  await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(server.calls[0]?.change.value).toBe("Half a sentence more"));
});

test("a write caught by a lost connection says that it waits, and the text stays", async () => {
  const screen = await renderAsGm(cardScreen(), {
    queries: gmQueries(),
    mutations: { [fn(api.homebrewCards.update)]: () => new Promise(() => undefined) },
  });
  await fireEvent.changeText(screen.getByLabelText("Card text"), "Half a sentence");
  await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
  await screen.rerender(cardScreen(true));
  expect(screen.getByText("Waiting for the connection. What you typed is still here. It is saved once you are back online.")).toBeTruthy();
  expect(screen.getByLabelText("Card text").props.value).toBe("Half a sentence");
});

test("a write lost on the way keeps the text and can be sent again", async () => {
  const server = liveCard();
  const update = jest.fn(server.update).mockImplementationOnce(() => {
    throw new Error("socket closed");
  });
  const screen = await renderAsGm(cardScreen(), {
    queries: gmQueries(server.queries),
    mutations: { [fn(api.homebrewCards.update)]: update },
  });
  await fireEvent.changeText(screen.getByLabelText("Name"), "Stand Firm");
  await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/Check your connection and try again\. What you typed is still here\./);
  expect(screen.getByLabelText("Name").props.value).toBe("Stand Firm");
});

test("mode, archive, restore and an older version go out on the live version", async () => {
  const calls: unknown[] = [];
  const record = (args: unknown) => {
    calls.push(args);
    return { version: 9 };
  };
  const mutations = {
    [fn(api.homebrewCards.setMode)]: record,
    [fn(api.homebrewCards.archive)]: record,
    [fn(api.homebrewCards.restore)]: record,
    [fn(api.homebrewCards.restoreVersion)]: record,
  };
  const revisions = [{ version: 2, createdAt: 1, name: "Old Fast", level: 1, recallCost: 1, text: "x", hasEffects: false }];
  const live = await renderAsGm(cardScreen(), {
    queries: gmQueries({ [fn(api.homebrewCards.revisions)]: revisions, [fn(api.homebrewCards.holders)]: [{ characterId: "char-1", name: "Mira" }] }),
    mutations,
  });
  expect(live.getByText("Held by Mira.")).toBeTruthy();
  expect(live.queryByRole("button", { name: "Replace the original" })).toBeNull();
  expect(live.client.subscribed).not.toContain(fn(api.homebrewCards.revisions));
  await fireEvent.press(live.getByRole("button", { name: "Sit beside it" }));
  await fireEvent.press(live.getByRole("button", { name: "Archive" }));
  await fireEvent.press(live.getByRole("button", { name: "Show earlier versions" }));
  await fireEvent.press(live.getByRole("button", { name: "Restore version 2" }));
  const entry = { campaignId: "campaign-1", entryId: "card-1", version: 3 };
  await waitFor(() => expect(calls).toEqual([{ ...entry, mode: "beside" }, entry, { ...entry, revision: 2 }]));
  await live.unmount();

  calls.length = 0;
  const archived = await renderAsGm(cardScreen(), {
    queries: gmQueries({ [fn(api.homebrewCards.list)]: { enabled: true, cards: [card({ archivedAt: 5 })] } }),
    mutations,
  });
  expect(archived.getByText(/Archived: characters who hold it keep it/)).toBeTruthy();
  await fireEvent.press(archived.getByRole("button", { name: "Restore" }));
  await waitFor(() => expect(calls).toEqual([entry]));
});

function itemServer() {
  const calls: unknown[] = [];
  let version = 1;
  return {
    calls,
    mutations: {
      [fn(api.homebrewItems.update)]: (args: unknown) => {
        calls.push((args as Call).change);
        version += 1;
        return { version };
      },
    },
  };
}

test("a weapon's damage is read with the shared check, and its feature line is one field", async () => {
  const server = itemServer();
  const screen = await renderAsGm(mounted(<EntryScreen entryId="weapon-1" type="item" />), { queries: gmQueries(), mutations: server.mutations });
  await fireEvent.changeText(screen.getByLabelText("Damage"), "lots");
  expect(screen.getByText(weaponDamageProblem("lots") ?? "none")).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Damage"), "d12 mag");
  await fireEvent.press(screen.getByRole("radio", { name: "Tier 3" }));
  await fireEvent.changeText(screen.getByLabelText("Feature name"), "Moonlit");
  await fireEvent.changeText(screen.getByLabelText("Feature text"), "It glows.");
  await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() =>
    expect(server.calls).toEqual([
      { field: "damage", value: "d12 mag" },
      { field: "tier", value: 3 },
      { field: "feature", value: { name: "Moonlit", text: "It glows." } },
    ]),
  );
});

test("armor thresholds go together as one field; the range is the server's to refuse", async () => {
  const screen = await renderAsGm(mounted(<EntryScreen entryId="armor-1" type="item" />), {
    queries: gmQueries({ [fn(api.homebrewItems.list)]: { enabled: true, items: [armor()] } }),
    mutations: {
      [fn(api.homebrewItems.update)]: (args) => {
        expect((args as Call).change).toEqual({ field: "baseThresholds", value: { major: 20, severe: 15 } });
        throw new ConvexError({ code: "INVALID", message: "Major below Severe." });
      },
    },
  });
  await fireEvent.changeText(screen.getByLabelText("Major threshold"), "20");
  await fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/^Major below Severe\. What you typed is still here\./);
});

const mira = (sheet: Record<string, unknown> = {}) => sheetCharacter({ canEdit: true }, { classId: "guardian", subclassId: "stalwart", ...sheet });

test("a feature is given in place of one the character has, and taken back", async () => {
  const calls: unknown[] = [];
  const record = (args: unknown) => {
    calls.push(args);
    return null;
  };
  const mutations = { [fn(api.homebrewFeatures.give)]: record, [fn(api.homebrewFeatures.take)]: record };
  const content = { features: [featureRow("tide-reader", undefined, { name: "Tide Reader" })] };
  const party = (sheet = {}) => ({ [fn(api.charactersReads.listByCampaign)]: [mira(sheet)] });
  const target = { campaignId: "campaign-1", characterId: "char-1", featureId: "class:homebrew:tide-reader", idempotencyKey: expect.any(String) };

  const give = await renderAsGm(mounted(<EntryScreen entryId="feature-1" type="feature" />), { queries: gmQueries(party(), content), mutations });
  await fireEvent.press(give.getByRole("button", { name: "Give Tide Reader to Mira in place of a feature" }));
  // Built-in features (Unstoppable) can't be replaced: the shared rule leaves them out.
  expect(give.queryByRole("radio", { name: "Unstoppable" })).toBeNull();
  await fireEvent.press(give.getByRole("radio", { name: "Unwavering" }));
  await fireEvent.press(give.getByRole("button", { name: "Give Tide Reader to Mira in place of Unwavering" }));
  await waitFor(() => expect(calls).toEqual([{ ...target, replaces: "subclass:stalwart:unwavering" }]));
  await give.unmount();

  calls.length = 0;
  const held = { homebrewFeatures: ["class:homebrew:tide-reader"], homebrewReplaces: [{ given: "class:homebrew:tide-reader", replaced: "subclass:stalwart:unwavering" }] };
  const take = await renderAsGm(mounted(<EntryScreen entryId="feature-1" type="feature" />), { queries: gmQueries(party(held), content), mutations });
  expect(take.getByText("Has it, in place of Unwavering")).toBeTruthy();
  await fireEvent.press(take.getByRole("button", { name: "Take Tide Reader back from Mira" }));
  await waitFor(() => expect(calls).toEqual([target]));
});

test("a replacing or archived feature is not given; a Hope feature has no beside", async () => {
  const hope = feature({ source: "hope", mode: "replace", basedOn: "hope:guardian", featureId: null });
  const screen = await renderAsGm(mounted(<EntryScreen entryId="feature-1" type="feature" />), {
    queries: gmQueries({ [fn(api.homebrewFeatures.list)]: { enabled: true, features: [hope] } }),
  });
  expect(screen.queryByRole("header", { name: "Give to characters" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Sit beside it" })).toBeNull();
});

const GIVEN_LOOT: readonly { mode: string; basedOn?: string; ref: string }[] = [
  { mode: "beside", ref: "hb-moon-draught" },
  { mode: "replace", basedOn: "minor-health-potion", ref: "minor-health-potion" },
];

test.each(GIVEN_LOOT)("loot ($mode) is given to a character under the id its list uses", async ({ mode, basedOn, ref }) => {
  const calls: unknown[] = [];
  const screen = await renderAsGm(mounted(<EntryScreen entryId="loot-1" type="item" />), {
    queries: gmQueries({
      [fn(api.homebrewItems.list)]: { enabled: true, items: [loot({ mode, ...(basedOn === undefined ? {} : { basedOn }) })] },
      [fn(api.charactersReads.listByCampaign)]: [characterRow({ sheet: { inventory: [{ id: "l1", name: "x", ref, count: 2 }] } })],
    }),
    mutations: {
      [fn(api.inventory.give)]: (args) => {
        calls.push(args);
        return { itemId: "l1" };
      },
    },
  });
  expect(screen.getByText("Carries 2")).toBeTruthy();
  await fireEvent.press(screen.getByRole("radio", { name: "3" }));
  await fireEvent.press(screen.getByRole("button", { name: "Give 3 Moon Draught to Mira" }));
  await waitFor(() => expect(calls).toEqual([{ campaignId: "campaign-1", characterId: "char-1", ref, count: 3, idempotencyKey: expect.any(String) }]));
});

test("effects are edited here (PH2, test/features/homebrew-effects); every control is at least 44 pt high", async () => {
  const screen = await renderAsGm(mounted(<EntryScreen entryId="weapon-1" type="item" />), {
    queries: gmQueries({ [fn(api.homebrewItems.list)]: { enabled: true, items: [weapon({ effects: "{}" })] } }),
  });
  expect(screen.getByRole("button", { name: "Edit effects" })).toBeTruthy();
  const controls = [...screen.getAllByRole("button"), ...screen.getAllByRole("radio"), screen.getByLabelText("Name"), screen.getByLabelText("Feature text")];
  for (const control of controls) expect(StyleSheet.flatten(control.props.style).minHeight).toBeGreaterThanOrEqual(44);
});

test("an archived campaign shows an entry read-only", async () => {
  const screen = await renderAsGm(cardScreen(), {
    queries: { ...gmQueries(), [fn(api.campaigns.get)]: { ...(gmQueries()[fn(api.campaigns.get)] as object), archived: true } },
  });
  expect(screen.getByLabelText("Card text").props.editable).toBe(false);
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
});
