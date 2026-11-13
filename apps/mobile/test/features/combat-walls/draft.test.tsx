import "../combat-edit/mocks";
import { mapGestures } from "../combat-view/map-mocks";
import { beforeEach, describe, expect, test } from "@jest/globals";
import { act, fireEvent, waitFor } from "@testing-library/react-native";
import type { OptimisticLocalStore } from "convex/browser";
import { getFunctionName } from "convex/server";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { CombatEditTools } from "../../../src/features/combat-map/edit/edit-tools";
import { draftKey, patchDraft, patchLiveAndDraft } from "../../../src/features/combat-map/edit/edit-actions";
import { applyDoorOpen, applyRevealed, doorEntries } from "../../../src/features/combat-map/doors";
import { paintStats, resetPaintStats } from "../../../src/features/combat-map/paint-stats";
import { api, type Id } from "../../../src/convex";
import { fn, renderAsGm } from "../../harness";
import { campaignId, editSlotQueries, liveLayout, playerViewOk } from "../combat-edit/fixtures";

beforeEach(() => {
  resetMotionTest();
  resetPaintStats();
});

const id = campaignId as Id<"campaigns">;
const live = liveLayout({
  objects: [{ _id: "obj-pub" as Id<"combatMapObjects">, kind: "tree", x: 3, y: 3, r: 1, rot: 0 }],
});
/** The draft's layout (ME5): the published map's id, its own objects (a copy moved to 1, 1), marked `draft`. */
const draft = liveLayout({
  draft: true,
  objects: [{ _id: "obj-copy" as Id<"combatMapObjects">, kind: "tree", x: 1, y: 1, r: 1, rot: 0 }],
});
const status = { draftId: "map-draft" as Id<"combatMaps">, mapId: live._id, since: 1 };

function editor() {
  return <CombatEditTools campaignId={id} isGm layout={live} view={playerViewOk()} />;
}

describe("the editor works on the draft", () => {
  test("it reads combatMaps.get, combatMapWalls.list and spriteSources with draft: true and draws the draft's walls", async () => {
    const asked: Record<string, unknown[]> = {};
    const record = (name: string, value: unknown) => (args: unknown) => {
      (asked[name] ??= []).push(args);
      return value;
    };
    await renderAsGm(editor(), {
      queries: {
        ...editSlotQueries(live),
        [fn(api.combatMaps.get)]: record("get", { ...draft, style: "sprites" }),
        [fn(api.combatMapWalls.list)]: record("walls", { mapId: live._id, walls: [{ _id: "wall-1", kind: "secret", points: [[0, 0], [3, 0]] }] }),
        [fn(api.combatMapStyle.spriteSources)]: record("sources", editSlotQueries(live)[fn(api.combatMapStyle.spriteSources)]),
        [fn(api.combatMapDraft.status)]: status,
      },
    });
    expect(asked.get?.[0]).toEqual({ campaignId: id, mapId: live._id, draft: true });
    expect(asked.walls?.[0]).toEqual({ campaignId: id, mapId: live._id, draft: true });
    expect(asked.sources?.[0]).toEqual({ campaignId: id, mapId: live._id, draft: true });
    await waitFor(() => expect(paintStats.walls).toBe(1));
  });

  test("a drag moves the draft's object, not the published one", async () => {
    const moves: unknown[] = [];
    const screen = await renderAsGm(editor(), {
      queries: { ...editSlotQueries(live), [fn(api.combatMaps.get)]: draft, [fn(api.combatMapDraft.status)]: status },
      mutations: {
        [fn(api.combatMapEdit.moveObject)]: (args) => {
          moves.push(args);
          return null;
        },
      },
    });
    await fireEvent.press(screen.getByText("Objects"));
    const { pan } = mapGestures();
    await act(async () => {
      pan.onBegin({ x: 1.2, y: 1.2 });
      pan.onUpdate({ x: 2.4, y: 2.4, translationX: 12, translationY: 12 });
      pan.onEnd({ x: 2.4, y: 2.4, translationX: 12, translationY: 12 });
    });
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ objectId: "obj-copy" });
  });

  test("until the draft read loads the live layout stands in", async () => {
    const screen = await renderAsGm(editor(), { queries: editSlotQueries(live) });
    expect(screen.getByTestId("combat-edit-map")).toBeTruthy();
  });
});

