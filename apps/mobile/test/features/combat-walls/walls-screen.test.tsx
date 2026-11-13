import "../combat-view/map-mocks";
import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, fireEvent, waitFor } from "@testing-library/react-native";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { CombatMapScreen } from "../../../src/features/combat-map";
import { CombatGmTools } from "../../../src/features/combat-map/gm/tools";
import { DoorsPanel } from "../../../src/features/combat-map/play/doors-panel";
import { paintStats, resetPaintStats } from "../../../src/features/combat-map/paint-stats";
import { CampaignProvider, CampaignScreen } from "../../../src/shell/campaign-provider";
import { OfflineFrame } from "../../../src/shell/offline";
import { api, type Id } from "../../../src/convex";
import { fn, renderAsGm, renderAsPlayer } from "../../harness";
import { gmSlotQueries } from "../combat-gm/fixtures";
import { campaignId, campaignRecord, liveLayout, playerViewOk } from "../combat-view/fixtures";

jest.mock("expo-crypto", () => ({
  randomUUID: () => "00000000-0000-4000-8000-000000000012",
}));

beforeEach(() => {
  resetMotionTest();
  resetPaintStats();
});

const live = liveLayout({ w: 10, h: 10 });
const view = playerViewOk();
const cid = campaignId as Id<"campaigns">;

/** What the server sends a player: the secret door (wall-3) comes as a plain wall (ME4 `playerWall`). */
const playerWalls = {
  mapId: live._id,
  walls: [
    { _id: "wall-1", kind: "wall" as const, points: [[1, 1], [5, 1]] },
    { _id: "wall-2", kind: "door" as const, points: [[5, 1], [6, 1]] },
    { _id: "wall-3", kind: "wall" as const, points: [[6, 1], [7, 1]] },
  ],
};

/** The GM's view of the same runs, the secret door as such. */
const gmWalls = {
  mapId: live._id,
  walls: [
    { _id: "wall-1", kind: "wall" as const, points: [[1, 1], [5, 1]] },
    { _id: "wall-2", kind: "door" as const, points: [[5, 1], [6, 1]] },
    { _id: "wall-3", kind: "secret" as const, points: [[6, 1], [7, 1]] },
  ],
};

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

async function settle<T>(rendering: Promise<T>): Promise<T> {
  const screen = await rendering;
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  return screen;
}

test("a player's map draws the live map's walls from combatMapWalls.list, without the draft", async () => {
  const asked: unknown[] = [];
  const screen = await settle(
    renderAsPlayer(board(), {
      queries: {
        [fn(api.campaigns.get)]: campaignRecord("player"),
        [fn(api.combatMaps.live)]: live,
        [fn(api.combatVision.playerView)]: view,
        [fn(api.combatMapWalls.list)]: (args: unknown) => {
          asked.push(args);
          return playerWalls;
        },
      },
    }),
  );
  expect(screen.client.subscribed).toContain(fn(api.combatMapWalls.list));
  expect(asked[0]).toEqual({ campaignId, mapId: live._id });
  await waitFor(() => expect(paintStats.walls).toBe(1));
});

test("the GM's map draws the published walls, read once for the map and the tools", async () => {
  const asked: unknown[] = [];
  await settle(
    renderAsGm(board(), {
      queries: {
        [fn(api.campaigns.get)]: campaignRecord("gm"),
        [fn(api.combatMaps.live)]: live,
        [fn(api.combatTokensReads.list)]: [],
        [fn(api.combatMapWalls.list)]: (args: unknown) => {
          asked.push(args);
          return gmWalls;
        },
      },
    }),
  );
  expect(asked.every((a) => !(a as { draft?: boolean }).draft)).toBe(true);
  await waitFor(() => expect(paintStats.walls).toBe(1));
});

test("a map without walls paints no wall picture", async () => {
  await settle(
    renderAsPlayer(board(), {
      queries: {
        [fn(api.campaigns.get)]: campaignRecord("player"),
        [fn(api.combatMaps.live)]: live,
        [fn(api.combatVision.playerView)]: view,
        [fn(api.combatMapWalls.list)]: { mapId: live._id, walls: [] },
      },
    }),
  );
  expect(paintStats.walls).toBe(0);
});

