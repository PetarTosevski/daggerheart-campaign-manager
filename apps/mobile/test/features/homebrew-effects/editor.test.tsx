import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, fireEvent, waitFor, within } from "@testing-library/react-native";
import { ConvexError } from "convex/values";
import { StyleSheet } from "react-native";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { homebrewMessages } from "../../../../../src/lib/errors/homebrew";
import { checkDraft, messagesAt } from "../../../../../src/lib/homebrew/editor/check";
import { newEffect } from "../../../../../src/lib/homebrew/editor/starters";
import { featureEffect } from "../../../../../src/lib/srd/feature-effects";
import { api } from "../../../src/convex";
import { EntryScreen } from "../../../src/features/homebrew";
import { fn, renderAsGm, type RenderedScreen } from "../../harness";
import { card, feature, gmQueries, loot, mounted } from "../homebrew-library/fixture";

// Plan homebrew PH2: an entry's effect on the phone, one part per screen, saved as a whole on the entry's live version.

const mockLeave: { on: boolean; blocked: (options: { repeat: () => void }) => void } = { on: false, blocked: () => undefined };
jest.mock("expo-router", () => ({
  useRouter: () => ({ navigate: jest.fn(), push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useNavigation: () => ({ isFocused: () => true }),
  usePreventRemove: (on: boolean, blocked: (options: { repeat: () => void }) => void) => {
    mockLeave.on = on;
    mockLeave.blocked = blocked;
  },
}));
jest.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));
jest.mock("../../../src/features/dashboard", () => ({ DashboardScreen: () => null }));

beforeEach(() => {
  resetMotionTest();
  mockLeave.on = false;
});

/** One use with a cost and three steps, one of them nested. */
const EFFECT = {
  cardId: "get-back-up",
  uses: [
    {
      id: "main",
      name: "Strike",
      activation: { kind: "action" },
      costs: [{ kind: "hope", amount: { kind: "fixed", value: 1 } }],
      targets: { side: "enemy", range: "close", count: { kind: "one" } },
      steps: [
        { kind: "damage", to: "targets", roll: { kind: "dice", dice: { count: { kind: "fixed", value: 1 }, sides: 8 } }, type: "physical" },
        { kind: "optional", id: "push", label: "Push", steps: [{ kind: "markStress", to: "targets", amount: { kind: "fixed", value: 1 } }] },
        { kind: "condition", to: "targets", condition: { kind: "standard", condition: "restrained" }, duration: "temporary" },
      ],
    },
  ],
};
type Effect = typeof EFFECT;
const TEXT = JSON.stringify(EFFECT);
const changed = (change: (effect: Effect) => void): Effect => {
  const copy = JSON.parse(TEXT) as Effect;
  change(copy);
  return copy;
};

type Call = { version: number; change: { field: string; value: string } };

const cardScreen = (offline = false) => mounted(<EntryScreen entryId="card-1" type="card" />, offline);

