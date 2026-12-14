// The effect editor's state (plan homebrew, tracer HB11): the draft is the entry's JSON value itself, changed only by
// the edits below, each a plain object (`EditOp`) applied by `applyEdit` without touching the old value. Opening a
// stored text and saving it back without an edit gives the same text (`openEffect` / `effectText`). The web editor and
// the phone (PH2) share this module. Pure: no React, no DOM, no descriptor.

import { formatPath, type Path } from "../effect-schema/issues";

/** An effect entry being edited: plain JSON (objects, lists, text, numbers, yes / no). */
export type Draft = unknown;

/** One edit. Paths are lists of keys and indexes from the entry's root (`["uses", 0, "steps", 2]`). */
export type EditOp =
  /** Set (or add) the value at `path`. */
  | { op: "set"; path: Path; value: unknown }
  /** Remove an optional field (the last part of `path` is its key). */
  | { op: "unset"; path: Path }
  /** Insert `item` into the list at `path` before `index` (the list's length appends). */
  | { op: "insert"; path: Path; index: number; item: unknown }
  /** Remove item `index` of the list at `path`. */
  | { op: "remove"; path: Path; index: number }
  /** Move item `from` of the list at `path` to position `to`. */
  | { op: "move"; path: Path; from: number; to: number }
  /**
   * Insert a copy of item `index` after it; its own `id`, if it has one, becomes a fresh id, and so do the ids of the
   * `choose` / `optional` steps inside a copied step (HB14).
   */
  | { op: "duplicate"; path: Path; index: number };

export type OpenResult = { ok: true; draft: Draft } | { ok: false; reason: string };

/** Opens a stored effect text. A text that is not JSON is refused (the editor says so and offers nothing to save). */
export function openEffect(text: string): OpenResult {
  try {
    return { ok: true, draft: JSON.parse(text) as Draft };
  } catch {
    return { ok: false, reason: "The stored effect is not valid JSON." };
  }
}

/** The text a draft saves as: compact JSON, as rows store it. */
export const effectText = (draft: Draft): string => JSON.stringify(draft);

/** A new card effect with no uses yet (`cardId` is the card's id; the resolver sets it on read anyway). */
export const newCardEffect = (cardId: string): Draft => ({ cardId, uses: [] });

/** The value at `path`, or `undefined`. */
export function getAt(root: Draft, path: Path): unknown {
  let v: unknown = root;
  for (const part of path) {
    if (v === null || typeof v !== "object") return undefined;
    v = (v as Record<string | number, unknown>)[part];
  }
  return v;
}

/** `root` with the value at `path` replaced by `update(old)`; every container on the way is copied, nothing changed. */
function updateAt(root: Draft, path: Path, update: (old: unknown) => unknown): Draft {
  if (path.length === 0) return update(root);
  const [head, ...rest] = path;
  if (Array.isArray(root)) {
    const copy = root.slice();
    copy[head as number] = updateAt(root[head as number], rest, update);
    return copy;
  }
  const obj = root !== null && typeof root === "object" ? (root as Record<string, unknown>) : {};
  return { ...obj, [head]: updateAt(obj[head as string], rest, update) };
}

const listAt = (root: Draft, path: Path): unknown[] => {
  const list = getAt(root, path);
  if (!Array.isArray(list)) throw new Error(`No list at ${formatPath(path) || "the root"}.`);
  return list;
};

/** Every `id` text anywhere in the draft (use ids, pick ids, option ids). */
export function idsIn(root: Draft): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      v.forEach(walk);
      return;
    }
    for (const [k, child] of Object.entries(v)) {
      if (k === "id" && typeof child === "string") out.add(child);
      else walk(child);
    }
  };
  walk(root);
  return out;
}

