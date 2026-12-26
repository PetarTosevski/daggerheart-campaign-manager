import { beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent, within } from "@testing-library/react-native";
import { ConvexError } from "convex/values";
import { StyleSheet } from "react-native";

// First: it mocks reanimated for every screen imported below.
import { resetMotionTest } from "../../theme/mock-reanimated";
import AdversariesRoute from "../../../app/campaign/[campaignId]/(gm)/adversaries";
import { adversaryEffects } from "../../../../../src/lib/srd/adversary-effects";
import { api, type Id } from "../../../src/convex";
import { CustomEditor } from "../../../src/features/adversaries/editor";
import type { CustomAdversary } from "../../../src/features/adversaries/types";
import { fn, renderAsGm, type RenderedScreen } from "../../harness";
import { adversaryRow } from "../homebrew/fixture";

import { campaignId, gmQueries, inCampaign } from "./fixture";

// Plan homebrew PH3: the phone's adversary editor holds effects and the replace / beside choice, and loses nothing typed.

const mockNavigate = jest.fn();
const mockPreventRemove = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mockNavigate, push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  usePreventRemove: (held: boolean) => mockPreventRemove(held),
}));
jest.mock("expo-crypto", () => ({ randomUUID: () => "11111111-1111-4111-8111-111111111111" }));

beforeEach(() => {
  resetMotionTest();
  mockNavigate.mockClear();
  mockPreventRemove.mockClear();
});

const LIST = fn(api.customAdversaries.list);
const CREATE = fn(api.customAdversaries.create);
const UPDATE = fn(api.customAdversaries.update);

type Entry = { adversaryId: string; feature: string; uses: { steps: Record<string, unknown>[] }[] };
const BEAR = JSON.parse(JSON.stringify(adversaryEffects("bear"))) as Entry[];
const biteOf = (entries: Entry[]) => entries.find(({ feature }) => feature === "Bite");

const features = [
  { name: "Bite", kind: "action" as const, text: "It bites." },
  { name: "Roar", kind: "action" as const, text: "It roars." },
];
const ash = adversaryRow("ash-bear", "bear", { name: "Ash Bear", version: 4, features, effects: JSON.stringify(BEAR.filter(({ feature }) => feature === "Bite")) });

type Saved = { patch: Record<string, unknown>; version?: number };
const press = (screen: RenderedScreen, name: string | RegExp) => fireEvent.press(screen.getByRole("button", { name }));
const type = (screen: RenderedScreen, label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);

/** The editor on `block`; `answer` is what the server says to each save. */
async function openEditor(block: ReturnType<typeof adversaryRow>, answer: () => null = () => null) {
  const saved: Saved[] = [];
  const done = jest.fn();
  const editor = (row: ReturnType<typeof adversaryRow>) => (
    <CustomEditor campaignId={campaignId as Id<"campaigns">} custom={row as unknown as CustomAdversary} homebrewEnabled onDone={done} />
  );
  const screen = await renderAsGm(editor(block), {
    mutations: {
      [UPDATE]: (args) => {
        saved.push(args as Saved);
        return answer();
      },
    },
  });
  return { screen, saved, done, becomes: (row: ReturnType<typeof adversaryRow>) => screen.rerender(editor(row)) };
}

/** Bite's on-hit condition, set to Vulnerable in the effect's own screens. */
async function makeBiteVulnerable(screen: RenderedScreen) {
  await press(screen, "Edit the effect of Bite");
  const forms = within(screen.getByTestId("effect-forms"));
  await fireEvent.press(forms.getByRole("button", { name: /^Use 1/ }));
  await fireEvent.press(forms.getByRole("button", { name: /^Step 2/ }));
  await fireEvent.press(forms.getByRole("radio", { name: "Vulnerable" }));
  await fireEvent.press(forms.getByRole("button", { name: "Back to Use 1: main" }));
  await fireEvent.press(forms.getByRole("button", { name: "Back to Effect of Bite" }));
  await fireEvent.press(forms.getByRole("button", { name: "Done with the effect" }));
}