/** A card the fake server keeps; `screen.rerender(cardScreen())` is the live update arriving. */
function server(effects: string | null = TEXT) {
  let row = card(effects === null ? {} : { effects });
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

const show = (from: ReturnType<typeof server>, update: (args: unknown) => unknown = from.update) =>
  renderAsGm(cardScreen(), { queries: gmQueries(from.queries), mutations: { [fn(api.homebrewCards.update)]: update } });

const forms = (screen: RenderedScreen) => within(screen.getByTestId("effect-forms"));
const panel = (screen: RenderedScreen) => within(screen.getByTestId("homebrew-effects"));

/** Presses buttons one after the other; a pattern matches a row by its start. */
async function press(screen: RenderedScreen, ...names: (string | RegExp)[]) {
  for (const name of names) await fireEvent.press(forms(screen).getByRole("button", { name }));
}

const openForms = (screen: RenderedScreen) => fireEvent.press(panel(screen).getByRole("button", { name: "Edit effects" }));

async function save(screen: RenderedScreen) {
  await press(screen, "Done with the effect");
  await fireEvent.press(panel(screen).getByRole("button", { name: "Save effects" }));
}

const sent = (from: ReturnType<typeof server>): unknown[] => from.calls.map(({ change }) => JSON.parse(change.value) as unknown);

test("a use, a step and a nested step open as their own screens; dice, amounts and conditions are saved in one write", async () => {
  const from = server();
  const screen = await show(from);
  expect(panel(screen).getByText("Use 1: Strike")).toBeTruthy();
  expect(panel(screen).getByText("Action · 1 Hope · 3 steps")).toBeTruthy();
  await openForms(screen);
  await press(screen, /^Use 1: Strike/, /^Step 1/);
  expect(forms(screen).getByRole("header", { name: "Step 1" })).toBeTruthy();
  expect(forms(screen).getByText("Use 1, step 1")).toBeTruthy();
  await fireEvent.press(forms(screen).getByRole("radio", { name: "d12" }));
  await fireEvent.changeText(forms(screen).getByLabelText("Roll, Dice, Count, Value"), "2");
  expect(forms(screen).getByText("Deal 2d12 physical damage to the targets")).toBeTruthy();

  await press(screen, "Back to Use 1: Strike", /^Step 2/, /^Step 1/);
  expect(forms(screen).getByText("Use 1, step 2, step 1")).toBeTruthy();
  await fireEvent.changeText(forms(screen).getByLabelText("Amount, Value"), "3");
  await press(screen, "Back to Step 2", "Back to Use 1: Strike", /^Step 3/);
  await fireEvent.press(forms(screen).getByRole("button", { name: /^Duration/ }));
  await press(screen, "Scene");
  expect(forms(screen).getByRole("header", { name: "Step 3" })).toBeTruthy();
  await press(screen, "Back to Effects, the whole effect");
  await save(screen);
  await waitFor(() => expect(from.calls).toHaveLength(1));
  expect(from.calls[0].version).toBe(3);
  expect(sent(from)).toEqual([
    changed(({ uses: [use] }) => {
      const [damage, optional, condition] = use.steps;
      Object.assign(damage, { roll: { kind: "dice", dice: { count: { kind: "fixed", value: 2 }, sides: 12 } } });
      Object.assign(optional, { steps: [{ kind: "markStress", to: "targets", amount: { kind: "fixed", value: 3 } }] });
      Object.assign(condition, { duration: "scene" });
    }),
  ]);
  await screen.rerender(cardScreen());
  expect(panel(screen).queryByText("Changed, not saved yet.")).toBeNull();
});

test("steps move, are copied and removed with buttons, and a new step is picked by its kind and opens", async () => {
  const from = server();
  const screen = await show(from);
  await openForms(screen);
  await press(screen, /^Use 1: Strike/, "Move Use 1, step 3 up", "Duplicate Use 1, step 1", "Remove Use 1, step 4");
  expect(forms(screen).getByRole("button", { name: "Move Use 1, step 1 up" })).toBeDisabled();
  await press(screen, "Add a step to Steps");
  await fireEvent.changeText(forms(screen).getByLabelText("Search"), "mark stress");
  await press(screen, "Mark stress");
  expect(forms(screen).getByRole("header", { name: "Step 4" })).toBeTruthy();
  await press(screen, "Back to Use 1: Strike", "Back to Effects");
  await save(screen);
  await waitFor(() => expect(from.calls).toHaveLength(1));
  const { steps } = EFFECT.uses[0];
  const [saved] = sent(from) as Effect[];
  expect(saved.uses[0].steps.slice(0, 3)).toEqual([steps[0], steps[0], steps[2]]);
  expect(saved.uses[0].steps[3]).toMatchObject({ kind: "markStress", amount: { kind: "fixed", value: 1 } });
});

test("an entry without effects gets some from a starting point, with a trigger, a limit and a requirement, and is tried before saving", async () => {
  const from = server(null);
  const screen = await show(from);
  expect(panel(screen).getByText(/^No effects/)).toBeTruthy();
  await fireEvent.press(panel(screen).getByRole("radio", { name: "Reaction" }));
  await fireEvent.press(panel(screen).getByRole("button", { name: "Add effects" }));
  await press(screen, /^Use 1: Reaction/, "Add a part to When it can be used", "Use limit");
  await press(screen, "Back to Use 1: Reaction", "Add a part to When it can be used", "Requirements", "Add a requirement to Requirements", "Stress full");
  // A small part stands on the use's own screen.
  expect(forms(screen).getByRole("header", { name: "Use 1: Reaction" })).toBeTruthy();
  await press(screen, "Back to Effects", "Add a starting use", "Heal", "Back to Effects", /^Try it/);
  await fireEvent.changeText(forms(screen).getByLabelText("Sample dice, in the order they come up"), "0");
  expect(forms(screen).getByRole("button", { name: "Run it" })).toBeDisabled();
  await fireEvent.changeText(forms(screen).getByLabelText("Sample dice, in the order they come up"), "6, 5");
  await press(screen, "Run it");
  expect(forms(screen).getByText(/Would not run\. A requirement is not met/)).toBeTruthy();
  expect(forms(screen).getByText(/Pays 1 Hope$/)).toBeTruthy();
  await press(screen, "Back to Effects");
  await save(screen);
  await waitFor(() => expect(from.calls).toHaveLength(1));
  const start = newEffect({ cardId: "get-back-up" }, "reaction") as { uses: Record<string, unknown>[] };
  const heal = newEffect({ cardId: "get-back-up" }, "heal") as typeof start;
  expect(sent(from)).toEqual([{ ...start, uses: [{ ...start.uses[0], limit: { per: "rest" }, requires: [{ kind: "stressFull" }] }, heal.uses[0]] }]);
});

test("a condition's ending and escape, a step's only-when list and a choice with options are added and ordered", async () => {
  const from = server();
  const screen = await show(from);
  await openForms(screen);
  await press(screen, /^Use 1:/, /^Step 3/, "Add a part", "Ends on", "Add an ending to Ends on", "Bearer attacks");
  await press(screen, "Add a part", "Escape", "Back to Step 3");
  await press(screen, "Add a part", "Only when", "Add a condition to Only when", "Hit", "Add a condition to Only when", "Success", "Move Use 1, step 3, condition 2 up");
  await press(screen, "Back to Use 1: Strike", "Add a step to Steps", "Choose");
  await fireEvent.changeText(forms(screen).getByLabelText("Label"), "Fire or ice");
  await press(screen, "Add an option to Options");
  expect(forms(screen).getByRole("header", { name: "Option 1" })).toBeTruthy();
  await fireEvent.changeText(forms(screen).getByLabelText("Label"), "Fire");
  await press(screen, "Back to Step 4", "Back to Use 1: Strike", "Back to Effects");
  await save(screen);
  await waitFor(() => expect(from.calls).toHaveLength(1));
  const { steps } = (sent(from) as Effect[])[0].uses[0];
  expect(steps[2]).toEqual({ ...EFFECT.uses[0].steps[2], endsOn: ["bearerAttacks"], escape: {}, when: ["success", "hit"] });
  expect(steps[3]).toMatchObject({ kind: "choose", label: "Fire or ice", options: [{ id: "option", label: "Fire", steps: [] }] });
});

test("a wrong value shows the shared message on its field, says where from outside, and keeps Save off", async () => {
  const from = server();
  const screen = await show(from);
  await openForms(screen);
  await press(screen, /^Use 1: Strike/, /^Step 1/);
  await fireEvent.changeText(forms(screen).getByLabelText("Roll, Dice, Count, Value"), "500");
  const wrong = changed(({ uses: [use] }) => Object.assign(use.steps[0], { roll: { kind: "dice", dice: { count: { kind: "fixed", value: 500 }, sides: 8 } } }));
  const messages = messagesAt(checkDraft("card", wrong), ["uses", 0, "steps", 0, "roll", "dice", "count", "value"]);
  expect(messages.length).toBeGreaterThan(0);
  expect(forms(screen).getByText(messages.join(" "))).toBeTruthy();
  await press(screen, "Back to Use 1: Strike");
  expect(forms(screen).getByRole("button", { name: /^Step 1\. .*to fix inside$/ })).toBeTruthy();
  await press(screen, "Back to Effects", "Done with the effect");
  expect(panel(screen).getByRole("button", { name: "Save effects" })).toBeDisabled();

  // The message on the entry's screen opens the step it is about.
  await fireEvent.press(panel(screen).getAllByRole("button", { name: /^Use 1 “Strike”, step 1/ })[0]);
  expect(forms(screen).getByRole("header", { name: "Step 1" })).toBeTruthy();
  const count = forms(screen).getByLabelText("Roll, Dice, Count, Value");
  await fireEvent.changeText(count, "-");
  expect(count.props.value).toBe("-");
  expect(forms(screen).getByText("Must be a number.")).toBeTruthy();
  await fireEvent.changeText(count, "2");
  await press(screen, "Back to Use 1: Strike", "Back to Effects");
  await save(screen);
  await waitFor(() => expect(from.calls).toHaveLength(1));
});

test("Android's back button goes one screen back, then closes; the draft stays", async () => {
  const screen = await show(server());
  await openForms(screen);
  await press(screen, /^Use 1: Strike/);
  await fireEvent.changeText(forms(screen).getByLabelText("Name"), "Smite");
  const goBack = () => fireEvent(screen.getByTestId("effect-forms"), "requestClose");
  await goBack();
  expect(forms(screen).getByRole("header", { name: "Effects" })).toBeTruthy();
  expect(forms(screen).getByText("Not saved yet. Press Done, then Save effects.")).toBeTruthy();
  await goBack();
  expect(screen.queryByTestId("effect-forms")).toBeNull();
  expect(panel(screen).getByText("Use 1: Smite")).toBeTruthy();
  await fireEvent.press(panel(screen).getByRole("button", { name: "Discard changes to the effects" }));
  expect(panel(screen).getByText("Use 1: Strike")).toBeTruthy();
});

/** Renames the first use and goes back to the entry. */
async function rename(screen: RenderedScreen, name: string) {
  await openForms(screen);
  await press(screen, /^Use 1:/);
  await fireEvent.changeText(forms(screen).getByLabelText("Name"), name);
  await press(screen, "Back to Effects", "Done with the effect");
}

test("a stale version or a lost write keeps the draft, says why, and the next save goes through", async () => {
  const from = server();
  let tries = 0;
  const screen = await show(from, (args) => {
    tries += 1;
    if (tries === 1) {
      from.edit({ level: 2 });
      throw new ConvexError({ code: "HOMEBREW_CHANGED" });
    }
    if (tries === 2) throw new Error("socket closed");
    return from.update(args);
  });
  await rename(screen, "Smite");
  const saveButton = () => panel(screen).getByRole("button", { name: "Save effects" });
  await fireEvent.press(saveButton());
  expect(await panel(screen).findByRole("alert")).toHaveTextContent(/The effects were not saved\. The reason is above.*What you typed is still here\./);
  expect(screen.getAllByRole("alert")[0]).toHaveTextContent(new RegExp(homebrewMessages.HOMEBREW_CHANGED));
  await screen.rerender(cardScreen());
  expect(panel(screen).getByText("Use 1: Smite")).toBeTruthy();
  await fireEvent.press(saveButton());
  expect(await panel(screen).findByRole("alert")).toBeTruthy();
  await fireEvent.press(saveButton());
  await waitFor(() => expect(from.calls).toHaveLength(1));
  expect(from.calls[0].version).toBe(4);
  expect(sent(from)).toEqual([changed(({ uses: [use] }) => Object.assign(use, { name: "Smite" }))]);
});

test("offline the forms stay open and saving waits; back online the draft is saved", async () => {
  const from = server();
  const screen = await show(from);
  await screen.rerender(cardScreen(true));
  await rename(screen, "Smite");
  expect(panel(screen).getByText(/^Offline: .* What you typed is still here\.$/)).toBeTruthy();
  expect(panel(screen).getByRole("button", { name: "Save effects" })).toBeDisabled();
  await screen.rerender(cardScreen());
  await fireEvent.press(panel(screen).getByRole("button", { name: "Save effects" }));
  await waitFor(() => expect(from.calls).toHaveLength(1));
});

test("effects someone else saved meanwhile are never overwritten without a choice", async () => {
  const from = server();
  const screen = await show(from);
  await rename(screen, "Mine");
  from.edit({ effects: JSON.stringify(changed(({ uses: [use] }) => Object.assign(use, { name: "Theirs" }))) });
  await screen.rerender(cardScreen());
  expect(panel(screen).getByText("Use 1: Mine")).toBeTruthy();
  expect(panel(screen).getByText("Use 1: Theirs")).toBeTruthy();
  expect(panel(screen).getByRole("button", { name: "Save effects" })).toBeDisabled();
  await fireEvent.press(panel(screen).getByRole("button", { name: "Keep my effects" }));
  await fireEvent.press(panel(screen).getByRole("button", { name: "Save effects" }));
  await waitFor(() => expect(from.calls.map(({ version }) => version)).toEqual([4]));
  await screen.rerender(cardScreen());

  await rename(screen, "Mine again");
  from.edit({ effects: TEXT });
  await screen.rerender(cardScreen());
  await fireEvent.press(panel(screen).getByRole("button", { name: "Use the saved effects" }));
  expect(panel(screen).getByText("Use 1: Strike")).toBeTruthy();
  expect(from.calls).toHaveLength(1);
});

test("a save by someone else while the forms are open and nothing is edited shows at once, and a step it removed closes", async () => {
  const from = server();
  const screen = await show(from);
  await openForms(screen);
  await press(screen, /^Use 1: Strike/, /^Step 3/);
  from.edit({ effects: JSON.stringify(changed(({ uses: [use] }) => use.steps.splice(1))) });
  await screen.rerender(cardScreen());
  expect(forms(screen).getByRole("header", { name: "Use 1: Strike" })).toBeTruthy();
});

test("a stored text that is no effect is left alone; a part the forms do not know is kept, named and removable", async () => {
  const from = server("{broken");
  const broken = await show(from);
  expect(panel(broken).getByText(/^The stored effect is not valid JSON\. It is kept as it is/)).toBeTruthy();
  expect(panel(broken).queryByRole("button")).toBeNull();
  await broken.unmount();

  const odd = server(JSON.stringify({ ...EFFECT, uses: [{ ...EFFECT.uses[0], glow: 1 }] }));
  const screen = await show(odd);
  await rename(screen, "Smite");
  expect(panel(screen).getByRole("button", { name: "Save effects" })).toBeDisabled();
  await openForms(screen);
  await press(screen, "Remove uses[0].glow");
  await save(screen);
  await waitFor(() => expect(sent(odd)).toEqual([changed(({ uses: [use] }) => Object.assign(use, { name: "Smite" }))]));
});

test("leaving with unsaved effects or printed fields asks first", async () => {
  const screen = await show(server());
  expect(mockLeave.on).toBe(false);
  await fireEvent.changeText(screen.getByLabelText("Card text"), "Half a sentence");
  await rename(screen, "Smite");
  expect(mockLeave.on).toBe(true);
  const repeat = jest.fn();
  const leave = () => act(() => mockLeave.blocked({ repeat }));
  await leave();
  expect(screen.getByText("Your changes to the printed fields and the effects are not saved. If you leave now, they are lost.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Keep editing" }));
  expect(repeat).not.toHaveBeenCalled();
  expect(panel(screen).getByText("Use 1: Smite")).toBeTruthy();
  await leave();
  await fireEvent.press(screen.getByRole("button", { name: "Leave without saving" }));
  expect(repeat).toHaveBeenCalledTimes(1);
  expect(mockLeave.on).toBe(false);
});

