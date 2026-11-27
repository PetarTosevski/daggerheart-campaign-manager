// RB20 (dcm-kl31): the GM switches a door by tapping it on the map in Play, as the website's GM clicks it; not while
// the fog brush takes the drags or a PC preview shows. The tap itself is RB17's (`useDoorTaps`).
import { mapGestures } from "../combat-view/map-mocks";
import { beforeEach, describe, expect, test } from "@jest/globals";
import { act, fireEvent, waitFor } from "@testing-library/react-native";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { CombatMapScreen } from "../../../src/features/combat-map";
import { resetPaintStats } from "../../../src/features/combat-map/paint-stats";
import { CampaignProvider, CampaignScreen } from "../../../src/shell/campaign-provider";
import { OfflineFrame } from "../../../src/shell/offline";
import { api, type Id } from "../../../src/convex";
import { fn, renderAsGm } from "../../harness";
import { campaignId, gmSlotQueries, liveLayout, playerViewOk } from "./fixtures";

beforeEach(() => {
  resetMotionTest();
  resetPaintStats();
});

const live = liveLayout({ w: 10, h: 10 });
const cid = campaignId as Id<"campaigns">;

/** The server gives the GM every door, always in reach: Door 1 at (2, 4) open, Door 2 at (8, 8), a wall door along (5, 1)-(6, 1). */
const doorOne = { _id: "door-0" as Id<"combatMapObjects">, x: 2, y: 4, r: 0.5, rot: 0, open: true, solid: true, reach: true };
const doorTwo = { _id: "door-9" as Id<"combatMapObjects">, x: 8, y: 8, r: 0.5, rot: 0, open: false, solid: true, reach: true };
const wallDoor = { _id: "wall-2" as Id<"combatMapWalls">, points: [[5, 1], [6, 1]], open: false, reach: true };

function board() {
  return (
    <OfflineFrame offline={false}>
      <CampaignProvider campaignId={campaignId}>
        <CampaignScreen>
          <CombatMapScreen />
        </CampaignScreen>
      </CampaignProvider>
    </OfflineFrame>
  );
}

async function renderBoard(calls: { name: string; args: unknown }[]) {
  const screen = await renderAsGm(board(), {
    queries: {
      ...gmSlotQueries(live),
      [fn(api.combatMapWalls.list)]: { mapId: live._id, walls: [{ _id: "wall-2", kind: "door" as const, points: [[5, 1], [6, 1]] }] },
      [fn(api.combatVision.doors)]: { mapId: live._id, doors: [doorOne, doorTwo], wallDoors: [wallDoor] },
      [fn(api.combatVision.previewAs)]: playerViewOk(),
    },
    mutations: {
      [fn(api.combatVision.toggleDoor)]: (args) => {
        calls.push({ name: "toggleDoor", args });
        return { open: (args as { open: boolean }).open };
      },
      [fn(api.combatVision.paintFog)]: (args) => {
        calls.push({ name: "paintFog", args });
        return null;
      },
    },
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  return screen;
}

/** A one-finger touch from (x, y) moved by (dx, dy). Unlaid-out, the map's view is 1 point per square at the origin. */
async function touch(x: number, y: number, dx = 0, dy = 0) {
  const pan = mapGestures().pan;
  await act(async () => {
    pan.onBegin?.({ x, y, translationX: 0, translationY: 0 });
    if (dx !== 0 || dy !== 0) pan.onUpdate?.({ x: x + dx, y: y + dy, translationX: dx, translationY: dy });
    pan.onEnd?.({ x: x + dx, y: y + dy, translationX: dx, translationY: dy });
    await Promise.resolve();
  });
}

describe("tapping a door on the GM's map", () => {
  test("any door switches to the wanted state with combatVision.toggleDoor, far from every token", async () => {
    const calls: { name: string; args: unknown }[] = [];
    const screen = await renderBoard(calls);
    await touch(2.2, 4.1);
    await touch(8, 8);
    await touch(5.5, 1.1);
    await waitFor(() =>
      expect(calls).toEqual([
        { name: "toggleDoor", args: { campaignId: cid, objectId: "door-0", open: false } },
        { name: "toggleDoor", args: { campaignId: cid, objectId: "door-9", open: true } },
        { name: "toggleDoor", args: { campaignId: cid, objectId: "wall-2", open: true } },
      ]),
    );
    expect(screen.queryByTestId("combat-door-notice")).toBeNull();
  });

  test("a drag across a door pans the map and switches nothing; the door is then where the map moved it", async () => {
    const calls: { name: string; args: unknown }[] = [];
    await renderBoard(calls);
    await touch(2, 4, 30, 0);
    expect(calls).toEqual([]);
    // The map panned 30 points: the door's old place is empty now, and the door answers at its new place.
    await touch(2.2, 4.1);
    expect(calls).toEqual([]);
    await touch(32.2, 4.1);
    await waitFor(() => expect(calls).toEqual([{ name: "toggleDoor", args: { campaignId: cid, objectId: "door-0", open: false } }]));
  });

  test("with the fog brush on a tap on a door paints fog and switches nothing", async () => {
    const calls: { name: string; args: unknown }[] = [];
    const screen = await renderBoard(calls);
    await fireEvent.press(screen.getByRole("button", { name: "Open GM combat tools" }));
    await fireEvent.press(screen.getByLabelText("Fog brush Hide"));
    expect(screen.getByText("Fog brush: hide · drag to paint")).toBeTruthy();
    await touch(2.2, 4.1);
    expect(calls.map((c) => c.name)).toEqual(["paintFog"]);
  });

  test("while a PC preview shows a tap on a door switches nothing", async () => {
    const calls: { name: string; args: unknown }[] = [];
    const screen = await renderBoard(calls);
    await fireEvent.press(screen.getByRole("button", { name: "Open GM combat tools" }));
    await fireEvent.press(screen.getAllByLabelText("Briar").find((n) => n.props.accessibilityRole === "button")!);
    await waitFor(() => expect(screen.getByText("Previewing Briar")).toBeTruthy());
    await touch(2.2, 4.1);
    await touch(5.5, 1.1);
    expect(calls).toEqual([]);
  });
});
