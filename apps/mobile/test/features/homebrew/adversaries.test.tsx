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

test("saving sends only the changed fields and the version, so effects and mode stay", async () => {
  const calls: unknown[] = [];
  const done = jest.fn();
  const custom = dire as unknown as CustomAdversary;
  const screen = await renderAsGm(<CustomEditor campaignId={campaignId as Id<"campaigns">} custom={custom} onDone={done} />, {
    mutations: {
      [fn(api.customAdversaries.update)]: (args) => {
        calls.push(args);
        return null;
      },
    },
  });
  await fireEvent.changeText(screen.getByLabelText("Name"), "Elder Bear");
  await fireEvent.changeText(screen.getByLabelText("Attack modifier"), "+3");
  await fireEvent.changeText(screen.getByLabelText("Feature 2 countdown"), "6");
  await fireEvent.press(screen.getByRole("button", { name: "Save" }));
  expect(calls).toEqual([
    {
      campaignId,
      customId: "custom-dire-bear",
      version: 4,
      patch: { name: "Elder Bear", attack: { ...dire.attack, modifier: 3 }, features: [dire.features[0], { ...dire.features[1], countdown: 6 }] },
    },
  ]);
  expect(done).toHaveBeenCalledTimes(1);
});

test("a dice attack bonus and a printed countdown show as text, and are never turned into a number", async () => {
  // The stored shape HB16 widens: the bonus as printed dice, the countdown as its label.
  const loop = { name: "Rage", kind: "action" as const, text: "It rages.", countdown: "Countdown (Loop 1d6)" };
  const block = { ...dire, attack: { ...dire.attack, modifier: "+2d4" }, features: [loop] };
  const screen = await renderAsGm(<CustomEditor campaignId={campaignId as Id<"campaigns">} custom={block as unknown as CustomAdversary} onDone={() => {}} />);
  expect(screen.getByLabelText("Attack modifier").props.value).toBe("+2d4");
  expect(screen.getByLabelText("Feature 1 countdown").props.value).toBe("Countdown (Loop 1d6)");
  await fireEvent.changeText(screen.getByLabelText("Attack modifier"), "+1d6");
  expect(screen.getByLabelText("Attack modifier").props.value).toBe("+1d6");
  await screen.unmount();

  const shown = await renderAsGm(<StatBlock block={block} />);
  expect(shown.getByText(/\+2d4 · Claw: Melee/)).toBeTruthy();
  expect(shown.getByText("Rage - Action · Countdown (Loop 1d6)")).toBeTruthy();
});
