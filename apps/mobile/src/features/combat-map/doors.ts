import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { api, type Id } from "../../convex";
import { withOptimistic } from "../adversaries/use-tracker";

type DoorsResult = NonNullable<FunctionReturnType<typeof api.combatVision.doors>>;
export type ObjectDoor = DoorsResult["doors"][number];
export type WallDoor = NonNullable<DoorsResult["wallDoors"]>[number];

/** One switchable door, an object door or a door in a drawn wall (ME4), with its name in the list. */
export type DoorEntry = { id: string; name: string; open: boolean; reach: boolean };

/**
 * The doors in reading order with their names: object doors "Door 1" / "Gate 2" by kind (a solid door blocks sight,
 * a gate does not), then doors in drawn walls "Wall door 1", ordered by the run's first point.
 */
export function doorEntries(doors: readonly ObjectDoor[], wallDoors: readonly WallDoor[]): DoorEntry[] {
  const out: DoorEntry[] = [];
  let door = 0;
  let gate = 0;
  for (const d of [...doors].sort((a, b) => a.y - b.y || a.x - b.x)) {
    out.push({ id: d._id, name: d.solid ? `Door ${++door}` : `Gate ${++gate}`, open: d.open, reach: d.reach });
  }
  const first = (w: WallDoor) => w.points[0] ?? [0, 0];
  let wall = 0;
  for (const w of [...wallDoors].sort((a, b) => (first(a)[1] ?? 0) - (first(b)[1] ?? 0) || (first(a)[0] ?? 0) - (first(b)[0] ?? 0))) {
    out.push({ id: w._id, name: `Wall door ${++wall}`, open: w.open, reach: w.reach });
  }
  return out;
}

/**
 * Sets a door's `open` in every cached `doors` reply and wall list (the map's door swings at once). A wall door's id
 * is a `combatMapWalls` id, so it is found in `wallDoors` and in the wall runs; an object door's in `doors`.
 */
export function applyDoorOpen(store: OptimisticLocalStore, objectId: string, open: boolean): void {
  for (const { args, value } of store.getAllQueries(api.combatVision.doors)) {
    if (!value) continue;
    const hit = value.doors.some((d) => d._id === objectId) || (value.wallDoors ?? []).some((d) => d._id === objectId);
    if (!hit) continue;
    store.setQuery(api.combatVision.doors, args, {
      ...value,
      doors: value.doors.map((d) => (d._id === objectId ? { ...d, open } : d)),
      ...(value.wallDoors ? { wallDoors: value.wallDoors.map((d) => (d._id === objectId ? { ...d, open } : d)) } : {}),
    });
  }
  for (const { args, value } of store.getAllQueries(api.combatMapWalls.list)) {
    if (!value || !value.walls.some((r) => r._id === objectId)) continue;
    store.setQuery(api.combatMapWalls.list, args, {
      ...value,
      walls: value.walls.map((r) => (r._id === objectId ? { ...r, open } : r)),
    });
  }
}

/** `combatVision.toggleDoor` (the wanted state, so a double tap cannot undo itself), shown at once. */
export function useToggleDoor() {
  return withOptimistic(useMutation(api.combatVision.toggleDoor), (store, { objectId, open }) => applyDoorOpen(store, objectId, open));
}

/** Sets a secret door's `revealed` in every cached wall list (GM, `combatMapWalls.setRevealed`). */
export function applyRevealed(store: OptimisticLocalStore, wallId: string, revealed: boolean): void {
  for (const { args, value } of store.getAllQueries(api.combatMapWalls.list)) {
    if (!value || !value.walls.some((r) => r._id === wallId)) continue;
    store.setQuery(api.combatMapWalls.list, args, {
      ...value,
      walls: value.walls.map((r) => {
        if (r._id !== wallId) return r;
        const { revealed: _was, ...rest } = r;
        void _was;
        return revealed ? { ...rest, revealed: true } : rest;
      }),
    });
  }
}

/** GM: reveals a secret door (a door from now on, for everyone) or hides it again. Live play, never a draft (ME5). */
export function useSetRevealed() {
  return withOptimistic(useMutation(api.combatMapWalls.setRevealed), (store, { wallId, revealed }) => applyRevealed(store, wallId, revealed));
}

/** The map's secret doors for the GM's switches, "Secret door 1" ... in reading order. */
export function secretDoors(walls: readonly { _id: Id<"combatMapWalls">; kind: string; points: number[][]; revealed?: boolean }[]) {
  const first = (w: { points: number[][] }) => w.points[0] ?? [0, 0];
  return walls
    .filter((w) => w.kind === "secret")
    .sort((a, b) => (first(a)[1] ?? 0) - (first(b)[1] ?? 0) || (first(a)[0] ?? 0) - (first(b)[0] ?? 0))
    .map((w, i) => ({ id: w._id, name: `Secret door ${i + 1}`, revealed: w.revealed === true }));
}