/** `base`, or `base-2`, `base-3`, … : the first that no `id` in the draft uses. */
export function freshId(root: Draft, base: string): string {
  const taken = idsIn(root);
  if (!taken.has(base)) return base;
  let i = 2;
  while (taken.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

/** An item with an `id` field gets a fresh one (unique in the draft); anything else comes back as it is. */
export function withFreshId(root: Draft, item: unknown, base: string): unknown {
  if (item === null || typeof item !== "object" || Array.isArray(item) || !("id" in item)) return item;
  const current = (item as { id?: unknown }).id;
  const stem = typeof current === "string" && current !== "" ? current.replace(/-\d+$/, "") : base;
  return { ...item, id: freshId(root, stem) };
}

/**
 * HB14: in a copied step (not a whole use: pick ids are unique per use), every nested `choose` and `optional` step gets
 * a fresh id too, and the copy's own references to them (`chosen` gates, `distinctFrom`) follow, so a duplicated step
 * never clashes with its original. References from outside the copy keep naming the original.
 */
function freshNestedPicks(root: Draft, item: unknown): unknown {
  if (item === null || typeof item !== "object" || Array.isArray(item) || "activation" in item) return item;
  const taken = idsIn(root);
  idsIn(item).forEach((id) => taken.add(id));
  const renames = new Map<string, string>();
  const rename = (v: unknown, top: boolean): unknown => {
    if (Array.isArray(v)) return v.map((x) => rename(x, false));
    if (v === null || typeof v !== "object") return v;
    const o = { ...(v as Record<string, unknown>) };
    if (!top && (o.kind === "choose" || o.kind === "optional") && typeof o.id === "string") {
      const stem = o.id.replace(/-\d+$/, "");
      let i = 2;
      while (taken.has(`${stem}-${i}`)) i++;
      const next = `${stem}-${i}`;
      taken.add(next);
      renames.set(o.id, next);
      o.id = next;
    }
    for (const [k, child] of Object.entries(o)) if (k !== "id") o[k] = rename(child, false);
    return o;
  };
  const renamed = rename(item, true);
  if (renames.size === 0) return renamed;
  const relink = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(relink);
    if (v === null || typeof v !== "object") return v;
    const o = { ...(v as Record<string, unknown>) };
    if (o.kind === "chosen" && typeof o.choice === "string" && renames.has(o.choice) && "option" in o) o.choice = renames.get(o.choice);
    if (typeof o.distinctFrom === "string" && renames.has(o.distinctFrom)) o.distinctFrom = renames.get(o.distinctFrom);
    for (const [k, child] of Object.entries(o)) if (typeof child === "object") o[k] = relink(child);
    return o;
  };
  return relink(renamed);
}

/** Applies one edit; the old draft is never changed. A path that names nothing throws (a programming error). */
export function applyEdit(root: Draft, edit: EditOp): Draft {
  switch (edit.op) {
    case "set":
      return updateAt(root, edit.path, () => edit.value);
    case "unset": {
      const key = edit.path[edit.path.length - 1];
      return updateAt(root, edit.path.slice(0, -1), (old) => {
        if (old === null || typeof old !== "object" || Array.isArray(old)) return old;
        const rest = { ...(old as Record<string, unknown>) };
        delete rest[key as string];
        return rest;
      });
    }
    case "insert": {
      const list = listAt(root, edit.path);
      const index = Math.max(0, Math.min(edit.index, list.length));
      return updateAt(root, edit.path, () => [...list.slice(0, index), edit.item, ...list.slice(index)]);
    }
    case "remove": {
      const list = listAt(root, edit.path);
      return updateAt(root, edit.path, () => list.filter((_, i) => i !== edit.index));
    }
    case "move": {
      const list = listAt(root, edit.path);
      const { from, to } = edit;
      if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return root;
      const copy = list.slice();
      const [item] = copy.splice(from, 1);
      copy.splice(to, 0, item);
      return updateAt(root, edit.path, () => copy);
    }
    case "duplicate": {
      const list = listAt(root, edit.path);
      const item = list[edit.index];
      if (item === undefined) return root;
      const copy = freshNestedPicks(root, withFreshId(root, JSON.parse(JSON.stringify(item)) as unknown, "copy"));
      return updateAt(root, edit.path, () => [...list.slice(0, edit.index + 1), copy, ...list.slice(edit.index + 1)]);
    }
  }
}

/** Whether a move from `from` by `delta` (-1 up, +1 down) stays in a list of `length` items. */
export const canMove = (from: number, delta: number, length: number): boolean => from + delta >= 0 && from + delta < length;
