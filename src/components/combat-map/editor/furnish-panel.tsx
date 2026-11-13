"use client";

import { useAction, useQuery } from "convex/react";
import { useCallback, useId, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import { areaRoom, MAX_THEME, polygonArea, rectRoom, roomAt, roomBounds, runRoom, type FurnishRoom, type Pt } from "@/lib/combat-map/furnish";
import type { WallView } from "../../../../convex/lib/combatMapWalls";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { FurnishResult } from "../../../../convex/combatMapFurnish";
import type { CombatMapLayout } from "../../../../convex/combatMaps";
import { FurnishSetting } from "../settings/furnish-setting";
import { useEditHistory, useEditor } from "./editor-state";
import { newRef, snapshotOf, stepOf, type Intent } from "./history";
import type { GestureEffect, SelectionItem } from "./selection";
import { selectedIds } from "./selection";
import { draftKey } from "./use-edit-mutations";

/**
 * The Furnish tool (plan map-editor ME11; docs/tasks/TASK-ME11.md). The GM picks a room (drags a rectangle, or taps
 * inside a closed wall run or a terrain area; a selected area or closed run is used when nothing was picked), types a
 * theme and presses Furnish: `combatMapFurnish.furnish` writes the result into the draft in one mutation, and the panel
 * records it as one undo step (`EditHistory.record`): the objects come back with `restoreObject`, the runs with
 * `addWall`, the floor with the paint undo, all against the map as it was when Furnish was pressed.
 */

/** Theme suggestions under the field. */
const THEME_CHIPS = ["tavern", "crypt", "library", "temple", "storeroom", "barracks"] as const;
/** A dragged rectangle snaps to half squares. */
const SNAP = 2;
const snap = (n: number) => Math.round(n * SNAP) / SNAP;

const COLORS = { line: "#e3b45a", fill: "rgba(227,180,90,0.14)" };

/** The room in effect: the one the GM picked on this map, else the selected area or closed wall run, else none. */
export function currentRoom(
  picked: FurnishRoom | null,
  mapId: string,
  areas: CombatMapLayout["areas"],
  areaId: string | null,
  wallIds: readonly string[],
  walls: readonly WallView[],
): FurnishRoom | null {
  if (picked !== null && picked.mapId === mapId) return picked;
  const area = areaId === null ? undefined : areas.find((a) => a.id === areaId);
  const fromArea = area ? areaRoom(area) : null;
  if (fromArea && fromArea.length >= 3) return { mapId, source: "area", points: fromArea };
  if (wallIds.length === 1) {
    const run = walls.find((w) => w._id === wallIds[0]);
    const poly = run ? runRoom(run.points) : null;
    if (poly) return { mapId, source: "walls", points: poly };
  }
  return null;
}

/** The panel's line for a room ("6 x 4 squares, a closed wall run"). */
export function roomLabel(room: FurnishRoom): string {
  const b = roomBounds(room.points);
  const size = `${Math.round((b.x1 - b.x0) * 10) / 10} x ${Math.round((b.y1 - b.y0) * 10) / 10} squares`;
  return `${size}, ${room.source === "box" ? "a dragged rectangle" : room.source === "walls" ? "a closed wall run" : "a terrain area"}`;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The message after a furnishing: what was placed, by whom, and why Claude did not when it did not. */
export function furnishMessage(result: FurnishResult): string {
  const parts = [plural(result.objects.length, "object")];
  if (result.floor) parts.push(`a ${result.floor.terrain} floor`);
  if (result.walls.length > 0) parts.push(plural(result.walls.length, "wall"));
  const placed = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;
  const dropped = result.dropped > 0 ? ` ${plural(result.dropped, "part")} that fell outside the room or on a wall ${result.dropped === 1 ? "was" : "were"} left out.` : "";
  if (result.furnishedBy === "claude") return `Claude placed ${placed}.${dropped} Undo takes it all back.`;
  const why =
    result.claude === "failed"
      ? `Claude couldn’t furnish this room (${result.reason ?? "error"}), so the keyword furnisher placed ${placed} instead.`
      : `Claude isn’t set up on this server, so the keyword furnisher placed ${placed}.`;
  return `${why}${dropped} Undo takes it all back.`;
}

/** The intents a furnishing stands for, and the history names its new rows go by. */
export function furnishIntents(result: FurnishResult, ref: () => string = newRef): { intents: Intent[]; aliases: [string, string][]; items: SelectionItem[] } {
  const intents: Intent[] = [];
  const aliases: [string, string][] = [];
  const items: SelectionItem[] = [];
  if (result.floor && result.floor.squares.length > 0) intents.push({ op: "paint", squares: result.floor.squares, paint: result.floor.terrain });
  for (const wall of result.walls) {
    const name = ref();
    intents.push({ op: "addWall", ref: name, wall: { kind: wall.kind, points: wall.points.map((p): [number, number] => [p[0]!, p[1]!]) } });
    aliases.push([name, wall.wallId]);
    items.push({ type: "wall", id: name });
  }
  for (const { objectId, object } of result.objects) {
    const name = ref();
    intents.push({ op: "restoreObject", ref: name, object });
    aliases.push([name, objectId]);
    items.push({ type: "object", id: name });
  }
  return { intents, aliases, items };
}

// ---------------------------------------------------------------- the map layer

type LayerArgs = {
  campaignId: Id<"campaigns">;
  layout: CombatMapLayout;
  walls: readonly WallView[];
  toSquares: (clientX: number, clientY: number) => { x: number; y: number };
  /** Redraws the whole edit overlay (it calls `draw`). */
  redraw: () => void;
};

/** The Furnish tool's pointer handling and overlay for the editor layer: a tap picks a room, a drag draws one. */
export function useFurnishTool({ campaignId, layout, walls, toSquares, redraw }: LayerArgs) {
  const editor = useEditor();
  const history = useEditHistory({ campaignId, mapId: layout._id });
  const { setFurnishRoom } = editor;
  const room = currentRoom(
    editor.furnishRoom,
    layout._id,
    layout.areas,
    editor.areaId === null ? null : history.resolve(editor.areaId),
    selectedIds(editor.selection, "wall").map(history.resolve),
    walls,
  );
  const points = room?.points ?? null;

  function effect(fx: GestureEffect): boolean {
    switch (fx.type) {
      case "click":
      case "longpress": {
        const p = toSquares(fx.x, fx.y);
        const hit = roomAt(p.x, p.y, walls, layout.areas);
        setFurnishRoom(hit ? { mapId: layout._id, ...hit } : null);
        redraw();
        return true;
      }
      case "box": {
        // The layer draws the box while it moves; its end becomes the room.
        if (fx.phase !== "end") return false;
        const a = toSquares(fx.x0, fx.y0);
        const b = toSquares(fx.x, fx.y);
        const clampX = (n: number) => Math.min(layout.w, Math.max(0, snap(n)));
        const clampY = (n: number) => Math.min(layout.h, Math.max(0, snap(n)));
        const rect = rectRoom(clampX(a.x), clampY(a.y), clampX(b.x), clampY(b.y));
        setFurnishRoom(polygonArea(rect) >= 1 ? { mapId: layout._id, source: "box", points: rect } : null);
        redraw();
        return true;
      }
      case "drag":
        return true;
      default:
        return false;
    }
  }

  const draw = useCallback(
    (ctx: CanvasRenderingContext2D, cell: number, u: number) => {
      if (points === null) return;
      ctx.save();
      ctx.beginPath();
      points.forEach(([x, y]: Pt, i: number) => (i === 0 ? ctx.moveTo(x * cell, y * cell) : ctx.lineTo(x * cell, y * cell)));
      ctx.closePath();
      ctx.fillStyle = COLORS.fill;
      ctx.fill();
      ctx.setLineDash([8 * u, 5 * u]);
      ctx.lineWidth = 3 * u;
      ctx.strokeStyle = COLORS.line;
      ctx.stroke();
      ctx.restore();
    },
    [points],
  );

  return { effect, draw };
}

// ---------------------------------------------------------------- the panel

/** GM, Edit tools card with the Furnish tool: the room, the theme, Furnish, the campaign setting and the result. */
export function FurnishPanel({ campaignId, layout }: { campaignId: Id<"campaigns">; layout: CombatMapLayout }) {
  const editor = useEditor();
  const history = useEditHistory({ campaignId, mapId: layout._id });
  const wallList = useQuery(api.combatMapWalls.list, draftKey(campaignId, layout._id));
  const walls = wallList?.walls ?? [];
  const furnish = useAction(api.combatMapFurnish.furnish);
  const [theme, setTheme] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const themeId = useId();
  const room = currentRoom(
    editor.furnishRoom,
    layout._id,
    layout.areas,
    editor.areaId === null ? null : history.resolve(editor.areaId),
    selectedIds(editor.selection, "wall").map(history.resolve),
    walls,
  );

  async function run() {
    if (room === null || theme.trim() === "" || busy) return;
    // The undo is computed against the map as it is now, before anything lands.
    const before = snapshotOf(layout, walls);
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await furnish({ campaignId, mapId: layout._id, room: room.points, theme: theme.trim() });
      const { intents, aliases, items } = furnishIntents(result);
      if (intents.length > 0) {
        history.record(stepOf(`Furnish ${theme.trim()}`.slice(0, 60), intents, before, history.resolve), aliases);
        editor.select(items);
      }
      setMessage(furnishMessage(result));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cm-ed-sub" data-testid="combat-furnish">
      <span className="cm-muted cm-ed-note">
        Drag over the map to draw a room, or tap inside a closed wall run or a terrain area. Then name a theme and press Furnish.
      </span>
      <p role="status" className="cm-muted cm-m0" data-testid="combat-furnish-room">
        {room ? `Room: ${roomLabel(room)}.` : "No room picked yet."}
      </p>
      <label className="cm-lbl" htmlFor={themeId}>
        Theme
      </label>
      <input
        id={themeId}
        className="cm-ta"
        type="text"
        value={theme}
        maxLength={MAX_THEME}
        placeholder="e.g. tavern, crypt, wizard's study"
        onChange={(e) => setTheme(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void run();
        }}
      />
      <div className="cm-row" role="group" aria-label="Suggested themes">
        {THEME_CHIPS.map((chip) => (
          <BrandButton key={chip} type="button" variant="tool" size="sm" aria-pressed={theme.trim() === chip} onClick={() => setTheme(chip)}>
            {chip}
          </BrandButton>
        ))}
      </div>
      <div className="cm-row">
        <BrandButton type="button" variant="confirm" size="sm" disabled={room === null || theme.trim() === "" || busy} onClick={() => void run()}>
          {busy ? "Furnishing…" : "✨ Furnish"}
        </BrandButton>
        {room !== null && editor.furnishRoom !== null ? (
          <BrandButton type="button" variant="neutral" size="sm" onClick={() => editor.setFurnishRoom(null)}>
            Clear room
          </BrandButton>
        ) : null}
      </div>
      {message ? (
        <p role="status" className="cm-muted cm-m0" data-testid="combat-furnish-msg">
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="cm-alert cm-m0">
          {error}
        </p>
      ) : null}
      <FurnishSetting campaignId={campaignId} />
    </div>
  );
}