// ---------------------------------------------------------------- doors

const objectDoor = { _id: "door-0", x: 2, y: 4, r: 0.5, rot: 0, open: false, solid: true, reach: true };
const wallDoor = { _id: "wall-2", points: [[5, 1], [6, 1]], open: false, reach: true };

test("a player opens a door in a drawn wall within reach: combatVision.toggleDoor with the wall's id", async () => {
  const calls: unknown[] = [];
  const ok = view as Extract<typeof view, { state: "ok" }>;
  const screen = await renderAsPlayer(
    <OfflineFrame offline={false}>
      <DoorsPanel campaignId={cid} view={ok} />
    </OfflineFrame>,
    {
      queries: {
        [fn(api.combatVision.doors)]: {
          mapId: live._id,
          doors: [{ ...objectDoor, reach: false }],
          wallDoors: [wallDoor],
        },
      },
      mutations: {
        [fn(api.combatVision.toggleDoor)]: (args) => {
          calls.push(args);
          return { open: true };
        },
      },
    },
  );
  const far = screen.getByLabelText("Door 1: out of reach");
  expect(far.props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.press(far);
  await fireEvent.press(screen.getByLabelText("Wall door 1: open"));
  expect(calls).toEqual([{ campaignId: cid, objectId: "wall-2", open: true }]);
});

test("a player with no door in sight is told so", async () => {
  const ok = view as Extract<typeof view, { state: "ok" }>;
  const screen = await renderAsPlayer(<DoorsPanel campaignId={cid} view={ok} />, {
    queries: { [fn(api.combatVision.doors)]: { mapId: live._id, doors: [], wallDoors: [] } },
  });
  expect(screen.getByText("No doors in sight.")).toBeTruthy();
});

function gmTools() {
  return (
    <OfflineFrame offline={false}>
      <CombatGmTools campaignId={campaignId} isGm layout={live} view={view} />
    </OfflineFrame>
  );
}

test("the GM's door list has the wall doors after the object doors, and switches one by its wall id", async () => {
  const calls: unknown[] = [];
  const screen = await renderAsGm(gmTools(), {
    queries: {
      ...gmSlotQueries(live),
      [fn(api.combatVision.doors)]: { mapId: live._id, doors: [objectDoor], wallDoors: [{ ...wallDoor, open: true }] },
      [fn(api.combatMapWalls.list)]: gmWalls,
    },
    mutations: {
      [fn(api.combatVision.toggleDoor)]: (args) => {
        calls.push(args);
        return { open: false };
      },
    },
  });
  expect(screen.getByLabelText("Door 1: open")).toBeTruthy();
  await fireEvent.press(screen.getByLabelText("Wall door 1: close"));
  expect(calls).toEqual([{ campaignId, objectId: "wall-2", open: false }]);
});

test("the GM reveals a secret door (combatMapWalls.setRevealed) and can hide it again", async () => {
  const calls: unknown[] = [];
  const screen = await renderAsGm(gmTools(), {
    queries: {
      ...gmSlotQueries(live),
      [fn(api.combatMapWalls.list)]: {
        mapId: live._id,
        walls: [...gmWalls.walls, { _id: "wall-4", kind: "secret" as const, points: [[1, 8], [2, 8]], revealed: true }],
      },
    },
    mutations: {
      [fn(api.combatMapWalls.setRevealed)]: (args) => {
        calls.push(args);
        return null;
      },
    },
  });
  await fireEvent.press(screen.getByLabelText("Secret door 1: reveal"));
  await fireEvent.press(screen.getByLabelText("Secret door 2: hide again"));
  expect(calls).toEqual([
    { campaignId, wallId: "wall-3", revealed: true },
    { campaignId, wallId: "wall-4", revealed: false },
  ]);
});

test("a map without secret doors shows no secret-door switches", async () => {
  const screen = await renderAsGm(gmTools(), {
    queries: { ...gmSlotQueries(live), [fn(api.combatMapWalls.list)]: playerWalls },
  });
  expect(screen.queryByText(/Secret doors/)).toBeNull();
});
