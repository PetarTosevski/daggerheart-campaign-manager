import type { OptimisticLocalStore } from "convex/browser";
import { useAction, useMutation, type ReactMutation } from "convex/react";
import type { FunctionArgs, FunctionReference } from "convex/server";
import {
  PLACEABLE_OBJECTS,
  builtinPlacement,
  builtinTextureTerrain,
  paintLayoutCells,
  paintLayoutTextures,
  paletteSlot,
  placePoint,
  type PaintValue,
  type PlaceableKind,
  type SpritePlacement,
  strokeLayers,
  uploadedPlacement,
  usedTextureCodes,
  textureCode,
} from "../../../../../../src/components/combat-map/editor/edit-model";
import type { MapSizeKey } from "../../../../../../src/components/combat-map/maps/sizes";
import { errorMessage } from "../../../../../../src/lib/convex-errors";
import type { SpriteRef } from "../../../../../../convex/lib/validators/combatMaps";

import { api } from "../../../convex";
import type { Id } from "../../../convex";
import type { CombatMapLayout } from "../contract";

function withOptimistic<M extends FunctionReference<"mutation">>(
  mutation: ReactMutation<M>,
  update: (store: OptimisticLocalStore, args: FunctionArgs<M>) => void,
): ReactMutation<M> {
  if (!("withOptimisticUpdate" in mutation)) return mutation;
  return mutation.withOptimisticUpdate(update);
}

type LayoutObject = CombatMapLayout["objects"][number];

/**
 * The editor's read of a map (ME5, ME6): `combatMaps.get` with `draft: true`, the draft's layout while the map has
 * one, else the published layout. Every edit writes to the draft, so the optimistic updates write this key only;
 * players and the play view (`combatMaps.live`) keep the published map until Publish.
 */
export function draftKey(campaignId: Id<"campaigns">, mapId: string) {
  return { campaignId, mapId, draft: true as const };
}

function readDraft(store: OptimisticLocalStore, campaignId: Id<"campaigns">, mapId: string): CombatMapLayout | null {
  return store.getQuery(api.combatMaps.get, draftKey(campaignId, mapId)) ?? null;
}

/** Sets the editor's draft layout (an edit, shown at once). */
export function patchDraft(store: OptimisticLocalStore, campaignId: Id<"campaigns">, mapId: string, next: CombatMapLayout) {
  const key = draftKey(campaignId, mapId);
  if (store.getQuery(api.combatMaps.get, key) != null) store.setQuery(api.combatMaps.get, key, next);
}

/**
 * Style and setting are live (ME5: `setStyle` and `setSetting` change the published map and its draft together): the
 * play view, the editor's draft read and any published read change at once.
 */
export function patchLiveAndDraft(
  store: OptimisticLocalStore,
  campaignId: Id<"campaigns">,
  mapId: string,
  patch: (layout: CombatMapLayout) => CombatMapLayout,
) {
  const liveKey = { campaignId };
  const live = store.getQuery(api.combatMaps.live, liveKey);
  if (live && live._id === mapId) store.setQuery(api.combatMaps.live, liveKey, patch(live));
  for (const { args, value } of store.getAllQueries(api.combatMaps.get)) {
    if (value && args.mapId === mapId) store.setQuery(api.combatMaps.get, args, patch(value));
  }
}

function updateObjectInLayouts(
  store: OptimisticLocalStore,
  campaignId: Id<"campaigns">,
  objectId: string,
  update: (o: LayoutObject, layout: CombatMapLayout) => LayoutObject | null,
) {
  for (const { args, value } of store.getAllQueries(api.combatMaps.get)) {
    if (args.draft !== true || !value || !value.objects.some((o) => o._id === objectId)) continue;
    const objects: LayoutObject[] = [];
    for (const o of value.objects) {
      if (o._id !== objectId) objects.push(o);
      else {
        const row = update(o, value);
        if (row !== null) objects.push(row);
      }
    }
    patchDraft(store, campaignId, args.mapId, { ...value, objects });
  }
}

function uploadedRows(store: OptimisticLocalStore, campaignId: Id<"campaigns">, mapId: string) {
  const sources = store.getQuery(api.combatMapStyle.spriteSources, { campaignId, mapId, draft: true });
  return sources?.view === "gm" ? sources.sprites : [];
}

