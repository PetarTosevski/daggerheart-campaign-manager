import { beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent } from "@testing-library/react-native";

// First: it mocks reanimated for every screen imported below.
import { resetMotionTest } from "../../theme/mock-reanimated";
import AdversariesRoute from "../../../app/campaign/[campaignId]/(gm)/adversaries";
import EncounterRoute from "../../../app/campaign/[campaignId]/(gm)/adversaries/[encounterId]";
import { api, type Id } from "../../../src/convex";
import { CustomEditor } from "../../../src/features/adversaries/editor";
import { StatBlock } from "../../../src/features/adversaries/stat-block";
import type { CustomAdversary } from "../../../src/features/adversaries/types";
import { fn, renderAsGm } from "../../harness";
import { bearInstance, encounterView, gmQueries, inCampaign } from "../adversaries/fixture";

import { adversaryRow, campaignId } from "./fixture";

// Plan homebrew HB19: the GM's phone shows the campaign's version of an adversary, and its editor keeps what it does
// not show (effects, mode).

const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({ encounterId: "encounter-1" }),
}));

jest.mock("expo-crypto", () => ({ randomUUID: () => "11111111-1111-4111-8111-111111111111" }));

beforeEach(() => {
  resetMotionTest();
});

const dire = adversaryRow("dire-bear", "bear", {
  name: "Dire Bear",
  version: 4,
  effects: JSON.stringify([{ adversaryId: "bear", feature: "Overwhelming Force", uses: [] }]),
  features: [
    { name: "Overwhelming Force", kind: "passive", text: "It pushes." },
    { name: "Rage", kind: "action", text: "It rages.", countdown: 4 },
  ],
});

const LIST = fn(api.customAdversaries.list);