describe("the draft bar", () => {
  test("without a draft it says the first edit starts one, with no Publish", async () => {
    const screen = await renderAsGm(editor(), { queries: { ...editSlotQueries(live), [fn(api.combatMapDraft.status)]: null } });
    expect(screen.getByText("Players see this map as it is. Your first edit starts a draft.")).toBeTruthy();
    expect(screen.queryByText("Publish")).toBeNull();
  });

  test("Publish calls combatMapDraft.publish for the map", async () => {
    const calls: unknown[] = [];
    const screen = await renderAsGm(editor(), {
      queries: { ...editSlotQueries(live), [fn(api.combatMapDraft.status)]: status },
      mutations: {
        [fn(api.combatMapDraft.publish)]: (args) => {
          calls.push(args);
          return { published: true };
        },
      },
    });
    expect(screen.getByTestId("combat-draft-bar")).toBeTruthy();
    expect(screen.getByText(/players still see the published map/)).toBeTruthy();
    await fireEvent.press(screen.getByText("Publish"));
    expect(calls).toEqual([{ campaignId: id, mapId: live._id }]);
  });

  test("Discard asks first: Keep editing sends nothing, Discard changes calls combatMapDraft.discard", async () => {
    const calls: unknown[] = [];
    const screen = await renderAsGm(editor(), {
      queries: { ...editSlotQueries(live), [fn(api.combatMapDraft.status)]: status },
      mutations: {
        [fn(api.combatMapDraft.discard)]: (args) => {
          calls.push(args);
          return { discarded: true };
        },
      },
    });
    await fireEvent.press(screen.getByText("Discard"));
    expect(screen.getByText("Throw away every change since the draft began?")).toBeTruthy();
    await fireEvent.press(screen.getByText("Keep editing"));
    expect(calls).toEqual([]);
    await fireEvent.press(screen.getByText("Discard"));
    await fireEvent.press(screen.getByText("Discard changes"));
    expect(calls).toEqual([{ campaignId: id, mapId: live._id }]);
  });

  test("a refused Publish shows the error", async () => {
    const screen = await renderAsGm(editor(), {
      queries: { ...editSlotQueries(live), [fn(api.combatMapDraft.status)]: status },
      mutations: { [fn(api.combatMapDraft.publish)]: () => Promise.reject(new Error("boom")) },
    });
    await fireEvent.press(screen.getByText("Publish"));
    await waitFor(() => expect(screen.getByText(/went wrong|boom/i)).toBeTruthy());
  });
});

// ---------------------------------------------------------------- optimistic updates

/** A minimal OptimisticLocalStore: query values by function name and args. */
function fakeStore(entries: { ref: unknown; args: Record<string, unknown>; value: unknown }[]) {
  const rows = entries.map((e) => ({ name: getFunctionName(e.ref as never), args: e.args, value: e.value }));
  const find = (ref: unknown, args: unknown) => rows.find((r) => r.name === getFunctionName(ref as never) && JSON.stringify(r.args) === JSON.stringify(args));
  const store = {
    getQuery: (ref: unknown, args: unknown) => find(ref, args)?.value,
    getAllQueries: (ref: unknown) => rows.filter((r) => r.name === getFunctionName(ref as never)).map((r) => ({ args: r.args, value: r.value })),
    setQuery: (ref: unknown, args: Record<string, unknown>, value: unknown) => {
      const row = find(ref, args);
      if (row) row.value = value;
      else rows.push({ name: getFunctionName(ref as never), args, value });
    },
  };
  return { store: store as unknown as OptimisticLocalStore, value: (ref: unknown, args: unknown) => find(ref, args)?.value };
}