test("a copy from the catalogue, with an edited on-hit condition, is saved with its mode and every effect", async () => {
  const made: { adversary: { name: string; effects: string }; basedOn: string; mode: string }[] = [];
  const screen = await renderAsGm(inCampaign(<AdversariesRoute />), {
    queries: gmQueries(),
    mutations: {
      [CREATE]: (args) => {
        made.push(args as (typeof made)[number]);
        return { customId: "custom-dire-bear" };
      },
    },
  });
  await type(screen, "Search adversaries", "bear");
  await press(screen, "Bear");
  await press(screen, "Duplicate and edit Bear");
  // Nothing exists yet, and nothing typed: leaving would not ask.
  expect(made).toEqual([]);
  expect(mockPreventRemove).not.toHaveBeenCalled();
  expect(screen.getByRole("header", { name: "Copy of Bear" })).toBeTruthy();
  // The page is still there underneath, out of reach.
  expect(screen.queryByRole("tab", { name: "Encounters" })).toBeNull();

  await fireEvent.press(screen.getByRole("radio", { name: "Replaces Bear" }));
  await type(screen, "Name", "Dire Bear");
  expect(mockPreventRemove).toHaveBeenLastCalledWith(true);
  await makeBiteVulnerable(screen);
  await press(screen, "Save");

  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ campaignId, basedOn: "bear", mode: "replace", adversary: { name: "Dire Bear" } });
  const effects = JSON.parse(made[0].adversary.effects) as Entry[];
  expect(biteOf(effects)?.uses[0].steps[1]).toMatchObject({ condition: { kind: "standard", condition: "vulnerable" } });
  expect(effects.filter(({ feature }) => feature !== "Bite")).toEqual(BEAR.filter(({ feature }) => feature !== "Bite"));
  expect(screen.queryByRole("header", { name: "Copy of Bear" })).toBeNull();
  expect(screen.getByRole("tab", { name: "Catalogue" }).props.accessibilityState).toMatchObject({ selected: true });
});

test("a new block is made only by Save, without an original or a mode", async () => {
  const made: unknown[] = [];
  const screen = await renderAsGm(inCampaign(<AdversariesRoute />), {
    queries: gmQueries(),
    mutations: {
      [CREATE]: (args) => {
        made.push(args);
        return { customId: "custom-new" };
      },
    },
  });
  await press(screen, "+ New custom adversary");
  expect(screen.queryByRole("radio", { name: /^Replaces/ })).toBeNull();
  await type(screen, "Difficulty", "x");
  await press(screen, "Save");
  expect(screen.getByRole("alert")).toHaveTextContent(/^Difficulty must be a whole number/);
  // The improvised statistics show in the fields that were typed in.
  await press(screen, "Use improvised stats for this tier");
  expect(screen.getByLabelText("Difficulty").props.value).toBe("11");
  await press(screen, "Save");
  expect(made).toHaveLength(1);
  expect(made[0]).not.toHaveProperty("mode");
  expect(made[0]).not.toHaveProperty("basedOn");
});

test("an edited effect is saved with the block's version; the printed features are not sent", async () => {
  const { screen, saved, done } = await openEditor(ash);
  await makeBiteVulnerable(screen);
  await press(screen, "Save");
  expect(saved).toHaveLength(1);
  expect(Object.keys(saved[0].patch)).toEqual(["effects"]);
  expect(saved[0].version).toBe(4);
  expect(biteOf(JSON.parse(saved[0].patch.effects as string) as Entry[])?.uses[0].steps[1]).toMatchObject({ condition: { condition: "vulnerable" } });
  expect(done).toHaveBeenCalledWith("custom-ash-bear");
});

