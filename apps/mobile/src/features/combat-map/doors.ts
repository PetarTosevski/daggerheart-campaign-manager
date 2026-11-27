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

/** Screen points around a finger that still land on a door: half of a 44 pt touch target (the Doors chips' size). */
export const DOOR_TOUCH_PT = 22;
/** The finger's slop never reaches further than this many squares (zoomed far out, a tap is not that precise anyway). */
export const DOOR_SLOP_MAX = 1;

/** Distance from (px, py) to the segment a-b. */
function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * The door under a tap at square position (`x`, `y`), or null (RB17, answer D1). An object door is hit on its
 * footprint, the website's door button (`max(0.9, r * 1.2)` squares across, centred on the object, vision-layer.tsx);
 * a wall door anywhere along its run. `slop` squares (the finger, DOOR_TOUCH_PT at the current zoom) widen both; when
 * two doors are in range the nearer one wins. Only the doors the server lists for the viewer can be hit.
 */
export function doorAt(doors: readonly ObjectDoor[], wallDoors: readonly WallDoor[], x: number, y: number, slop: number): string | null {
  let best: { id: string; d: number } | null = null;
  const consider = (id: string, d: number) => {
    if (d <= slop && (best === null || d < best.d)) best = { id, d };
  };
  for (const door of doors) {
    consider(door._id, Math.max(0, Math.hypot(x - door.x, y - door.y) - Math.max(0.9, door.r * 1.2) / 2));
  }
  for (const wall of wallDoors) {
    const pts = wall.points;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] ?? [];
      const b = pts[i] ?? [];
      consider(wall._id, segmentDistance(x, y, a[0] ?? 0, a[1] ?? 0, b[0] ?? 0, b[1] ?? 0));
    }
    if (pts.length === 1) consider(wall._id, Math.hypot(x - (pts[0]?.[0] ?? 0), y - (pts[0]?.[1] ?? 0)));
  }
  return (best as { id: string; d: number } | null)?.id ?? null;
}

/** The finger's slop in squares at a zoom of `squarePt` screen points per square. */
export function doorSlop(squarePt: number): number {
  return squarePt > 0 ? Math.min(DOOR_TOUCH_PT / squarePt, DOOR_SLOP_MAX) : DOOR_SLOP_MAX;
}

/**
 * Sets a door's `open` in every cached `doors` reply, wall list and live layout (the map's door swings at once). A wall
 * door's id is a `combatMapWalls` id, so it is found in `wallDoors` and in the wall runs; an object door's in `doors`
 * and in the layout's objects (closed = no `open` field, as the website's `patchDoor`).
 */
export function applyDoorOpen(store: OptimisticLocalStore, objectId: string, open: boolean): void {
  for (const query of [api.combatMaps.live, api.combatMaps.get] as const) {
    for (const { args, value } of store.getAllQueries(query)) {
      if (!value || !value.objects.some((o) => o._id === objectId)) continue;
      store.setQuery(query, args, {
        ...value,
        objects: value.objects.map((o) => {
          if (o._id !== objectId) return o;
          const { open: _was, ...rest } = o;
          void _was;
          return open ? { ...rest, open: true } : rest;
        }),
      });
    }
  }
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
