import { beforeEach, expect, jest, test } from "@jest/globals";
import { fireEvent } from "@testing-library/react-native";

// First: it mocks reanimated for every screen imported below.
import { resetMotionTest } from "../../theme/mock-reanimated";
import EncounterRoute from "../../../app/campaign/[campaignId]/(gm)/adversaries/[encounterId]";
import { api } from "../../../src/convex";
import { staleNumbers } from "../../../src/features/adversaries/stale-numbers";
import { fn, renderAsGm } from "../../harness";
import { adversaryRow } from "../homebrew/fixture";

import { bearInstance, campaignId, encounterView, gmQueries, inCampaign } from "./fixture";

// User answer Q7 a: an edit reaches a running adversary's attack and features at once, its numbers only on this click.

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => ({ encounterId: "encounter-1" }),
}));
jest.mock("expo-crypto", () => ({ randomUUID: () => "11111111-1111-4111-8111-111111111111" }));

beforeEach(() => {
  resetMotionTest();
});

const GET = fn(api.encounters.get);
const LIST = fn(api.customAdversaries.list);
const BLOCKS = fn(api.encounterTracking.customBlocks);
const stats = { difficulty: 14, major: 9, severe: 17, hpMax: 7, stressMax: 2 };
/** Difficulty 13, thresholds 8/16, HP 6, Stress 2. */
const ash = adversaryRow("ash-bear", "bear", { name: "Bear", attack: { modifier: 5, name: "Burning Claw", range: "Melee", damage: "1d12 phy" } });

test("a replaced book adversary shows its new attack at once and offers its new numbers", async () => {
  const calls: unknown[] = [];
  const screen = await renderAsGm(inCampaign(<EncounterRoute />), {
    // The copy kept the book's name, type and tier: only the library says that it replaces the Bear.
    queries: gmQueries({ [LIST]: [ash], [GET]: encounterView("running", [bearInstance()]) }),
    mutations: {
      [fn(api.encounterTracking.updateNumbers)]: (args) => {
        calls.push(args);
        return { stats: { difficulty: 13, major: 8, severe: 16, hpMax: 6, stressMax: 2 }, hp: 0, stress: 0 };
      },
    },
  });
  await fireEvent.press(screen.getByRole("button", { name: "Stat block" }));
  expect(screen.getByText(/\+5 · Burning Claw/)).toBeTruthy();
  expect(screen.getByText("Difficulty 14 · Thresholds 9/17")).toBeTruthy();
  expect(screen.getByText("The stat block changed: Difficulty 14 → 13, Thresholds 9/17 → 8/16, HP 7 → 6.")).toBeTruthy();
  expect(calls).toEqual([]);
  await fireEvent.press(screen.getByRole("button", { name: "Update Bear’s numbers" }));
  expect(calls).toEqual([{ campaignId, instanceId: "instance-1", idempotencyKey: "11111111-1111-4111-8111-111111111111" }]);
});

test("a custom block's instance offers them too; the book's own never does, and reads no blocks", async () => {
  const custom = bearInstance({ source: { kind: "custom", customId: ash._id } });
  const screen = await renderAsGm(inCampaign(<EncounterRoute />), { queries: gmQueries({ [BLOCKS]: [ash], [GET]: encounterView("running", [custom]) }) });
  expect(screen.getByRole("button", { name: "Update Bear’s numbers" })).toBeTruthy();
  await screen.unmount();

  const book = await renderAsGm(inCampaign(<EncounterRoute />), { queries: gmQueries({ [GET]: encounterView("running", [bearInstance({ stats: { ...stats, difficulty: 20 } })]) }) });
  expect(book.queryByRole("button", { name: "Update Bear’s numbers" })).toBeNull();
  expect(book.client.subscribed).not.toContain(LIST);
});

test("only what differs is named; a Minion group keeps its size", () => {
  const block = { type: "Bruiser" as const, difficulty: 14, thresholds: { major: null, severe: null }, hp: 7, stress: 3 };
  expect(staleNumbers({ stats }, block)).toEqual(["Thresholds 9/17 → None", "Stress 2 → 3"]);
  expect(staleNumbers({ stats: { ...stats, major: null, severe: null, hpMax: 4, stressMax: 3 }, minionCount: 5 }, { ...block, type: "Minion", hp: 1 })).toEqual([]);
});