test("effects are added, taken from the book and removed per feature; a wrong one is not sent", async () => {
  const { screen, saved } = await openEditor(ash);
  await press(screen, "Remove the effect of Bite");
  await press(screen, "Use the book’s effect for Bite");
  await press(screen, "Edit the effect of Bite");
  const forms = within(screen.getByTestId("effect-forms"));
  await fireEvent.press(forms.getByRole("button", { name: /^Use 1/ }));
  await fireEvent.press(forms.getByRole("button", { name: /^Step 1/ }));
  await fireEvent.changeText(forms.getByLabelText("Roll, Dice, Plus, Value"), "500");
  await press(screen, "Save");
  expect(saved).toEqual([]);
  expect(screen.getByRole("alert")).toHaveTextContent(/^The effect of Bite: Use 1/);
  await press(screen, "Remove the effect of Bite");
  await press(screen, "Save");
  expect(saved[0].patch).toEqual({ effects: null });
});

test("effects without a feature are listed: given to one, or removed", async () => {
  const lost = { ...ash, effects: JSON.stringify(BEAR.filter(({ feature }) => feature === "Bite").map((entry) => ({ ...entry, feature: "Old Bite" }))) };
  const given = await openEditor(lost);
  expect(given.screen.getByRole("header", { name: "Effects without a feature" })).toBeTruthy();
  await press(given.screen, "Give the effect of Old Bite to Roar");
  expect(given.screen.queryByRole("header", { name: "Effects without a feature" })).toBeNull();
  await press(given.screen, "Save");
  expect((JSON.parse(given.saved[0].patch.effects as string) as Entry[]).map(({ feature }) => feature)).toEqual(["Roar"]);
  await given.screen.unmount();

  const removed = await openEditor(lost);
  await press(removed.screen, "Remove the effect of Old Bite");
  await press(removed.screen, "Save");
  expect(removed.saved[0].patch).toEqual({ effects: null });
});

test("effects that do not read are named and left alone", async () => {
  const { screen, saved } = await openEditor({ ...ash, effects: "{" });
  expect(screen.getByText(/^The stored effects cannot be read/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /effect/ })).toBeNull();
  await type(screen, "Name", "Cinder Bear");
  await press(screen, "Save");
  expect(saved[0].patch).toEqual({ name: "Cinder Bear" });
});

test("a stale save keeps what was typed, takes the new version and can be sent again", async () => {
  let stale = true;
  const { screen, saved, done, becomes } = await openEditor(ash, () => {
    if (stale) throw new ConvexError({ code: "HOMEBREW_CHANGED" });
    return null;
  });
  await type(screen, "Name", "Cinder Bear");
  await press(screen, "Save");
  expect(done).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent(/What you typed is still here\. Check the entry as it is now, then try again\.$/);

  // The other GM's version arrives: its fields show, and what was typed stays.
  stale = false;
  await becomes({ ...ash, version: 5, difficulty: 16 });
  expect(screen.getByLabelText("Name").props.value).toBe("Cinder Bear");
  expect(screen.getByLabelText("Difficulty").props.value).toBe("16");
  expect(screen.getByText(/Changed: Difficulty\./)).toBeTruthy();
  await press(screen, "Show the saved version");
  expect(screen.getByLabelText("Ash Bear stat block")).toBeTruthy();
  await press(screen, "Save");
  expect(saved.map(({ version, patch }) => ({ version, patch }))).toEqual([
    { version: 4, patch: { name: "Cinder Bear" } },
    { version: 5, patch: { name: "Cinder Bear" } },
  ]);
  expect(done).toHaveBeenCalledTimes(1);
});

test("a field both GMs changed waits for a choice", async () => {
  const { screen, saved, becomes } = await openEditor(ash);
  await type(screen, "HP", "9");
  await type(screen, "Feature 2 text", "It roars twice.");
  await becomes({ ...ash, version: 5, hp: 8, features: [features[0], { ...features[1], text: "It roars at you." }] });
  const save = () => screen.getByRole("button", { name: "Save" });
  expect(save().props.accessibilityState).toMatchObject({ disabled: true });
  expect(screen.getByText("You edited HP too. Saved now: 8")).toBeTruthy();
  expect(screen.getByText("It roars at you.")).toBeTruthy();
  await press(screen, "Use the saved HP");
  expect(screen.getByLabelText("HP").props.value).toBe("8");
  await press(screen, "Keep what I typed for Features and effects");
  await press(screen, "Save");
  expect(saved[0]).toMatchObject({ version: 5, patch: { features: [features[0], { ...features[1], text: "It roars twice." }] } });
  expect(Object.keys(saved[0].patch)).toEqual(["features"]);
});

