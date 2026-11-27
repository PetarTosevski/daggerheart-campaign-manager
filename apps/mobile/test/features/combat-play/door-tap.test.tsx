// RB17 (dcm-5rhs.26, answer D1): a player also switches a door by tapping it on the map, beside the Doors section.
import { mapGestures } from "../combat-view/map-mocks";
import { beforeEach, describe, expect, test } from "@jest/globals";
import { act, fireEvent, waitFor } from "@testing-library/react-native";
import type { OptimisticLocalStore } from "convex/browser";
import { getFunctionName } from "convex/server";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { CombatMapScreen } from "../../../src/features/combat-map";
import { applyDoorOpen, doorAt, doorSlop, DOOR_SLOP_MAX } from "../../../src/features/combat-map/doors";
import { resetPaintStats } from "../../../src/features/combat-map/paint-stats";
import { CampaignProvider, CampaignScreen } from "../../../src/shell/campaign-provider";
import { OfflineFrame } from "../../../src/shell/offline";
import { api, type Id } from "../../../src/convex";
import { fn, renderAsPlayer } from "../../harness";
import { campaignId, campaignRecord, liveLayout, playerViewOk } from "../combat-view/fixtures";

beforeEach(() => {
  resetMotionTest();
  resetPaintStats();
});

const live = liveLayout({ w: 10, h: 10 });
const view = playerViewOk();
const cid = campaignId as Id<"campaigns">;

/** Door 1 at (2, 4) within reach, Door 2 at (8, 8) out of reach, Wall door 1 along (5, 1)-(6, 1) within reach. */
const nearDoor = { _id: "door-0" as Id<"combatMapObjects">, x: 2, y: 4, r: 0.5, rot: 0, open: false, solid: true, reach: true };
const farDoor = { _id: "door-9" as Id<"combatMapObjects">, x: 8, y: 8, r: 0.5, rot: 0, open: false, solid: true, reach: false };
const wallDoor = { _id: "wall-2" as Id<"combatMapWalls">, points: [[5, 1], [6, 1]], open: false, reach: true };
const doorsReply = { mapId: live._id, doors: [nearDoor, farDoor], wallDoors: [wallDoor] };

function board(offline = false) {
  return (
    <OfflineFrame offline={offline}>
      <CampaignProvider campaignId={campaignId}>
        <CampaignScreen>
          <CombatMapScreen />
        </CampaignScreen>
      </CampaignProvider>
    </OfflineFrame>
  );
}

