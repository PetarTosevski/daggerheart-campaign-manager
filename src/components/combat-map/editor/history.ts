/**
 * The map editor's undo / redo (plan map-editor ME6). Pure: no React, no Convex, so the rules are unit-tested.
 *
 * - Every edit is an intent (`Intent`): one call of an edit mutation. A step (`Step`) is one undoable action: a stroke,
 *   a move of the selection, a paste, a delete of the selection. Each of its items carries the intent and the
 *   intents that undo it, computed from the state before the step (`inverseOf`).
 * - History is client side and lasts while the editor is open: HISTORY_LIMIT steps per map, ended by Publish and
 *   Discard, in this tab or another (the draft's copy ids end with the draft, ME5; MF1 `draftEnded`).
 * - Ids. Undoing a delete puts the object back with a new id (`combatMapEdit.restoreObject`, every field as it was;
 *   a wall run with `combatMapWalls.add`), as the copy of the published row the deleted one stood for (MF3,
 *   `recordOriginal` / `originalOf`); undoing a split or an opening rewrites the run's points
 *   (`combatMapWalls.setPoints`, MF1), so the run keeps its id; and the first edit of a map makes a draft whose copies
 *   have new ids (ME5). The history therefore names an object or wall run by the id it had when the step was recorded
 *   (or by a `new:<n>` handle for one the step itself creates), and `aliases` maps each name to the id that now holds
 *   it. `resolve` follows the chain.
 */

import type { CombatMapLayout } from "../../../../convex/combatMaps";
import type { WallStyle, WallView } from "../../../../convex/lib/combatMapWalls";
import { TEXTURE_CODES, type CombatArea, type ObjectLight, type SightMode, type SpriteRef } from "../../../../convex/lib/validators/combatMaps";
import type { WallKind, WallSide } from "../../../lib/domain/combat-map/walls";
import { BLOCK_CODE, CELL_TILE_ROWS, CELL_UNPAINTED, terrainOfCode } from "../map-view/cells";
import { areaInverse, type AreaCall } from "./area-model";
import { PLACEABLE_OBJECTS, placePoint, type PaintValue, type PlaceableKind, type TexturePaint } from "./edit-core";

/** Steps kept per map (plan header: 100 while the editor is open). */
export const HISTORY_LIMIT = 100;

type LayoutObject = CombatMapLayout["objects"][number];

// ---------------------------------------------------------------- intents

/** What re-creating an object needs: what to place, where, and what was set on it by hand. */
export type ObjectSpec = {
  place: { kind: PlaceableKind } | { sprite: SpriteRef };
  x: number;
  y: number;
  /** Absent: the placement's default size / no turn / lit / the default sight and light. */
  r?: number;
  rot?: number;
  lit?: boolean;
  sight?: SightMode;
  light?: ObjectLight;
  /** A light's own dim edge in squares (an imported torch's, UL2). */
  dimReach?: number;
};

/** What re-creating a wall run needs (`combatMapWalls.add` takes every field, so a run comes back exactly). */
export type WallSpec = {
  kind: WallKind;
  points: [number, number][];
  style?: WallStyle;
  side?: WallSide;
  open?: boolean;
  revealed?: boolean;
};

/** Every field of an object as the layout holds it (what `combatMapEdit.restoreObject` puts back). */
export type RestoredObject = Omit<LayoutObject, "_id">;

/**
 * One call of an edit mutation. `id` names an object or a run by its history name (see the module comment); `ref` on
 * an add is the name the created row will go by.
 */
