import "./mocks";
import { beforeEach, expect, test } from "@jest/globals";
import { fireEvent, waitFor } from "@testing-library/react-native";
import { ConvexError } from "convex/values";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { CombatEditTools } from "../../../src/features/combat-map/edit/edit-tools";
import { api, type Id } from "../../../src/convex";
import { CampaignProvider } from "../../../src/shell/campaign-provider";
import { fn, renderAsGm } from "../../harness";
import { campaignSummary } from "../../harness/records";
import { campaignId, editSlotQueries, liveLayout, playerViewOk } from "./fixtures";

// dcm-5rhs.22 (MF2 on the phone): Huge in every size list, and the draft choice before generating on a map with a draft.

beforeEach(() => {
  resetMotionTest();
});

const id = campaignId as Id<"campaigns">;
const live = liveLayout({});
const status = { draftId: "map-draft" as Id<"combatMaps">, mapId: live._id, since: 1 };
const result = { mapId: live._id, saved: true, drawnBy: "keywords" as const, claude: "unavailable" as const };

function editor() {
  return <CombatEditTools campaignId={id} isGm layout={live} view={playerViewOk()} />;
}

async function describeScene(screen: Awaited<ReturnType<typeof renderAsGm>>) {
  await fireEvent.changeText(screen.getByLabelText("Describe the battlefield"), "A ruined chapel");
}

test("the Scene sizes include Huge, and a Huge generate sends size huge", async () => {
  const calls: unknown[] = [];
  const screen = await renderAsGm(editor(), {
    queries: { ...editSlotQueries(live), [fn(api.combatMapDraft.status)]: null },
    actions: {
      [fn(api.combatMapGenerate.generate)]: (args) => {
        calls.push(args);
        return result;
      },
    },
  });
  await describeScene(screen);
  await fireEvent.press(screen.getByRole("button", { name: "Huge" }));
  await fireEvent.press(screen.getByRole("button", { name: "Generate map" }));
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toEqual({ campaignId: id, mapId: live._id, prompt: "A ruined chapel", size: "huge" });
  expect(screen.queryByTestId("combat-generate-draft-choice")).toBeNull();
});

test("with a draft, Generate asks first; Cancel sends nothing", async () => {
  const calls: unknown[] = [];
  const screen = await renderAsGm(editor(), {
    queries: { ...editSlotQueries(live), [fn(api.combatMapDraft.status)]: status },
    actions: {
      [fn(api.combatMapGenerate.generate)]: (args) => {
        calls.push(args);
        return result;
      },
    },
  });
  await describeScene(screen);
  await fireEvent.press(screen.getByRole("button", { name: "Generate map" }));
  expect(screen.getByTestId("combat-generate-draft-choice")).toBeTruthy();
  expect(calls).toEqual([]);
  await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByTestId("combat-generate-draft-choice")).toBeNull();
  expect(calls).toEqual([]);
});

test.each([
  ["Discard the draft", "published"],
  ["Generate into the draft", "draft"],
] as const)("%s sends target %s", async (label, target) => {
  const calls: unknown[] = [];
  const screen = await renderAsGm(editor(), {
    queries: { ...editSlotQueries(live), [fn(api.combatMapDraft.status)]: status },
    actions: {
      [fn(api.combatMapGenerate.generate)]: (args) => {
        calls.push(args);
        return result;
      },
    },
  });
  await describeScene(screen);
  await fireEvent.press(screen.getByRole("button", { name: "Generate map" }));
  await fireEvent.press(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toEqual({ campaignId: id, mapId: live._id, prompt: "A ruined chapel", size: "medium", target });
  await waitFor(() => expect(screen.getByText("Layout updated on the server.")).toBeTruthy());
  expect(screen.queryByTestId("combat-generate-draft-choice")).toBeNull();
});

test("COMBAT_MAP_HAS_DRAFT (a draft started after the click) shows the same choice", async () => {
  const calls: unknown[] = [];
  const screen = await renderAsGm(editor(), {
    queries: { ...editSlotQueries(live), [fn(api.combatMapDraft.status)]: null },
    actions: {
      [fn(api.combatMapGenerate.generate)]: (args) => {
        calls.push(args);
        if (calls.length === 1) throw new ConvexError({ code: "COMBAT_MAP_HAS_DRAFT" });
        return result;
      },
    },
  });
  await describeScene(screen);
  await fireEvent.press(screen.getByRole("button", { name: "Generate map" }));
  await waitFor(() => expect(screen.getByTestId("combat-generate-draft-choice")).toBeTruthy());
  await fireEvent.press(screen.getByRole("button", { name: "Generate into the draft" }));
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]).toMatchObject({ target: "draft" });
});

test("with the campaign's AI off, Edit has no generator and keeps hand editing", async () => {
  const campaign = campaignSummary({ _id: id, name: "The Table", role: "gm" as const, settings: { aiEnabled: false } });
  const screen = await renderAsGm(<CampaignProvider campaignId={id}>{editor()}</CampaignProvider>, {
    queries: { ...editSlotQueries(live), [fn(api.combatMapDraft.status)]: null, [fn(api.campaigns.get)]: campaign },
  });
  expect(screen.getByRole("button", { name: "Terrain" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Generate map" })).toBeNull();
  expect(screen.queryByLabelText("Describe the battlefield")).toBeNull();
  expect(screen.queryByText("Let Claude choose")).toBeNull();
});