test("a feature's trigger is chosen; a built-in feature says what saving does", async () => {
  const calls: Call[] = [];
  const rally = feature({ basedOn: "class:bard:rally", mode: "replace", effects: JSON.stringify(featureEffect("class:bard:rally")) });
  const screen = await renderAsGm(mounted(<EntryScreen entryId="feature-1" type="feature" />), {
    queries: gmQueries({ [fn(api.homebrewFeatures.list)]: { enabled: true, features: [rally] } }),
    mutations: {
      [fn(api.homebrewFeatures.update)]: (args) => {
        calls.push(args as Call);
        return { version: 2 };
      },
    },
  });
  expect(panel(screen).getByText(/^Rally runs on built-in code\. A new name or text keeps that/)).toBeTruthy();
  await openForms(screen);
  await press(screen, "Add a starting use", "Reaction");
  await fireEvent.press(forms(screen).getByRole("button", { name: /^Activation, Trigger: kind/ }));
  await fireEvent.changeText(forms(screen).getByLabelText("Search"), "ally would take damage");
  await press(screen, "When ally would take damage");
  await press(screen, "Back to Effects", "Done with the effect");
  expect(panel(screen).getByText(/Saving these effects switches it off\.$/)).toBeTruthy();
  await fireEvent.press(panel(screen).getByRole("button", { name: "Save effects" }));
  await waitFor(() => expect(calls).toHaveLength(1));
  const saved = JSON.parse(calls[0].change.value) as { uses: { activation: unknown }[] };
  expect(saved.uses[saved.uses.length - 1].activation).toEqual({ kind: "reaction", trigger: { kind: "whenAllyWouldTakeDamage", range: "melee" } });
});