export type Intent =
  | { op: "paint"; squares: number[]; paint: PaintValue | TexturePaint }
  | { op: "clearPaint"; layer: "terrain" | "block" }
  | { op: "addObject"; ref: string; spec: ObjectSpec }
  | { op: "moveObject"; id: string; x: number; y: number }
  | { op: "removeObject"; id: string }
  | { op: "restoreObject"; ref: string; object: RestoredObject }
  | { op: "updateObject"; id: string; r?: number; rot?: number; lit?: boolean }
  | { op: "setSight"; id: string; sight: SightMode | "default" }
  | { op: "setLight"; id: string; light: ObjectLight | "default" }
  | { op: "addWall"; ref: string; wall: WallSpec }
  | { op: "removeWall"; id: string }
  | { op: "updateWall"; id: string; kind?: WallKind; style?: WallStyle | null; side?: WallSide }
  | { op: "moveVertex"; id: string; index: number; x: number; y: number }
  | { op: "splitWall"; id: string; index: number; at?: { x: number; y: number }; secondRef: string }
  | { op: "setWallPoints"; id: string; points: [number, number][] }
  /** One opening (MF1 `combatMapWalls.insertOpening`): `openingRef` names the opening, `afterRef` the part after it (null: none). */
  | {
      op: "insertOpening";
      id: string;
      index: number;
      from: { x: number; y: number };
      to: { x: number; y: number };
      kind: WallKind;
      openingRef: string;
      afterRef: string | null;
    }
  /** A terrain-area edit or a map resize (ME10, `area-model.ts`); area ids are stable, an insert may alias a new one. */
  | { op: "area"; call: AreaCall };

/** One intent of a step and the intents that undo it (null: it cannot be undone, see `Step.irreversible`). */
export type StepItem = { redo: Intent; undo: Intent[] | null };

/** One undoable action. */
export type Step = { label: string; items: StepItem[] };

// ---------------------------------------------------------------- the state an inverse is computed from

/** The editor's view of the map just before a step: the draft layout and its wall runs. */
export type Snapshot = {
  w: number;
  h: number;
  objects: readonly LayoutObject[];
  walls: readonly WallView[];
  cells: CombatMapLayout["cells"];
  textureCells: NonNullable<CombatMapLayout["textureCells"]>;
  texturePalette: readonly SpriteRef[];
  /** The layout's terrain areas (ME10); absent where a step cannot touch them. */
  areas?: readonly CombatArea[];
};

export function snapshotOf(layout: CombatMapLayout, walls: readonly WallView[]): Snapshot {
  return {
    w: layout.w,
    h: layout.h,
    objects: layout.objects,
    walls,
    cells: layout.cells,
    textureCells: layout.textureCells ?? [],
    texturePalette: layout.texturePalette ?? [],
    areas: layout.areas,
  };
}

/** A square's code on one painted layer ("." when unpainted, or when its tile was stored for another width). */
function codeReader(tiles: readonly { tile: number; cells: string }[], w: number): (square: number) => string {
  const byTile = new Map(tiles.map((t) => [t.tile, t.cells]));
  return (square) => {
    const x = square % w;
    const y = Math.floor(square / w);
    const tile = Math.floor(y / CELL_TILE_ROWS);
    const cells = byTile.get(tile);
    if (cells === undefined || cells.length !== CELL_TILE_ROWS * w) return CELL_UNPAINTED;
    return cells[(y - tile * CELL_TILE_ROWS) * w + x] ?? CELL_UNPAINTED;
  };
}

/** The paint intents that put the touched squares' terrain (and texture) back as they were. */
function restoreTerrain(snap: Snapshot, squares: readonly number[]): Intent[] {
  const terrain = codeReader(
    snap.cells.filter((t) => t.layer === "terrain"),
    snap.w,
  );
  const texture = codeReader(snap.textureCells, snap.w);
  const groups = new Map<string, number[]>();
  for (const s of squares) {
    const xc = texture(s);
    const tc = terrain(s);
    const slot = xc === CELL_UNPAINTED ? -1 : TEXTURE_CODES.indexOf(xc as (typeof TEXTURE_CODES)[number]);
    const key = slot >= 0 && snap.texturePalette[slot] !== undefined ? `x${slot}` : tc !== CELL_UNPAINTED && terrainOfCode(tc) !== null ? `t${tc}` : "e";
    const list = groups.get(key) ?? [];
    list.push(s);
    groups.set(key, list);
  }
  const out: Intent[] = [];
  for (const [key, list] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    if (key === "e") out.push({ op: "paint", squares: list, paint: "eraseTerrain" });
    else if (key.startsWith("t")) out.push({ op: "paint", squares: list, paint: terrainOfCode(key.slice(1))! });
    else out.push({ op: "paint", squares: list, paint: { layer: "texture", texture: snap.texturePalette[Number(key.slice(1))]! } });
  }
  return out;
}

