"use client";

import { useQuery } from "convex/react";
import { useId, useMemo, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { useAiOn } from "@/lib/campaign-ai";
import { mapLightReach } from "@/lib/domain/combat-map/light";
import { SIGHT_DEFAULTS, SIGHT_LABEL, SIGHT_MODES, sightOf, type SightMode } from "@/lib/domain/combat-map/sight";
import type { ObjectKind } from "@/lib/domain/combat-map/spec";
import { OBJECT_LIGHTS, type ObjectLight, type SpriteRef } from "../../../../convex/lib/validators/combatMaps";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { CombatMapLayout } from "../../../../convex/combatMaps";
import type { EditToolsPanelProps } from "../slots";
import {
  OBJECT_R_MAX,
  OBJECT_R_MIN,
  OBJECT_R_STEP,
  OBJECT_ROT_STEP,
  objectLabel,
  PAINT_TERRAINS,
  PLACEABLE_KINDS,
  PLACEABLE_OBJECTS,
  sameRef,
} from "./edit-model";
import { NoticeToasts } from "../hud/toasts";
import { DraftBar } from "./draft-bar";
import { toolFor, useEditor, type EditTool } from "./editor-state";
import { selectedIds, visibleSelection } from "./selection";
import { GROUP_LABEL, searchPalette, type ObjectItem, type PaletteGroup, type TextureItem } from "./sprite-palette";
import { TerrainToolOptions } from "./terrain-tools";
import { draftKey, useEditMutations } from "./use-edit-mutations";
import { useSpriteEditing, type SpriteEditing } from "./use-sprite-editing";
import { WallPanel, WallToolOptions } from "./wall-tools";
import { AreaToolOptions } from "./area-tools";
import { FurnishPanel } from "./furnish-panel";
import { ResizeMap } from "./resize-dialog";

/** The board's tool buttons. `painted`: for painted maps only (an uploaded image has no terrain or areas to edit). */
const TOOLS: readonly { tool: EditTool; label: string; painted: boolean; key: string }[] = [
  { tool: "pan", label: "✋ Move view", painted: false, key: "H" },
  { tool: "select", label: "⬚ Select", painted: false, key: "V" },
  { tool: "terrain", label: "🖌 Terrain", painted: true, key: "B" },
  { tool: "object", label: "🌲 Objects", painted: false, key: "O" },
  { tool: "wall", label: "🧱 Walls", painted: false, key: "W" },
  { tool: "area", label: "⬠ Areas", painted: true, key: "A" },
  { tool: "furnish", label: "✨ Furnish", painted: true, key: "" },
  { tool: "block", label: "▦ Block sight", painted: false, key: "" },
  { tool: "eraseTerrain", label: "⌫ Erase terrain", painted: true, key: "" },
  { tool: "eraseBlock", label: "⌫ Clear sight", painted: false, key: "" },
];

/** GM, left column in Edit (slot `EditToolsPanel`): the board's "Edit by hand" card and the selected object's panel. */
export function EditToolsPanel({ campaignId, map }: EditToolsPanelProps) {
  const layout = useQuery(api.combatMaps.get, draftKey(campaignId, map._id));
  return (
    <section className="cm-card" aria-labelledby="cm-edit-h">
      <h2 id="cm-edit-h" className="cm-h">
        Edit by hand
      </h2>
      {layout === undefined ? (
        <p role="status" className="cm-muted">
          Loading the map…
        </p>
      ) : layout === null ? (
        <p className="cm-muted">This map is gone.</p>
      ) : (
        <EditTools campaignId={campaignId} layout={layout} />
      )}
    </section>
  );
}

function EditTools({ campaignId, layout }: { campaignId: Id<"campaigns">; layout: CombatMapLayout }) {
  const editor = useEditor();
  const edits = useEditMutations(campaignId, layout._id);
  const sprites = useSpriteEditing(campaignId, layout);
  const wallList = useQuery(api.combatMapWalls.list, draftKey(campaignId, layout._id));
  const isImage = layout.source === "image";
  const aiOn = useAiOn();
  // Furnish is the AI tool (plan ai-switch): with the campaign's AI off it is not offered.
  const tools = TOOLS.filter((t) => (!isImage || !t.painted) && (aiOn || t.tool !== "furnish"));
  const tool = toolFor(editor.tool, isImage);
  const hasPaint = layout.cells.some((t) => t.layer === "terrain") || (layout.textureCells ?? []).length > 0;
  const resolve = edits.history.resolve;
  const selection = useMemo(
    () => visibleSelection(editor.selection, resolve, new Set(layout.objects.map((o) => o._id)), new Set((wallList?.walls ?? []).map((w) => w._id))),
    [editor.selection, resolve, layout.objects, wallList],
  );
  const selectedObjects = selectedIds(selection, "object");
  const selected = selection.length === 1 && selectedObjects.length === 1 ? (layout.objects.find((o) => o._id === selectedObjects[0]) ?? null) : null;
  const selectedWalls = selectedObjects.length === 0 ? selectedIds(selection, "wall") : [];
  const history = edits.history;

  // Shape, brush and size of the paint tools (ME9, terrain-tools.tsx).
  const brushes = (
    <>
      <TerrainToolOptions tool={tool} editor={editor} edits={edits} layout={layout} spritesActive={sprites.active} />
      {tool === "terrain" && hasPaint ? (
        <div className="cm-row cm-ed-brushes">
          <BrandButton type="button" variant="danger" size="sm" className="cm-ed-push" onClick={() => edits.clearPaint("terrain")}>
            Undo all painting
          </BrandButton>
        </div>
      ) : null}
    </>
  );

  const plainTerrains = (labelId: string, pressed: (terrain: string) => boolean) => (
    <div className="cm-ed-terrains" role="group" aria-labelledby={labelId}>
      {PAINT_TERRAINS.map(({ terrain, swatch }) => (
        <BrandButton key={terrain} type="button" variant="tool" size="sm" className="cm-ed-terrain" aria-pressed={pressed(terrain)} onClick={() => editor.setTerrain(terrain)}>
          <span aria-hidden="true" className="cm-ed-swatch" style={{ background: swatch }} />
          {terrain}
        </BrandButton>
      ))}
    </div>
  );

  return (
    <div className="cm-ed">
      <DraftBar campaignId={campaignId} mapId={layout._id} history={history} />
      {/* RB16 (answer F2): "Draft was published / discarded elsewhere" shows here while editing (the HUD's host is Play only). */}
      <NoticeToasts />

      <div className="cm-ed-row" role="group" aria-label="History">
        <BrandButton
          type="button"
          variant="neutral"
          size="sm"
          disabled={!history.canUndo}
          title={history.undoLabel ? `Undo ${history.undoLabel.toLowerCase()} (Ctrl / ⌘ + Z)` : "Nothing to undo"}
          onClick={edits.undo}
        >
          ↶ Undo
        </BrandButton>
        <BrandButton
          type="button"
          variant="neutral"
          size="sm"
          disabled={!history.canRedo}
          title={history.redoLabel ? `Redo ${history.redoLabel.toLowerCase()} (Ctrl / ⌘ + Shift + Z)` : "Nothing to redo"}
          onClick={edits.redo}
        >
          ↷ Redo
        </BrandButton>
      </div>
      {history.notice ? (
        <p role="status" className="cm-muted cm-ed-note cm-m0">
          {history.notice} The undo history starts again from here.
        </p>
      ) : null}

      {isImage ? null : (
        <div className="cm-ed-row">
          <ResizeMap campaignId={campaignId} layout={layout} />
        </div>
      )}

      <div className="cm-ed-tools" role="group" aria-label="Edit tool">
        {tools.map((t) => (
          <BrandButton
            key={t.tool}
            type="button"
            variant="tool"
            size="sm"
            aria-pressed={tool === t.tool}
            title={t.key ? `${t.label.slice(2)} (${t.key})` : undefined}
            onClick={() => editor.setTool(t.tool)}
          >
            {t.label}
          </BrandButton>
        ))}
      </div>

      {tool === "select" ? (
        <span className="cm-muted cm-ed-note">
          Click to select · Shift + click or long-press to add · drag over the map for a box · drag a selected item to move it · two fingers pan and zoom.
        </span>
      ) : null}

      {tool === "terrain" && sprites.active ? (
        <div className="cm-ed-sub">
          <TexturePicker textures={sprites.palette.textures} picked={editor.texture} onPick={editor.setTexture} />
          <span className="cm-lbl" id="cm-ed-plain">
            Without a texture
          </span>
          {plainTerrains("cm-ed-plain", (terrain) => editor.texture === null && editor.terrain === terrain)}
          {brushes}
        </div>
      ) : tool === "terrain" ? (
        <div className="cm-ed-sub">
          <span className="cm-lbl" id="cm-ed-ter">
            Terrain
          </span>
          {plainTerrains("cm-ed-ter", (terrain) => editor.terrain === terrain)}
          {brushes}
        </div>
      ) : null}

      {tool === "object" && sprites.active ? (
        <SpritePicker objects={sprites.palette.objects} picked={editor.sprite} onPick={editor.setSprite} />
      ) : tool === "object" ? (
        <div className="cm-ed-sub">
          <span className="cm-lbl" id="cm-ed-kinds">
            Click the map to place · click an object to select it · drag to move
          </span>
          <div className="cm-ed-kinds" role="group" aria-labelledby="cm-ed-kinds">
            {PLACEABLE_KINDS.map((kind) => (
              <BrandButton key={kind} type="button" variant="tool" size="sm" aria-pressed={editor.kind === kind} onClick={() => editor.setKind(kind)}>
                {PLACEABLE_OBJECTS[kind].label}
              </BrandButton>
            ))}
          </div>
        </div>
      ) : null}

      {tool === "wall" ? <WallToolOptions campaignId={campaignId} layout={layout} /> : null}

      {tool === "area" ? <AreaToolOptions campaignId={campaignId} layout={layout} /> : null}

      {tool === "furnish" && aiOn ? <FurnishPanel campaignId={campaignId} layout={layout} /> : null}

      {tool === "block" ? (
        <div className="cm-ed-sub">
          <span className="cm-muted">
            Paint squares that block sight (red). Use this for walls drawn on your own image, or anything the painter can’t know about.
          </span>
          {brushes}
        </div>
      ) : null}

      {tool === "eraseTerrain" ? (
        <div className="cm-ed-sub">
          <span className="cm-muted">Erase painted terrain under the brush; the map’s own layout shows again.</span>
          {brushes}
        </div>
      ) : null}

      {tool === "eraseBlock" ? (
        <div className="cm-ed-sub">
          <span className="cm-muted">Clear painted sight blockers under the brush.</span>
          {brushes}
        </div>
      ) : null}

      {selection.length > 0 || editor.clipboard !== null ? (
        <SelectionBar
          count={selection.length}
          canPaste={editor.clipboard !== null}
          onCopy={() => editor.setClipboard(edits.copy(selection))}
          onPaste={() => editor.clipboard && edits.paste(editor.clipboard, null)}
          onDuplicate={() => edits.paste(edits.copy(selection), null)}
          onDelete={() => edits.removeSelection(selection)}
          onClear={() => editor.select([])}
        />
      ) : null}

      {selected ? <ObjectPanel object={selected} sprites={sprites} edits={edits} onDone={() => editor.select([])} /> : null}

      {selectedWalls.length > 0 ? (
        <WallPanel campaignId={campaignId} layout={layout} wallIds={selectedWalls} onDelete={() => edits.removeSelection(selection)} onDone={() => editor.select([])} />
      ) : null}

      {editor.error ? (
        <p role="alert" className="cm-alert cm-m0">
          {editor.error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * What to do with the selection, as buttons for touch screens (the keyboard has Ctrl / ⌘ + C, V, D and Delete):
 * copy, paste, duplicate, delete, deselect.
 */
function SelectionBar({
  count,
  canPaste,
  onCopy,
  onPaste,
  onDuplicate,
  onDelete,
  onClear,
}: {
  count: number;
  canPaste: boolean;
  onCopy: () => void;
  onPaste: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onClear: () => void;
}) {
  return (
    <div className="cm-ed-sel" role="group" aria-label="Selection" data-testid="combat-selection-bar">
      <span className="cm-lbl" aria-live="polite">
        {count === 0 ? "Nothing selected" : count === 1 ? "1 item selected" : `${count} items selected`}
      </span>
      <div className="cm-ed-row">
        <BrandButton type="button" variant="neutral" size="sm" disabled={count === 0} title="Copy (Ctrl / ⌘ + C)" onClick={onCopy}>
          Copy
        </BrandButton>
        <BrandButton type="button" variant="neutral" size="sm" disabled={!canPaste} title="Paste (Ctrl / ⌘ + V)" onClick={onPaste}>
          Paste
        </BrandButton>
        <BrandButton type="button" variant="neutral" size="sm" disabled={count === 0} title="Duplicate (Ctrl / ⌘ + D)" onClick={onDuplicate}>
          Duplicate
        </BrandButton>
        {count > 1 ? (
          <BrandButton type="button" variant="danger" size="sm" title="Delete" onClick={onDelete}>
            Delete {count}
          </BrandButton>
        ) : null}
        {count > 0 ? (
          <BrandButton type="button" variant="cancel" size="sm" title="Deselect (Esc)" onClick={onClear}>
            Deselect
          </BrandButton>
        ) : null}
      </div>
    </div>
  );
}

/** A sprite's thumbnail on the checkerboard (sprites have transparent backgrounds). */
function Thumb({ src }: { src: string | null }) {
  if (src === null) return <span aria-hidden="true" className="cm-ed-thumb cm-ed-thumb-missing" />;
  // eslint-disable-next-line @next/next/no-img-element -- a cut sprite (static /sprite-packs file or the GM's upload), drawn at thumbnail size
  return <img className="cm-ed-thumb" src={src} alt="" width={40} height={40} loading="lazy" decoding="async" />;
}

/** Items grouped in palette order (setting, common, uploaded), empty groups left out. */
function grouped<T extends { group: PaletteGroup }>(items: readonly T[]): [PaletteGroup, T[]][] {
  const out: [PaletteGroup, T[]][] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (last && last[0] === item.group) last[1].push(item);
    else out.push([item.group, [item]]);
  }
  return out;
}

/**
 * Sprites style (P9): the object sprites of the map's setting, then common, then the campaign's uploaded ones,
 * with thumbnails and a search box. The picked sprite is placed with a click on the map (the first one until the
 * GM picks).
 */
function SpritePicker({ objects, picked, onPick }: { objects: readonly ObjectItem[]; picked: SpriteRef | null; onPick: (ref: SpriteRef) => void }) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const current = picked ?? objects[0]?.ref ?? null;
  const shown = searchPalette(objects, query);
  return (
    <div className="cm-ed-sub">
      <span className="cm-lbl">Click the map to place · click an object to select it · drag to move</span>
      <label className="cm-lbl" htmlFor={searchId}>
        Search sprites
      </label>
      <input id={searchId} className="cm-in" type="search" value={query} placeholder="oak, barrel, torch…" onChange={(e) => setQuery(e.target.value)} />
      {shown.length === 0 ? <p className="cm-muted cm-m0">No sprite matches “{query}”.</p> : null}
      <div className="cm-ed-sprites-scroll">
        {grouped(shown).map(([group, items]) => (
          <div key={group} className="cm-ed-sub" role="group" aria-label={`Sprites · ${GROUP_LABEL[group]}`}>
            <span className="cm-lbl">{GROUP_LABEL[group]}</span>
            <div className="cm-ed-sprites">
              {items.map((item) => (
                <BrandButton
                  key={item.key}
                  type="button"
                  variant="tool"
                  size="sm"
                  className="cm-ed-sprite"
                  aria-pressed={current !== null && sameRef(current, item.ref)}
                  title={`${item.name} · ${item.w} × ${item.h} squares`}
                  onClick={() => onPick(item.ref)}
                >
                  <Thumb src={item.thumb} />
                  <span className="cm-ed-sprite-name">{item.name}</span>
                </BrandButton>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Sprites style (P9): the terrain textures (setting, common, uploaded); each paints its terrain class too. */
function TexturePicker({ textures, picked, onPick }: { textures: readonly TextureItem[]; picked: SpriteRef | null; onPick: (ref: SpriteRef) => void }) {
  return (
    <>
      {grouped(textures).map(([group, items]) => (
        <div key={group} className="cm-ed-sub" role="group" aria-label={`Textures · ${GROUP_LABEL[group]}`}>
          <span className="cm-lbl">Textures · {GROUP_LABEL[group]}</span>
          <div className="cm-ed-sprites">
            {items.map((item) => (
              <BrandButton
                key={item.key}
                type="button"
                variant="tool"
                size="sm"
                className="cm-ed-sprite"
                aria-pressed={picked !== null && sameRef(picked, item.ref)}
                title={`${item.name} · paints ${item.terrain}`}
                onClick={() => onPick(item.ref)}
              >
                <Thumb src={item.thumb} />
                <span className="cm-ed-sprite-name">{item.name}</span>
              </BrandButton>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

type LayoutObject = CombatMapLayout["objects"][number];

/** The light names of the sprite light select (sprite packs Q1). */
const OBJECT_LIGHT_LABEL: Readonly<Record<ObjectLight, string>> = { none: "None", faintglow: "Faint glow", torch: "Torch", campfire: "Campfire" };

/**
 * A sprite object's light (plan lanes-2 E4.4, dcm-bxp.84; Q1: "none / faint glow / torch / campfire"): the sprite's own
 * light ("Default (torch)") or one picked by hand (`combatVision.setObjectLight`).
 */
function LightSelect({ object, spriteLight, onSet }: { object: LayoutObject; spriteLight: ObjectLight; onSet: (light: ObjectLight | "default") => void }) {
  const id = useId();
  return (
    <div className="cm-ed-row">
      <label htmlFor={id}>Light</label>
      <select
        id={id}
        className="cm-in"
        data-testid="combat-object-light"
        value={object.light ?? "default"}
        onChange={(e) => onSet(e.target.value as ObjectLight | "default")}
      >
        <option value="default">Default ({OBJECT_LIGHT_LABEL[spriteLight].toLowerCase()})</option>
        {OBJECT_LIGHTS.map((light) => (
          <option key={light} value={light}>
            {OBJECT_LIGHT_LABEL[light]}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * The board's selected-object card: sight setting (R7), light switch (R9), size, turn, Done and Delete. A sprite
 * object shows its sprite's name, and its manifest sight is the "Default" of the sight setting (D3).
 */
function ObjectPanel({
  object,
  sprites,
  edits,
  onDone,
}: {
  object: LayoutObject;
  sprites: SpriteEditing;
  edits: ReturnType<typeof useEditMutations>;
  onDone: () => void;
}) {
  // The sprite's own traits (the light picker's default), then with the GM's light override (dcm-bxp.84; traitsOf
  // applies it, as the server's `objectTraits`).
  const own = sprites.traitsOf({ sprite: object.sprite });
  const traits = sprites.traitsOf(object);
  const label = sprites.nameOf(object) ?? objectLabel(object.kind);
  const effective = sightOf({ kind: object.kind, sight: object.sight ?? null, traits, open: object.open ?? null });
  const fallback: SightMode = traits?.sight ?? (SIGHT_DEFAULTS as Readonly<Record<string, SightMode>>)[object.kind as ObjectKind] ?? "none";
  const reach = mapLightReach({ kind: object.kind, traits, dimReach: object.dimReach });
  const lit = object.lit !== false;
  return (
    <div className="cm-ed-obj" role="group" aria-label={`Selected object: ${label}`} data-testid="combat-object-panel">
      <strong className="cm-ed-obj-name">{label}</strong>
      <div className="cm-ed-row" role="group" aria-label="Sight">
        {SIGHT_MODES.map((mode) => (
          <BrandButton key={mode} type="button" variant="neutral" size="sm" aria-pressed={effective === mode} onClick={() => edits.setSight(object._id, mode)}>
            {SIGHT_LABEL[mode]}
          </BrandButton>
        ))}
      </div>
      <span className="cm-muted cm-ed-note">
        {object.sight === undefined ? (
          `Default for a ${label.toLowerCase()}: ${SIGHT_LABEL[fallback].toLowerCase()}.`
        ) : (
          <>
            Set by hand (default: {SIGHT_LABEL[fallback].toLowerCase()}).{" "}
            <BrandButton type="button" variant="neutral" size="sm" onClick={() => edits.setSight(object._id, "default")}>
              Use the default
            </BrandButton>
          </>
        )}
      </span>
      {own ? <LightSelect object={object} spriteLight={own.light} onSet={(light) => edits.setLight(object._id, light)} /> : null}
      {reach ? (
        <>
          <BrandButton type="button" variant="neutral" size="sm" className="cm-ed-start" aria-pressed={lit} onClick={() => edits.update(object._id, { lit: !lit })}>
            🔥 {lit ? "Lit · click to put out" : "Unlit · click to light"}
          </BrandButton>
          <span className="cm-muted cm-ed-note">
            At night: clear to {reach[0]} squares, dim to {reach[1]}.
          </span>
        </>
      ) : null}
      <div className="cm-ed-row">
        <BrandButton type="button" variant="neutral" size="sm" disabled={object.r <= OBJECT_R_MIN} onClick={() => edits.update(object._id, { r: object.r - OBJECT_R_STEP })}>
          Smaller
        </BrandButton>
        <BrandButton type="button" variant="neutral" size="sm" disabled={object.r >= OBJECT_R_MAX} onClick={() => edits.update(object._id, { r: object.r + OBJECT_R_STEP })}>
          Bigger
        </BrandButton>
        <BrandButton type="button" variant="neutral" size="sm" icon aria-label="Rotate left" onClick={() => edits.update(object._id, { rot: object.rot - OBJECT_ROT_STEP })}>
          ⟲
        </BrandButton>
        <BrandButton type="button" variant="neutral" size="sm" icon aria-label="Rotate right" onClick={() => edits.update(object._id, { rot: object.rot + OBJECT_ROT_STEP })}>
          ⟳
        </BrandButton>
      </div>
      <div className="cm-ed-row">
        <BrandButton type="button" variant="cancel" size="sm" onClick={onDone}>
          Done
        </BrandButton>
        <BrandButton
          type="button"
          variant="danger"
          size="sm"
          onClick={() => edits.removeSelection([{ type: "object", id: object._id }])}
        >
          Delete
        </BrandButton>
      </div>
    </div>
  );
}