function placementOf(store: OptimisticLocalStore, campaignId: Id<"campaigns">, mapId: string, ref: SpriteRef): SpritePlacement | null {
  if ("builtin" in ref) return builtinPlacement(ref.builtin);
  const row = uploadedRows(store, campaignId, mapId).find((r) => r._id === ref.uploaded);
  return row && row.category === "object" ? uploadedPlacement(row) : null;
}

/**
 * GM combat map edit mutations (same surface as the website editor). Edits write to the map's draft (ME5): the first
 * one makes it, and players keep the published map until the draft bar's Publish.
 */
export function useEditActions(campaignId: Id<"campaigns">, layout: CombatMapLayout, setError: (message: string | null) => void) {
  const mapId = layout._id;
  const fail = (e: unknown) => setError(errorMessage(e));
  const run = (p: unknown) => {
    void Promise.resolve(p).catch(fail);
  };

  const paintCells = withOptimistic(useMutation(api.combatMapEdit.paintCells), (store, args) => {
    const current = readDraft(store, args.campaignId, args.mapId);
    if (!current || current._id !== args.mapId) return;
    const paint = args.paint;
    if (typeof paint === "string") {
      const cells = paintLayoutCells(current.cells, current.w, args.squares, paint);
      const clearsTexture = strokeLayers(paint).some((l) => l.layer === "texture");
      const textureCells =
        clearsTexture && current.textureCells
          ? paintLayoutTextures(current.textureCells, current.w, args.squares, ".")
          : current.textureCells;
      patchDraft(store, args.campaignId, args.mapId, {
        ...current,
        cells,
        ...(textureCells === undefined ? {} : { textureCells }),
      });
      return;
    }
    const ref = paint.texture;
    const terrain =
      "builtin" in ref
        ? builtinTextureTerrain(ref.builtin)
        : (uploadedRows(store, args.campaignId, args.mapId).find((r) => r._id === ref.uploaded)?.terrain ?? null);
    const slot = paletteSlot(current.texturePalette ?? [], ref, usedTextureCodes(current.textureCells ?? []));
    if (terrain === null || slot === null) return;
    patchDraft(store, args.campaignId, args.mapId, {
      ...current,
      cells: paintLayoutCells(current.cells, current.w, args.squares, terrain),
      textureCells: paintLayoutTextures(current.textureCells ?? [], current.w, args.squares, textureCode(slot.index)),
      texturePalette: slot.palette,
    });
  });

  const clearPaint = withOptimistic(useMutation(api.combatMapEdit.clearPaint), (store, args) => {
    const current = readDraft(store, args.campaignId, args.mapId);
    if (!current) return;
    const cells = current.cells.filter((t) => t.layer !== args.layer);
    if (args.layer !== "terrain") {
      patchDraft(store, args.campaignId, args.mapId, { ...current, cells });
      return;
    }
    const { textureCells, texturePalette, ...rest } = current;
    void textureCells;
    void texturePalette;
    patchDraft(store, args.campaignId, args.mapId, { ...rest, cells });
  });

  const addObject = withOptimistic(useMutation(api.combatMapEdit.addObject), (store, args) => {
    const current = readDraft(store, args.campaignId, args.mapId);
    if (!current) return;
    const placement: SpritePlacement | null = args.sprite
      ? placementOf(store, args.campaignId, args.mapId, args.sprite)
      : args.kind
        ? { kind: args.kind, r: PLACEABLE_OBJECTS[args.kind].r }
        : null;
    if (placement === null) return;
    const at = placePoint(args.x, args.y, current.w, current.h);
    const _id = `optimistic:${current.objects.length}:${args.x},${args.y}` as Id<"combatMapObjects">;
    const object: LayoutObject = {
      _id,
      kind: placement.kind,
      ...(placement.variant === undefined ? {} : { variant: placement.variant }),
      x: at.x,
      y: at.y,
      r: placement.r,
      rot: 0,
      ...(args.sprite ? { sprite: args.sprite } : {}),
    };
    patchDraft(store, args.campaignId, args.mapId, { ...current, objects: [...current.objects, object] });
  });

  const moveObject = withOptimistic(useMutation(api.combatMapEdit.moveObject), (store, args) =>
    updateObjectInLayouts(store, args.campaignId, args.objectId, (o, map) => ({
      ...o,
      x: Math.max(0, Math.min(map.w, args.x)),
      y: Math.max(0, Math.min(map.h, args.y)),
    })),
  );

  const removeObject = withOptimistic(useMutation(api.combatMapEdit.removeObject), (store, args) =>
    updateObjectInLayouts(store, args.campaignId, args.objectId, () => null),
  );

  const setObjectSight = withOptimistic(useMutation(api.combatMapEdit.setObjectSight), (store, args) =>
    updateObjectInLayouts(store, args.campaignId, args.objectId, (o) => {
      const { sight, ...rest } = o;
      void sight;
      return args.sight === "default" ? rest : { ...rest, sight: args.sight };
    }),
  );

  const updateObject = withOptimistic(useMutation(api.combatMapEdit.updateObject), (store, args) =>
    updateObjectInLayouts(store, args.campaignId, args.objectId, (o) => ({
      ...o,
      ...(args.r === undefined ? {} : { r: args.r }),
      ...(args.rot === undefined ? {} : { rot: args.rot }),
      ...(args.lit === undefined ? {} : { lit: args.lit }),
    })),
  );

  const setStyleMut = withOptimistic(useMutation(api.combatMapStyle.setStyle), (store, args) =>
    patchLiveAndDraft(store, args.campaignId, args.mapId, (current) => ({ ...current, style: args.style })),
  );

  const setSettingMut = withOptimistic(useMutation(api.combatMapStyle.setSetting), (store, args) =>
    patchLiveAndDraft(store, args.campaignId, args.mapId, (current) => ({
      ...current,
      ...(args.setting === null ? {} : { setting: args.setting }),
      settingPicked: args.setting !== null,
    })),
  );

  const generateAction = useAction(api.combatMapGenerate.generate);
  const stopGenerate = useMutation(api.combatMapGenerate.stop);

  const isReal = (objectId: string) => !objectId.startsWith("optimistic:");

  return {
    paint(squares: number[], paint: PaintValue | { layer: "texture"; texture: SpriteRef }) {
      if (squares.length === 0) return;
      setError(null);
      if (typeof paint === "object") {
        run(paintCells({ campaignId, mapId, squares, paint }));
        return;
      }
      run(paintCells({ campaignId, mapId, squares, paint }));
    },
    clearPaint(layer: "terrain" | "block") {
      setError(null);
      run(clearPaint({ campaignId, mapId, layer }));
    },
    async add(kind: PlaceableKind, x: number, y: number) {
      setError(null);
      try {
        return (await addObject({ campaignId, mapId, kind, x, y })).objectId;
      } catch (e) {
        fail(e);
        return null;
      }
    },
    async addSprite(sprite: SpriteRef, x: number, y: number) {
      setError(null);
      try {
        return (await addObject({ campaignId, mapId, sprite, x, y })).objectId;
      } catch (e) {
        fail(e);
        return null;
      }
    },
    move(objectId: string, x: number, y: number) {
      if (!isReal(objectId)) return;
      setError(null);
      run(moveObject({ campaignId, objectId: objectId as Id<"combatMapObjects">, x, y }));
    },
    remove(objectId: string) {
      if (!isReal(objectId)) return;
      setError(null);
      run(removeObject({ campaignId, objectId: objectId as Id<"combatMapObjects"> }));
    },
    setSight(objectId: string, sight: "block" | "cover" | "none" | "default") {
      if (!isReal(objectId)) return;
      setError(null);
      run(setObjectSight({ campaignId, objectId: objectId as Id<"combatMapObjects">, sight }));
    },
    update(objectId: string, patch: { r?: number; rot?: number; lit?: boolean }) {
      if (!isReal(objectId)) return;
      setError(null);
      run(updateObject({ campaignId, objectId: objectId as Id<"combatMapObjects">, ...patch }));
    },
    setStyle(style: "classic" | "sprites") {
      setError(null);
      run(setStyleMut({ campaignId, mapId, style }));
    },
    setSetting(setting: { builtin: string } | { pack: Id<"spritePacks"> } | null) {
      setError(null);
      run(setSettingMut({ campaignId, mapId, setting }));
    },
    generate(args: {
      prompt: string;
      size: MapSizeKey;
      another?: boolean;
      setting?: { builtin: string } | { pack: Id<"spritePacks"> };
      /** The GM's answer when the map has a draft (MF2): "published" discards it, "draft" generates into it. */
      target?: "published" | "draft";
    }) {
      setError(null);
      return generateAction({ campaignId, mapId, ...args });
    },
    stopGenerate() {
      setError(null);
      run(stopGenerate({ campaignId, mapId }));
    },
  };
}