/** The paint intents that put the touched squares' sight blockers back as they were. */
function restoreBlock(snap: Snapshot, squares: readonly number[]): Intent[] {
  const block = codeReader(
    snap.cells.filter((t) => t.layer === "block"),
    snap.w,
  );
  const on = squares.filter((s) => block(s) === BLOCK_CODE);
  const off = squares.filter((s) => block(s) !== BLOCK_CODE);
  return [...(off.length > 0 ? [{ op: "paint", squares: off, paint: "eraseBlock" } as const] : []), ...(on.length > 0 ? [{ op: "paint", squares: on, paint: "block" } as const] : [])];
}

/** Every painted square of a layer (terrain: terrain or texture painted). */
function paintedSquares(snap: Snapshot, layer: "terrain" | "block"): number[] {
  const out = new Set<number>();
  const tiles = layer === "terrain" ? [...snap.cells.filter((t) => t.layer === "terrain"), ...snap.textureCells] : snap.cells.filter((t) => t.layer === "block");
  for (const t of tiles) {
    if (t.cells.length !== CELL_TILE_ROWS * snap.w) continue;
    for (let i = 0; i < t.cells.length; i++) {
      if (t.cells[i] === CELL_UNPAINTED) continue;
      const square = t.tile * CELL_TILE_ROWS * snap.w + i;
      if (square < snap.w * snap.h) out.add(square);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * What re-creates an object, or null when the edit mutations cannot (a kind the GM cannot place by hand, such as a
 * ship hull, or a generated shape with a length, span, points or a Classic variant). Copy / paste uses it; undoing a
 * delete uses `restoredOf` (every field, MF1), so any object comes back.
 */
export function specOf(o: LayoutObject): ObjectSpec | null {
  if (o.len !== undefined || o.span !== undefined || o.points !== undefined) return null;
  let place: ObjectSpec["place"];
  if (o.sprite !== undefined) place = { sprite: o.sprite };
  else if (o.kind in PLACEABLE_OBJECTS && o.variant === undefined) place = { kind: o.kind as PlaceableKind };
  else return null;
  return {
    place,
    x: o.x,
    y: o.y,
    r: o.r,
    rot: o.rot,
    ...(o.lit === false ? { lit: false } : {}),
    ...(o.sight === undefined ? {} : { sight: o.sight }),
    ...(o.light === undefined ? {} : { light: o.light }),
    ...(o.dimReach === undefined ? {} : { dimReach: o.dimReach }),
  };
}

/** A wall run as `combatMapWalls.add` takes it. */
export function wallSpecOf(w: WallView): WallSpec {
  return {
    kind: w.kind,
    points: w.points.map((p) => [p[0]!, p[1]!] as [number, number]),
    ...(w.style === undefined ? {} : { style: w.style }),
    ...(w.side === undefined ? {} : { side: w.side }),
    ...(w.open === undefined ? {} : { open: w.open }),
    ...(w.revealed === undefined ? {} : { revealed: w.revealed }),
  };
}

/** An object as `restoreObject` takes it: every field but the id. */
export function restoredOf(o: LayoutObject): RestoredObject {
  const { _id, ...rest } = o;
  void _id;
  return rest;
}

/** A run's points as `setPoints` takes them. */
const pointsOf = (w: WallView): [number, number][] => w.points.map((p) => [p[0]!, p[1]!] as [number, number]);

/**
 * The intents that undo `intent`, given the state before it and a resolver from history names to the ids the
 * snapshot holds. Null when it cannot be undone (no intent is like that since MF1; the type keeps the door open). An intent naming an
 * object or run the snapshot lacks undoes to nothing (it will fail on the server and the step is dropped).
 */
export function inverseOf(intent: Intent, snap: Snapshot, resolve: (id: string) => string = (id) => id): Intent[] | null {
  const object = (id: string) => snap.objects.find((o) => o._id === resolve(id));
  const wall = (id: string) => snap.walls.find((w) => w._id === resolve(id));
  switch (intent.op) {
    case "paint": {
      const paint = intent.paint;
      return paint === "block" || paint === "eraseBlock" ? restoreBlock(snap, intent.squares) : restoreTerrain(snap, intent.squares);
    }
    case "clearPaint": {
      const squares = paintedSquares(snap, intent.layer);
      if (squares.length === 0) return [];
      return intent.layer === "block" ? [{ op: "paint", squares, paint: "block" }] : restoreTerrain(snap, squares);
    }
    case "addObject":
      return [{ op: "removeObject", id: intent.ref }];
    case "moveObject": {
      const o = object(intent.id);
      return o ? [{ op: "moveObject", id: intent.id, x: o.x, y: o.y }] : [];
    }
    case "removeObject": {
      const o = object(intent.id);
      return o ? [{ op: "restoreObject", ref: intent.id, object: restoredOf(o) }] : [];
    }
    case "restoreObject":
      return [{ op: "removeObject", id: intent.ref }];
    case "updateObject": {
      const o = object(intent.id);
      if (!o) return [];
      return [
        {
          op: "updateObject",
          id: intent.id,
          ...(intent.r === undefined ? {} : { r: o.r }),
          ...(intent.rot === undefined ? {} : { rot: o.rot }),
          ...(intent.lit === undefined ? {} : { lit: o.lit !== false }),
        },
      ];
    }
    case "setSight": {
      const o = object(intent.id);
      return o ? [{ op: "setSight", id: intent.id, sight: o.sight ?? "default" }] : [];
    }
    case "setLight": {
      const o = object(intent.id);
      return o ? [{ op: "setLight", id: intent.id, light: o.light ?? "default" }] : [];
    }
    case "addWall":
      return [{ op: "removeWall", id: intent.ref }];
    case "removeWall": {
      const w = wall(intent.id);
      return w ? [{ op: "addWall", ref: intent.id, wall: wallSpecOf(w) }] : [];
    }
    case "updateWall": {
      const w = wall(intent.id);
      if (!w) return [];
      // A new kind drops the side of a one-way wall, so undoing a kind change also restores the side.
      const side = intent.side !== undefined || (intent.kind !== undefined && w.kind === "oneway") ? { side: w.side ?? ("left" as const) } : {};
      return [
        {
          op: "updateWall",
          id: intent.id,
          ...(intent.kind === undefined ? {} : { kind: w.kind }),
          ...(intent.style === undefined ? {} : { style: w.style ?? null }),
          ...side,
        },
      ];
    }
    case "moveVertex": {
      const w = wall(intent.id);
      const p = w?.points[intent.index];
      return p ? [{ op: "moveVertex", id: intent.id, index: intent.index, x: p[0]!, y: p[1]! }] : [];
    }
    case "splitWall": {
      // The second part goes and the first gets its old points back: the run keeps its id (and its copyOf, MF1).
      const w = wall(intent.id);
      return w ? [{ op: "removeWall", id: intent.secondRef }, { op: "setWallPoints", id: intent.id, points: pointsOf(w) }] : [];
    }
    case "setWallPoints": {
      const w = wall(intent.id);
      return w ? [{ op: "setWallPoints", id: intent.id, points: pointsOf(w) }] : [];
    }
    case "insertOpening": {
      // The new parts go and the run gets its old points back (its kind and fields never changed).
      const w = wall(intent.id);
      if (!w) return [];
      return [
        ...(intent.afterRef === null ? [] : [{ op: "removeWall", id: intent.afterRef } as const]),
        { op: "removeWall", id: intent.openingRef },
        { op: "setWallPoints", id: intent.id, points: pointsOf(w) },
      ];
    }
    case "area":
      return areaInverse(intent.call, snap, resolve, inverseOf);
  }
}

/** A step from its intents, each undone against the state before the step (a step's intents touch different things). */
export function stepOf(label: string, intents: readonly Intent[], snap: Snapshot, resolve?: (id: string) => string): Step {
  return { label, items: intents.map((redo) => ({ redo, undo: inverseOf(redo, snap, resolve) })) };
}

/** Whether a step cannot be undone (an item without an inverse). */
export const isIrreversible = (step: Step): boolean => step.items.some((i) => i.undo === null);

// ---------------------------------------------------------------- the history

export type HistoryState = {
  /** The map the steps belong to; another map starts an empty history. */
  mapId: string | null;
  past: Step[];
  future: Step[];
  /** History name -> the id that now holds it (see the module comment). */
  aliases: Readonly<Record<string, string>>;
  /** Shown once after an edit that cleared the history because it cannot be undone. */
  notice: string | null;
};

export const EMPTY_HISTORY: HistoryState = { mapId: null, past: [], future: [], aliases: {}, notice: null };

/** The id a history name now stands for (the name itself when it was never re-created). */
export function resolveId(aliases: Readonly<Record<string, string>>, id: string): string {
  let current = id;
  for (let i = 0; i < 64; i++) {
    const next = aliases[current];
    if (next === undefined || next === current) return current;
    current = next;
  }
  return current;
}

/** The state for `mapId`: unchanged for the same map, empty for another. */
export function forMap(state: HistoryState, mapId: string): HistoryState {
  return state.mapId === mapId ? state : { ...EMPTY_HISTORY, mapId };
}

/** A new step on top: the redo stack is dropped and the oldest step falls off past HISTORY_LIMIT. An irreversible step clears the history. */
export function pushStep(state: HistoryState, mapId: string, step: Step): HistoryState {
  const s = forMap(state, mapId);
  if (isIrreversible(step)) return { ...s, past: [], future: [], notice: `${step.label} can't be undone.` };
  return { ...s, past: [...s.past, step].slice(-HISTORY_LIMIT), future: [], notice: null };
}

/** Takes a step off the history (an edit the server refused, so it never happened). */
export function dropStep(state: HistoryState, step: Step): HistoryState {
  return { ...state, past: state.past.filter((s) => s !== step), future: state.future.filter((s) => s !== step) };
}

export function addAlias(state: HistoryState, from: string, to: string): HistoryState {
  if (from === to || state.aliases[from] === to) return state;
  return { ...state, aliases: { ...state.aliases, [from]: to } };
}

/** Where `recordOriginal` keeps a name's published original in `aliases`, and the mark that stops `resolveId` there. */
const ORIGINAL_KEY = "original:";
const ORIGINAL_VALUE = "published=";

type Ids = { resolve: (id: string) => string; alias: (from: string, to: string) => void };

/**
 * Records the published object or run a deleted draft copy stood for (MF3: what `removeObject` / `combatMapWalls.remove`
 * return), so undoing the delete re-creates it as that copy (`originalOf`) however the history named it. Kept in the
 * aliases under `original:<name>`; the value is marked so `resolveId` never follows it on to the copy's id.
 */
export function recordOriginal(ids: Ids, name: string, original: string | null): void {
  if (original !== null) ids.alias(ORIGINAL_KEY + name, ORIGINAL_VALUE + original);
}

/**
 * The `original` an undo of a delete sends (`restoreObject`, `combatMapWalls.add`): what `recordOriginal` kept, else
 * the name itself when it is a server id (a published id when the GM named the row before the draft existed; the
 * server ignores anything that is not a published row free to copy), else nothing (a row the history created).
 */
export function originalOf(ids: Ids, name: string): string | undefined {
  const kept = ids.resolve(ORIGINAL_KEY + name);
  if (kept.startsWith(ORIGINAL_VALUE)) return kept.slice(ORIGINAL_VALUE.length);
  return name.startsWith("new:") ? undefined : name;
}

/** Ends the history (Publish, Discard). */
export const resetHistory = (mapId: string | null): HistoryState => ({ ...EMPTY_HISTORY, mapId });

/**
 * Whether the draft the history's ids belong to has ended (MF1): the map's draft id went from one draft to none or to
 * another (Publish or Discard, in this tab or another). A draft appearing (the first edit) ends nothing.
 */
export const draftEnded = (before: string | null, now: string | null): boolean => before !== null && before !== now;

/**
 * What `draftEnded` compares (MF3): the draft's id, and when Generate last wrote a layout into it. Generating into the
 * draft replaces the rows the history names, so it ends the history as Publish does; the draft appearing does not.
 */
export const draftEpoch = (status: { draftId: string; generatedAt?: number }): string => `${status.draftId}:${status.generatedAt ?? 0}`;

// ---------------------------------------------------------------- running steps

/** Runs one intent on the server. `ids.resolve` turns history names into ids; `ids.alias` records a created row's id. */
export type Executor = (intent: Intent, ids: { resolve: (id: string) => string; alias: (from: string, to: string) => void }) => Promise<void>;

/** The history as a small store the React side subscribes to (`useSyncExternalStore`). */
export type HistoryStore = {
  get: () => HistoryState;
  set: (update: (s: HistoryState) => HistoryState) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createHistoryStore(initial: HistoryState = EMPTY_HISTORY): HistoryStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(update) {
      const next = update(state);
      if (next === state) return;
      state = next;
      for (const l of listeners) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Runs intents one after another (an add's id is known to the intents after it). */
async function runAll(intents: readonly Intent[], store: HistoryStore, exec: Executor): Promise<void> {
  const ids = { resolve: (id: string) => resolveId(store.get().aliases, id), alias: (from: string, to: string) => store.set((s) => addAlias(s, from, to)) };
  for (const intent of intents) await exec(intent, ids);
}

/**
 * The editor's history runner: `perform` records a step at once (so steps keep the order the GM made them) and runs it;
 * `undo` / `redo` run one step after every edit in flight has settled, one at a time. A step the server refuses is
 * dropped; the error is rethrown for the editor's error line.
 */
export function createHistoryRunner(store: HistoryStore, exec: Executor) {
  const inflight = new Set<Promise<unknown>>();
  let queue: Promise<unknown> = Promise.resolve();

  function track<T>(p: Promise<T>): Promise<T> {
    inflight.add(p);
    const done = () => inflight.delete(p);
    p.then(done, done);
    return p;
  }

  async function perform(mapId: string, step: Step): Promise<void> {
    if (step.items.length === 0) return;
    store.set((s) => pushStep(s, mapId, step));
    try {
      await track(runAll(step.items.map((i) => i.redo), store, exec));
    } catch (e) {
      store.set((s) => dropStep(s, step));
      throw e;
    }
  }

  function travel(direction: "undo" | "redo"): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      await Promise.allSettled([...inflight]);
      const s = store.get();
      const step = direction === "undo" ? s.past.at(-1) : s.future.at(-1);
      if (step === undefined) return false;
      // Moved first, so a second press while this one runs takes the next step.
      store.set((st) =>
        direction === "undo"
          ? { ...st, past: st.past.slice(0, -1), future: [...st.future, step], notice: null }
          : { ...st, future: st.future.slice(0, -1), past: [...st.past, step], notice: null },
      );
      const intents = direction === "undo" ? [...step.items].reverse().flatMap((i) => i.undo ?? []) : step.items.map((i) => i.redo);
      try {
        await runAll(intents, store, exec);
      } catch (e) {
        store.set((st) => dropStep(st, step));
        throw e;
      }
      return true;
    };
    // Queued, not tracked as in flight: a travel waits for the edits in flight, never for itself.
    const p = queue.then(run, run);
    queue = p.catch(() => undefined);
    return p;
  }

  return {
    perform,
    undo: () => travel("undo"),
    redo: () => travel("redo"),
    /** Resolves once every edit, undo and redo in flight has settled (Publish waits for it). */
    settled: () => Promise.allSettled([...inflight, queue]).then(() => undefined),
  };
}

export type HistoryRunner = ReturnType<typeof createHistoryRunner>;

// ---------------------------------------------------------------- the draft's new ids

/**
 * The ids the first edit's draft gave the map's objects or runs (ME5: the draft copies them in order, then the edit
 * adds or removes its own). `before` are the published rows, `after` the draft's; `removed` / `added` the rows the edit
 * itself removed (published ids) or created. Null when the two lists do not line up kind for kind (another edit raced
 * it), so nothing is guessed.
 */
export function pairDraftIds(
  before: readonly { _id: string; kind: string }[],
  after: readonly { _id: string; kind: string }[],
  removed: ReadonlySet<string> = new Set(),
  added: ReadonlySet<string> = new Set(),
): Map<string, string> | null {
  const from = before.filter((o) => !removed.has(o._id));
  const to = after.filter((o) => !added.has(o._id));
  if (from.length !== to.length) return null;
  const out = new Map<string, string>();
  for (let i = 0; i < from.length; i++) {
    if (from[i]!.kind !== to[i]!.kind) return null;
    if (from[i]!._id !== to[i]!._id) out.set(from[i]!._id, to[i]!._id);
  }
  return out;
}

/** Where `addObject` puts a click, and whether a follow-up move is needed to land exactly on `spec`. */
export function needsMoveAfterAdd(spec: ObjectSpec, w: number, h: number): boolean {
  const at = placePoint(spec.x, spec.y, w, h);
  return at.x !== spec.x || at.y !== spec.y;
}

/** A fresh history name for a row a step creates. */
let handle = 0;
export const newRef = (): string => `new:${++handle}`;

/** A placeholder id the client shows until the server's row arrives (never sent). */
export const isOptimisticId = (id: string): boolean => id.startsWith("optimistic:");