describe("optimistic updates", () => {
  test("an edit changes only the editor's draft read; the live map players see stays as it was", () => {
    const { store, value } = fakeStore([
      { ref: api.combatMaps.live, args: { campaignId: id }, value: live },
      { ref: api.combatMaps.get, args: draftKey(id, live._id), value: draft },
    ]);
    const next = { ...draft, objects: [] };
    patchDraft(store, id, live._id, next);
    expect(value(api.combatMaps.get, draftKey(id, live._id))).toBe(next);
    expect(value(api.combatMaps.live, { campaignId: id })).toBe(live);
  });

  test("style is live: the published map and the draft change together", () => {
    const { store, value } = fakeStore([
      { ref: api.combatMaps.live, args: { campaignId: id }, value: live },
      { ref: api.combatMaps.get, args: draftKey(id, live._id), value: draft },
    ]);
    patchLiveAndDraft(store, id, live._id, (l) => ({ ...l, style: "sprites" }));
    expect((value(api.combatMaps.live, { campaignId: id }) as typeof live).style).toBe("sprites");
    expect((value(api.combatMaps.get, draftKey(id, live._id)) as typeof live).style).toBe("sprites");
  });

  test("a door switch swings the wall door in the doors list and in every wall list at once", () => {
    const walls = { mapId: live._id, walls: [{ _id: "wall-2", kind: "door", points: [[5, 1], [6, 1]] }] };
    const doors = { mapId: live._id, doors: [], wallDoors: [{ _id: "wall-2", points: [[5, 1], [6, 1]], open: false, reach: true }] };
    const { store, value } = fakeStore([
      { ref: api.combatMapWalls.list, args: { campaignId: id, mapId: live._id }, value: walls },
      { ref: api.combatVision.doors, args: { campaignId: id, mapId: live._id }, value: doors },
    ]);
    applyDoorOpen(store, "wall-2", true);
    expect((value(api.combatMapWalls.list, { campaignId: id, mapId: live._id }) as typeof walls).walls[0]).toMatchObject({ open: true });
    expect((value(api.combatVision.doors, { campaignId: id, mapId: live._id }) as typeof doors).wallDoors[0]).toMatchObject({ open: true });
  });

  test("revealing a secret door marks it revealed in the wall list; hiding drops the flag", () => {
    const walls = { mapId: live._id, walls: [{ _id: "wall-3", kind: "secret", points: [[6, 1], [7, 1]] }] };
    const { store, value } = fakeStore([{ ref: api.combatMapWalls.list, args: { campaignId: id, mapId: live._id }, value: walls }]);
    applyRevealed(store, "wall-3", true);
    const shown = value(api.combatMapWalls.list, { campaignId: id, mapId: live._id }) as typeof walls;
    expect(shown.walls[0]).toMatchObject({ revealed: true });
    applyRevealed(store, "wall-3", false);
    const hidden = value(api.combatMapWalls.list, { campaignId: id, mapId: live._id }) as typeof walls;
    expect(hidden.walls[0]).not.toHaveProperty("revealed");
  });
});

test("door names: object doors and gates in reading order, then wall doors by their first point", () => {
  const entries = doorEntries(
    [
      { _id: "d2" as Id<"combatMapObjects">, x: 1, y: 5, r: 0.5, rot: 0, open: false, solid: true, reach: true },
      { _id: "d1" as Id<"combatMapObjects">, x: 4, y: 1, r: 0.5, rot: 0, open: true, solid: false, reach: false },
    ],
    [
      { _id: "w2" as Id<"combatMapWalls">, points: [[2, 9], [3, 9]], open: false, reach: true },
      { _id: "w1" as Id<"combatMapWalls">, points: [[8, 2], [9, 2]], open: true, reach: true },
    ],
  );
  expect(entries.map((e) => [e.id, e.name])).toEqual([
    ["d1", "Gate 1"],
    ["d2", "Door 1"],
    ["w1", "Wall door 1"],
    ["w2", "Wall door 2"],
  ]);
});