test("Cancel asks once while something is unsaved, and again after more typing", async () => {
  const { screen, done } = await openEditor(ash);
  await type(screen, "Name", "Cinder Bear");
  await press(screen, "Cancel");
  await type(screen, "Name", "Cinder Bears");
  await press(screen, "Cancel");
  expect(done).not.toHaveBeenCalled();
  await press(screen, "Tap again to drop your changes");
  expect(done).toHaveBeenCalledWith();
});

test("every control of the editor is at least 44 pt high", async () => {
  const { screen } = await openEditor(ash);
  const controls = [...screen.getAllByRole("button"), screen.getByLabelText("Name"), screen.getByLabelText("Difficulty"), screen.getByLabelText("Attack modifier")];
  for (const control of controls) expect(StyleSheet.flatten(control.props.style).minHeight).toBeGreaterThanOrEqual(44);
});

test("a block says what it is, and is switched, archived, restored or made homebrew on its version", async () => {
  // Made before homebrew: no key, mode or version.
  const { key: _key, mode: _mode, version: _version, schemaVersion: _schema, ...legacy } = adversaryRow("old-wolf", undefined, { name: "Old Wolf" });
  const gone = adversaryRow("lost-bear", "bear", { name: "Lost Bear", version: 2, archivedAt: 1 });
  const calls: [string, unknown][] = [];
  const answer = (name: string) => (args: unknown) => {
    calls.push([name, args]);
    return { version: 9 };
  };
  const screen = await renderAsGm(inCampaign(<AdversariesRoute />), {
    queries: gmQueries({ [LIST]: [ash, gone, legacy] }),
    mutations: {
      [fn(api.customAdversaries.setMode)]: answer("setMode"),
      [fn(api.customAdversaries.archive)]: answer("archive"),
      [fn(api.customAdversaries.restore)]: answer("restore"),
      [fn(api.customAdversaries.makeHomebrew)]: answer("makeHomebrew"),
    },
  });
  // Off the catalogue's own rows.
  await type(screen, "Search adversaries", "acid burrower");
  await press(screen, "Ash Bear");
  expect(screen.getByText("Homebrew, replaces Bear in this campaign.")).toBeTruthy();
  await press(screen, "Sit beside it");
  await press(screen, "Archive Ash Bear");
  await press(screen, "Lost Bear");
  await press(screen, "Restore Lost Bear");
  await press(screen, "Old Wolf");
  await press(screen, "Make Old Wolf homebrew");
  expect(calls).toEqual([
    ["setMode", { campaignId, customId: "custom-ash-bear", version: 4, mode: "beside" }],
    ["archive", { campaignId, customId: "custom-ash-bear", version: 4 }],
    ["restore", { campaignId, customId: "custom-lost-bear", version: 2 }],
    ["makeHomebrew", { campaignId, customId: "custom-old-wolf" }],
  ]);
});

test("the page links to Homebrew only while its switch is on; off, a block has no homebrew buttons", async () => {
  const on = await renderAsGm(inCampaign(<AdversariesRoute />), { queries: gmQueries() });
  await press(on, "Open Homebrew");
  expect(mockNavigate).toHaveBeenCalledWith(`/campaign/${campaignId}/homebrew`);
  await on.unmount();

  const off = await renderAsGm(inCampaign(<AdversariesRoute />), { queries: gmQueries({ [LIST]: [ash], [fn(api.homebrew.library)]: { enabled: false, entries: [] } }) });
  expect(off.queryByRole("button", { name: "Open Homebrew" })).toBeNull();
  await press(off, "Ash Bear");
  expect(off.queryByRole("button", { name: "Archive Ash Bear" })).toBeNull();
  // The server runs the book's Bear again, so the catalogue shows it.
  await type(off, "Search adversaries", "ash bear");
  expect(off.getByText("0 of 129 shown")).toBeTruthy();
});