test("an item's new effect names its feature", async () => {
  const calls: Call[] = [];
  const screen = await renderAsGm(mounted(<EntryScreen entryId="loot-1" type="item" />), {
    queries: gmQueries({ [fn(api.homebrewItems.list)]: { enabled: true, items: [loot()] } }),
    mutations: {
      [fn(api.homebrewItems.update)]: (args) => {
        calls.push(args as Call);
        return { version: 2 };
      },
    },
  });
  await fireEvent.press(panel(screen).getByRole("radio", { name: "Passive" }));
  await fireEvent.press(panel(screen).getByRole("button", { name: "Add effects" }));
  await save(screen);
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(JSON.parse(calls[0].change.value)).toMatchObject({ featureId: "item:hb-moon-draught:feature", owner: "hb-moon-draught", uses: [{ id: "passive" }] });
});

test("every control on every kind of screen is 44 pt high and has a name", async () => {
  const screen = await show(server());
  await openForms(screen);
  const check = () => {
    const controls = [...forms(screen).queryAllByRole("button"), ...forms(screen).queryAllByRole("radio"), ...forms(screen).queryAllByRole("switch")];
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) expect(StyleSheet.flatten(control.props.style).minHeight).toBeGreaterThanOrEqual(44);
  };
  check();
  await press(screen, /^Use 1/);
  check();
  expect(StyleSheet.flatten(forms(screen).getByLabelText("Name").props.style).minHeight).toBeGreaterThanOrEqual(44);
  await press(screen, "Add a step to Steps");
  check();
  await press(screen, "Damage");
  check();
  expect(StyleSheet.flatten(forms(screen).getByLabelText(/Count, Value$/).props.style).minHeight).toBeGreaterThanOrEqual(44);
});

test("in an archived campaign the effect can be read, not changed", async () => {
  const from = server();
  const queries = gmQueries(from.queries);
  const screen = await renderAsGm(cardScreen(), { queries: { ...queries, [fn(api.campaigns.get)]: { ...(queries[fn(api.campaigns.get)] as object), archived: true } } });
  expect(panel(screen).queryByRole("button", { name: "Save effects" })).toBeNull();
  await fireEvent.press(panel(screen).getByRole("button", { name: "Look at the effects" }));
  await press(screen, /^Use 1: Strike/);
  expect(forms(screen).getByLabelText("Name").props.editable).toBe(false);
  expect(forms(screen).queryByRole("button", { name: /^(Add|Move|Remove|Duplicate)/ })).toBeNull();
});
