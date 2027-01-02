import "./mocks";
import { mapGestures } from "../combat-view/map-mocks";
import { beforeEach, expect, test } from "@jest/globals";
import { act, fireEvent } from "@testing-library/react-native";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { CombatEditTools } from "../../../src/features/combat-map/edit/edit-tools";
import { api, type Id } from "../../../src/convex";
import { fn, renderAsGm } from "../../harness";
import { campaignId, editSlotQueries, liveLayout, playerViewOk } from "./fixtures";

beforeEach(() => {
  resetMotionTest();
});

const live = liveLayout({
  objects: [{ _id: "obj-1" as Id<"combatMapObjects">, kind: "tree", x: 1, y: 1, r: 1, rot: 0 }],
});
const id = campaignId as Id<"campaigns">;

async function render(calls: Record<string, unknown[]>) {
  const screen = await renderAsGm(<CombatEditTools campaignId={id} isGm layout={live} view={playerViewOk()} />, {
    queries: editSlotQueries(live),
    mutations: {
      [fn(api.combatMapEdit.moveObject)]: (args) => {
        (calls.move ??= []).push(args);
        return null;
      },
      [fn(api.combatMapEdit.addObject)]: (args) => {
        (calls.add ??= []).push(args);
        return "obj-new";
      },
    },
  });
  await fireEvent.press(screen.getByText("Objects"));
  return screen;
}

// The view starts at 1 point per square before the viewport has a size, so screen points are squares here (`moved`
// is the drag's translation in points).
test("dragging an object with the Objects tool moves it (dcm-gdzi.17: the drag is no longer dead code)", async () => {
  const calls: Record<string, unknown[]> = {};
  await render(calls);
  const { pan } = mapGestures();
  await act(async () => {
    pan.onBegin({ x: 1.2, y: 1.2 });
    pan.onUpdate({ x: 3.4, y: 2.4, translationX: 12, translationY: 4 });
    pan.onEnd({ x: 3.4, y: 2.4, translationX: 12, translationY: 4 });
  });
  expect(calls.move).toHaveLength(1);
  expect(calls.move?.[0]).toMatchObject({ campaignId: id, objectId: "obj-1" });
  expect(calls.add).toBeUndefined();
});

test("on a full-size 30 x 20 map a drag on an object far from the origin moves it", async () => {
  const big = liveLayout({
    w: 30,
    h: 20,
    objects: [{ _id: "obj-far" as Id<"combatMapObjects">, kind: "tree", x: 25, y: 15, r: 1, rot: 0 }],
  });
  const calls: Record<string, unknown[]> = {};
  const screen = await renderAsGm(<CombatEditTools campaignId={id} isGm layout={big} view={playerViewOk()} />, {
    queries: editSlotQueries(big),
    mutations: {
      [fn(api.combatMapEdit.moveObject)]: (args) => {
        (calls.move ??= []).push(args);
        return null;
      },
    },
  });
  await fireEvent.press(screen.getByText("Objects"));
  const { pan } = mapGestures();
  await act(async () => {
    pan.onBegin({ x: 25.2, y: 15.2 });
    pan.onUpdate({ x: 27.4, y: 16.4, translationX: 12, translationY: 4 });
    pan.onEnd({ x: 27.4, y: 16.4, translationX: 12, translationY: 4 });
  });
  expect(calls.move).toHaveLength(1);
  expect(calls.move?.[0]).toMatchObject({ campaignId: id, objectId: "obj-far" });
});

test("a drag that starts off every object pans instead, and moves nothing", async () => {
  const calls: Record<string, unknown[]> = {};
  await render(calls);
  const { pan } = mapGestures();
  await act(async () => {
    pan.onBegin({ x: 3.5, y: 3.5 });
    pan.onUpdate({ x: 3.6, y: 3.5, translationX: 12, translationY: 0 });
    pan.onEnd({ x: 3.6, y: 3.5, translationX: 12, translationY: 0 });
  });
  expect(calls.move).toBeUndefined();
  expect(calls.add).toBeUndefined();
});

test("on an uploaded image map the Objects tool picks an imported torch and adds objects; the panel names the torch's own reach (dcm-p8b1.3)", async () => {
  const image = liveLayout({
    source: "image",
    image: { url: "https://example.test/map.png", grid: { cell: 50, offsetX: 0, offsetY: 0 } },
    objects: [{ _id: "torch-1" as Id<"combatMapObjects">, kind: "walltorch", x: 1, y: 1, r: 0.5, rot: 0, dimReach: 5 }],
  });
  const added: unknown[] = [];
  const screen = await renderAsGm(<CombatEditTools campaignId={id} isGm layout={image} view={playerViewOk()} />, {
    queries: editSlotQueries(image),
    mutations: {
      [fn(api.combatMapEdit.addObject)]: (args) => {
        added.push(args);
        return { objectId: "obj-new" };
      },
    },
  });
  await fireEvent.press(screen.getByText("Objects"));
  const tap = async (x: number, y: number) => {
    const { pan } = mapGestures();
    await act(async () => {
      pan.onBegin({ x, y });
      pan.onEnd({ x, y, translationX: 0, translationY: 0 });
    });
  };
  await tap(1, 1);
  expect(screen.getByText("At night: clear to 2.5 squares, dim to 5.")).toBeTruthy();
  await tap(3.4, 3.4);
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({ campaignId: id, mapId: image._id });
});