async function renderBoard(calls: unknown[], offline = false) {
  const screen = await renderAsPlayer(board(offline), {
    queries: {
      [fn(api.campaigns.get)]: campaignRecord("player"),
      [fn(api.combatMaps.live)]: live,
      [fn(api.combatVision.playerView)]: view,
      [fn(api.combatMapWalls.list)]: { mapId: live._id, walls: [{ _id: "wall-2", kind: "door" as const, points: [[5, 1], [6, 1]] }] },
      [fn(api.combatVision.doors)]: doorsReply,
    },
    mutations: {
      [fn(api.combatVision.toggleDoor)]: (args) => {
        calls.push(args);
        return { open: (args as { open: boolean }).open };
      },
    },
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  return screen;
}

/**
 * A one-finger touch from (x, y) moved by (dx, dy), in viewport points. Unlaid-out, the map's view is 1 point per
 * square at the origin, so a point is a square here.
 */
async function touch(x: number, y: number, dx = 0, dy = 0) {
  const pan = mapGestures().pan;
  await act(async () => {
    pan.onBegin?.({ x, y, translationX: 0, translationY: 0 });
    if (dx !== 0 || dy !== 0) pan.onUpdate?.({ x: x + dx, y: y + dy, translationX: dx, translationY: dy });
    pan.onEnd?.({ x: x + dx, y: y + dy, translationX: dx, translationY: dy });
    await Promise.resolve();
  });
}

describe("tapping a door on the player's map", () => {
  test("a door within reach switches with combatVision.toggleDoor, the same intent as the Doors section", async () => {
    const calls: unknown[] = [];
    await renderBoard(calls);
    await touch(2.2, 4.1);
    await touch(5.5, 1.1);
    await waitFor(() =>
      expect(calls).toEqual([
        { campaignId: cid, objectId: "door-0", open: true },
        { campaignId: cid, objectId: "wall-2", open: true },
      ]),
    );
  });

  test("a door out of reach is not switched; a notice says why", async () => {
    const calls: unknown[] = [];
    const screen = await renderBoard(calls);
    await touch(8, 8);
    expect(calls).toEqual([]);
    expect(screen.getByTestId("combat-door-notice")).toBeTruthy();
    expect(screen.getByText("Door 2: out of reach. Move next to it.")).toBeTruthy();
  });

  test("a tap away from every door, a drag across a door and offline taps switch nothing", async () => {
    const calls: unknown[] = [];
    const screen = await renderBoard(calls);
    await touch(0.2, 9.5);
    // A drag that starts on a door pans the map (it travels past the tap distance) and leaves the door alone.
    await touch(2, 4, 30, 0);
    expect(calls).toEqual([]);
    expect(screen.queryByTestId("combat-door-notice")).toBeNull();
    await screen.unmount();

    const offline: unknown[] = [];
    await renderBoard(offline, true);
    await touch(2, 4);
    expect(offline).toEqual([]);
  });

  test("the Doors section in combat actions still switches doors on the same screen", async () => {
    const calls: unknown[] = [];
    const screen = await renderBoard(calls);
    await fireEvent.press(screen.getByLabelText("Open combat actions"));
    expect(screen.getByLabelText("Door 2: out of reach").props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByLabelText("Wall door 1: open"));
    await waitFor(() => expect(calls).toEqual([{ campaignId: cid, objectId: "wall-2", open: true }]));
  });
});

describe("doorAt", () => {
  test("hits an object door on its footprint and a wall door along its run; the nearer of two wins", () => {
    expect(doorAt([nearDoor], [], 2.4, 4, 0)).toBe("door-0");
    expect(doorAt([nearDoor], [], 3.3, 4, 0)).toBeNull();
    expect(doorAt([nearDoor], [], 3.3, 4, 1)).toBe("door-0");
    expect(doorAt([], [wallDoor], 5.5, 1.2, 0.3)).toBe("wall-2");
    expect(doorAt([], [wallDoor], 5.5, 2, 0.3)).toBeNull();
    const close = { ...nearDoor, _id: "door-1" as Id<"combatMapObjects">, x: 5.5, y: 1.9 };
    expect(doorAt([close], [wallDoor], 5.5, 1.1, 1)).toBe("wall-2");
    expect(doorAt([close], [wallDoor], 5.5, 1.7, 1)).toBe("door-1");
  });

  test("the finger's slop is 22 points at the current zoom, at most one square", () => {
    expect(doorSlop(44)).toBe(0.5);
    expect(doorSlop(5)).toBe(DOOR_SLOP_MAX);
    expect(doorSlop(0)).toBe(DOOR_SLOP_MAX);
  });
});

function fakeStore(entries: { ref: unknown; args: Record<string, unknown>; value: unknown }[]) {
  const rows = entries.map((e) => ({ name: getFunctionName(e.ref as never), args: e.args, value: e.value }));
  const find = (ref: unknown, args: unknown) => rows.find((r) => r.name === getFunctionName(ref as never) && JSON.stringify(r.args) === JSON.stringify(args));
  const store = {
    getQuery: (ref: unknown, args: unknown) => find(ref, args)?.value,
    getAllQueries: (ref: unknown) => rows.filter((r) => r.name === getFunctionName(ref as never)).map((r) => ({ args: r.args, value: r.value })),
    setQuery: (ref: unknown, args: Record<string, unknown>, value: unknown) => {
      const row = find(ref, args);
      if (row) row.value = value;
    },
  };
  return { store: store as unknown as OptimisticLocalStore, value: (ref: unknown, args: unknown) => find(ref, args)?.value };
}

test("a door switch is shown at once: the doors list and the live map's door object swing before the server answers", () => {
  const withDoor = liveLayout({ objects: [{ _id: "door-0" as Id<"combatMapObjects">, kind: "door", x: 2, y: 4, r: 0.5, rot: 0 }] });
  const { store, value } = fakeStore([
    { ref: api.combatMaps.live, args: { campaignId }, value: withDoor },
    { ref: api.combatVision.doors, args: { campaignId, mapId: live._id }, value: doorsReply },
  ]);
  applyDoorOpen(store, "door-0", true);
  expect((value(api.combatMaps.live, { campaignId }) as typeof withDoor).objects[0]).toMatchObject({ open: true });
  expect((value(api.combatVision.doors, { campaignId, mapId: live._id }) as typeof doorsReply).doors[0]).toMatchObject({ open: true });
  applyDoorOpen(store, "door-0", false);
  expect((value(api.combatMaps.live, { campaignId }) as typeof withDoor).objects[0]).not.toHaveProperty("open");
});