test("the catalogue lists a replaced adversary once, as the campaign's version", async () => {
  const lost = adversaryRow("lost-wolf", undefined, { name: "Lost Wolf", archivedAt: 1 });
  const screen = await renderAsGm(inCampaign(<AdversariesRoute />), { queries: gmQueries({ [LIST]: [dire, lost] }) });
  await fireEvent.changeText(screen.getByLabelText("Search adversaries"), "dire bear");
  expect(screen.getByText("1 of 129 shown")).toBeTruthy();
  expect(screen.getByText("Tier 1 Bruiser · Homebrew")).toBeTruthy();
  // The custom list opens an archived block without a way to add it.
  await fireEvent.press(screen.getByRole("button", { name: "Lost Wolf" }));
  expect(screen.getAllByText("Tier 1 Bruiser · Homebrew · Archived").length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Add Lost Wolf to an encounter" })).toBeNull();
});

test("the tracker's stat block for a replaced book entry is the campaign's", async () => {
  const queries = { ...gmQueries({ [LIST]: [dire] }), [fn(api.encounters.get)]: encounterView("running", [bearInstance({ name: "Dire Bear", label: "Dire Bear" })]) };
  const screen = await renderAsGm(inCampaign(<EncounterRoute />), { queries });
  await fireEvent.press(screen.getByRole("button", { name: "Stat block" }));
  expect(screen.getByLabelText("Dire Bear stat block")).toBeTruthy();
  expect(screen.getByText("Tier 1 Bruiser · Homebrew")).toBeTruthy();
  expect(screen.getByText("Rage - Action · Countdown (4)")).toBeTruthy();
});

const LIBRARY = fn(api.homebrew.library);
const effect = (feature: string) => ({ adversaryId: "bear", feature, uses: [] });

/** The editor on `block`; `saved` collects what Save sends. */
async function openEditor(block: ReturnType<typeof adversaryRow>, enabled: boolean | "loading" = true) {
  const saved: { patch: Record<string, unknown>; version?: number }[] = [];
  const done = jest.fn();
  const screen = await renderAsGm(
    <CustomEditor campaignId={campaignId as Id<"campaigns">} custom={block as unknown as CustomAdversary} onDone={done} />,
    {
      queries: enabled === "loading" ? {} : { [LIBRARY]: { enabled, entries: [] } },
      mutations: {
        [fn(api.customAdversaries.update)]: (args) => {
          saved.push(args as (typeof saved)[number]);
          return null;
        },
      },
    },
  );
  const save = () => fireEvent.press(screen.getByRole("button", { name: "Save" }));
  return { screen, saved, done, save };
}

test("saving sends only the changed fields and the version, so effects and mode stay", async () => {
  const { screen, saved, done, save } = await openEditor(dire);
  await fireEvent.changeText(screen.getByLabelText("Name"), "Elder Bear");
  await fireEvent.changeText(screen.getByLabelText("Attack modifier"), "+3");
  await fireEvent.changeText(screen.getByLabelText("Feature 2 countdown"), "6");
  await save();
  expect(saved).toEqual([
    {
      campaignId,
      customId: "custom-dire-bear",
      version: 4,
      patch: { name: "Elder Bear", attack: { ...dire.attack, modifier: 3 }, features: [dire.features[0], { ...dire.features[1], countdown: 6 }] },
    },
  ]);
  expect(done).toHaveBeenCalledTimes(1);
});

test("a feature's effect follows a rename and a move, and goes with a removed feature", async () => {
  const both = { ...dire, effects: JSON.stringify([effect("Overwhelming Force"), effect("Rage")]) };
  const moved = await openEditor(both);
  await fireEvent.changeText(moved.screen.getByLabelText("Feature 2 name"), "Fury");
  await fireEvent.press(moved.screen.getByRole("button", { name: "Move feature 2 up" }));
  expect(moved.screen.getByLabelText("Feature 1 name").props.value).toBe("Fury");
  expect(moved.screen.getByLabelText("Feature 1 countdown").props.value).toBe("4");
  // Renamed after the move: the link is by position, not by the stored name.
  await fireEvent.changeText(moved.screen.getByLabelText("Feature 2 name"), "Shove");
  await moved.save();
  expect(moved.saved[0].version).toBe(4);
  expect((moved.saved[0].patch.features as { name: string }[]).map((f) => f.name)).toEqual(["Fury", "Shove"]);
  expect(JSON.parse(moved.saved[0].patch.effects as string)).toEqual([effect("Shove"), effect("Fury")]);
  await moved.screen.unmount();

  const removed = await openEditor(both);
  await fireEvent.press(removed.screen.getByRole("button", { name: "Remove feature 1" }));
  await removed.save();
  expect(JSON.parse(removed.saved[0].patch.effects as string)).toEqual([effect("Rage")]);
  await removed.screen.unmount();

  // The last effect gone: null clears the stored text.
  const last = await openEditor(dire);
  await fireEvent.press(last.screen.getByRole("button", { name: "Remove feature 1" }));
  await last.save();
  expect(last.saved[0].patch.effects).toBeNull();
});

test("effects are sent only where the server takes them: not with homebrew off, and Save waits for the answer", async () => {
  const off = await openEditor(dire, false);
  await fireEvent.changeText(off.screen.getByLabelText("Feature 1 name"), "Shove");
  await off.save();
  expect(off.saved[0].patch).not.toHaveProperty("effects");
  await off.screen.unmount();

  const loading = await openEditor(dire, "loading");
  expect(loading.screen.getByRole("button", { name: "Save" }).props.accessibilityState).toMatchObject({ disabled: true });
  await loading.screen.unmount();

  // Effects that do not read are left alone.
  const broken = await openEditor({ ...dire, effects: "{" });
  await fireEvent.press(broken.screen.getByRole("button", { name: "Remove feature 1" }));
  await broken.save();
  expect(broken.saved[0].patch).not.toHaveProperty("effects");
});

test("a dice attack bonus and a printed countdown are saved as text; anything else is refused", async () => {
  const { screen, saved, save } = await openEditor(dire);
  await fireEvent.changeText(screen.getByLabelText("Attack modifier"), "2d4");
  await fireEvent.changeText(screen.getByLabelText("Feature 2 countdown"), "Loop 1d6");
  await save();
  // The stored form is the printed one, "Countdown (Loop 1d6)" (`readCountdown`).
  expect(screen.getByRole("alert")).toHaveTextContent(/The countdown of Rage must be .*Countdown \(Loop 1d6\)/);
  expect(saved).toEqual([]);
  await fireEvent.changeText(screen.getByLabelText("Feature 2 countdown"), "Countdown (Loop 1d6)");
  await save();
  expect(saved[0].patch).toEqual({
    attack: { ...dire.attack, modifier: "+2d4" },
    features: [dire.features[0], { ...dire.features[1], countdown: "Countdown (Loop 1d6)" }],
  });
  await screen.unmount();

  // Stored text opens as it is, and saving something else does not touch it.
  const loop = { name: "Rage", kind: "action" as const, text: "It rages.", countdown: "Countdown (Loop 1d6)" };
  const block = adversaryRow("dire-bear", "bear", { attack: { ...dire.attack, modifier: "+2d4" }, features: [loop] });
  const again = await openEditor(block);
  expect(again.screen.getByLabelText("Attack modifier").props.value).toBe("+2d4");
  expect(again.screen.getByLabelText("Feature 1 countdown").props.value).toBe("Countdown (Loop 1d6)");
  await fireEvent.changeText(again.screen.getByLabelText("Name"), "Elder Bear");
  await again.save();
  expect(again.saved[0].patch).toEqual({ name: "Elder Bear" });
  await again.screen.unmount();

  const shown = await renderAsGm(<StatBlock block={block} />);
  expect(shown.getByText(/\+2d4 · Claw: Melee/)).toBeTruthy();
  expect(shown.getByText("Rage - Action · Countdown (Loop 1d6)")).toBeTruthy();
});
