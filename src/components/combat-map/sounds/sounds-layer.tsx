"use client";

import "./sounds.css";

import { useQuery } from "convex/react";
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";
import { rootScale } from "@/lib/css-zoom";
import { clampSpotCentre, MAX_SPOT_RADIUS, MIN_SPOT_RADIUS, type Point } from "@/lib/domain/audio";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { CombatMapViewport, MapLayerProps } from "../slots";
import { useRemoveSpot, useUpdateSpot, type Spot } from "./use-spots";

/** Arrow keys move a focused marker one square. */
const KEY_STEPS: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** The marker's box: this wide (sounds.css), at most this tall, kept this far inside the window (CSS px). */
const BOX = { width: 280, height: 300, gap: 8 };

/**
 * GM only, in Play: a marker for each sound placed on the map, with a faint ring at its radius. Drag it or use the arrow
 * keys to move it; select it for its volume, radius, on and off, and Remove. Mounted under the tokens, so a token on the
 * same square stays in reach. Not shown while the GM previews a player's view: players never see markers.
 */
export function SoundsLayer({ campaignId, role, map, viewport, previewCharacterId }: MapLayerProps) {
  const shown = role === "gm" && previewCharacterId === null;
  const spots = useQuery(api.audioSpots.list, shown ? { campaignId, mapId: map._id } : "skip");
  const [error, setError] = useState<string | null>(null);
  if (!shown || spots === undefined) return null;
  return (
    <div className="cm-snd" data-testid="map-sounds">
      {spots.map((spot) => (
        <Marker key={spot._id} campaignId={campaignId} spot={spot} viewport={viewport} onError={setError} />
      ))}
      {error === null ? null : (
        <p role="alert" className="cm-alert cm-snd-error">
          {error}
          <BrandButton type="button" variant="cancel" size="sm" onClick={() => setError(null)}>
            Dismiss
          </BrandButton>
        </p>
      )}
    </div>
  );
}

type MarkerProps = { campaignId: Id<"campaigns">; spot: Spot; viewport: CombatMapViewport; onError: (message: string | null) => void };

/** `from`: the pointer's place on the map at the press, in squares. */
type Drag = { pointerId: number; sx: number; sy: number; from: Point; moved: boolean };

function Marker({ campaignId, spot, viewport, onError }: MarkerProps) {
  const update = useUpdateSpot();
  const boxId = `cm-snd-${useId()}`;
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  /** A drag ended on this marker: the click the browser sends after it must not open the box. */
  const dragged = useRef(false);
  const [held, setHeld] = useState<Point | null>(null);
  const [open, setOpen] = useState(false);
  const { cell, zoom, pad, toSquares } = viewport;
  const step = cell * zoom;
  const at = held ?? spot;

  function move(to: Point) {
    const { x, y } = clampSpotCentre(to, viewport);
    if (x === spot.x && y === spot.y) return;
    onError(null);
    update({ campaignId, spotId: spot._id, change: { x, y } }).catch((e: unknown) => onError(errorMessage(e)));
  }
  /** Where a drag has taken the centre: as far from its place as the pointer is from where it was pressed. */
  function dragTo(d: Drag, e: ReactPointerEvent): Point {
    const now = toSquares(e.clientX, e.clientY);
    return clampSpotCentre({ x: spot.x + now.x - d.from.x, y: spot.y + now.y - d.from.y }, viewport);
  }
  function onPointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
    // The map board pans on a pointer down it sees undisturbed (map-view/context.ts).
    e.stopPropagation();
    if (e.button !== 0) return;
    dragged.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, from: toSquares(e.clientX, e.clientY), moved: false };
  }
  function onPointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 3) d.moved = true;
    if (d.moved) setHeld(dragTo(d, e));
  }
  function onPointerUp(e: ReactPointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    setHeld(null);
    if (!d.moved) return;
    dragged.current = true;
    move(dragTo(d, e));
  }
  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    const by = KEY_STEPS[e.key];
    // The map's own keys (arrows and Delete act on the selected token) are not meant while a marker has the focus.
    if (by || e.key === "Delete" || e.key === "Backspace") e.stopPropagation();
    if (!by) return;
    e.preventDefault();
    move({ x: spot.x + by[0], y: spot.y + by[1] });
  }
  /** Beside the marker, inside the window. The box is in the top layer (`position: fixed`), so the map never clips it. */
  function placeBox() {
    if (!button.current || !box.current) return;
    // Client px over the root zoom = the box's CSS px (dcm-1i3z).
    const scale = rootScale();
    const rect = button.current.getBoundingClientRect();
    const right = rect.right / scale + BOX.gap;
    const fits = right + BOX.width + BOX.gap <= window.innerWidth / scale;
    const left = fits ? right : rect.left / scale - BOX.gap - BOX.width;
    const top = Math.min(rect.top / scale, window.innerHeight / scale - BOX.height - BOX.gap);
    box.current.style.left = `${Math.round(Math.max(BOX.gap, left))}px`;
    box.current.style.top = `${Math.round(Math.max(BOX.gap, top))}px`;
  }

  return (
    <div className="cm-snd-spot" data-on={spot.on} style={{ left: (at.x + pad) * step, top: (at.y + pad) * step }}>
      <span className="cm-snd-ring" aria-hidden="true" style={{ width: 2 * spot.radius * step, height: 2 * spot.radius * step }} />
      <button
        ref={button}
        type="button"
        className="cm-snd-marker"
        data-testid="map-sound"
        data-at={`${spot.x},${spot.y}`}
        data-held={held !== null}
        aria-label={`Sound: ${spot.name}, ${spot.on ? "on" : "off"}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={spot.name}
        popoverTarget={boxId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = null;
          setHeld(null);
        }}
        onClick={(e) => {
          // `detail` 0 is the keyboard (Enter, Space), which never follows a drag.
          if (dragged.current && e.detail !== 0) {
            dragged.current = false;
            e.preventDefault();
            return;
          }
          placeBox();
        }}
        onKeyDown={onKeyDown}
      >
        <span aria-hidden="true">♪</span>
      </button>
      <div
        ref={box}
        id={boxId}
        popover="auto"
        role="dialog"
        aria-label={`Sound: ${spot.name}`}
        className="cm-snd-box"
        onToggle={(e) => setOpen(e.newState === "open")}
        // Inside the map in the page's tree: its keys never reach the map's shortcuts and its pointer never pans.
        onKeyDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {open ? <Controls campaignId={campaignId} spot={spot} /> : null}
      </div>
    </div>
  );
}

function Controls({ campaignId, spot }: { campaignId: Id<"campaigns">; spot: Spot }) {
  const update = useUpdateSpot();
  const remove = useRemoveSpot();
  const [error, setError] = useState<string | null>(null);
  const run = (call: Promise<unknown>) => {
    setError(null);
    call.catch((e: unknown) => setError(errorMessage(e)));
  };
  const spotId = spot._id;
  return (
    <>
      <strong className="cm-snd-name">{spot.name}</strong>
      <Slider
        label="Volume"
        unit="%"
        min={0}
        max={100}
        value={Math.round(spot.volume * 100)}
        onCommit={(value) => run(update({ campaignId, spotId, change: { volume: value / 100 } }))}
      />
      <Slider
        label="Radius"
        unit={spot.radius === 1 ? " square" : " squares"}
        min={MIN_SPOT_RADIUS}
        max={MAX_SPOT_RADIUS}
        value={spot.radius}
        onCommit={(radius) => run(update({ campaignId, spotId, change: { radius } }))}
      />
      <div className="cm-row">
        <BrandButton type="button" variant="neutral" onClick={() => run(update({ campaignId, spotId, change: { on: !spot.on } }))}>
          {spot.on ? "Turn off" : "Turn on"}
        </BrandButton>
        <BrandButton type="button" variant="danger" onClick={() => run(remove({ campaignId, spotId }))}>
          Remove
        </BrandButton>
      </div>
      {error === null ? null : (
        <p role="alert" className="cm-alert cm-m0">
          {error}
        </p>
      )}
    </>
  );
}

type SliderProps = { label: string; unit: string; min: number; max: number; value: number; onCommit: (value: number) => void };

/** Moves freely while dragged; the new value is sent once, when it is let go (as the sound dock's track volume). */
function Slider({ label, unit, min, max, value, onCommit }: SliderProps) {
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft !== value) onCommit(draft);
  };
  return (
    <label className="cm-snd-field">
      <span className="cm-lbl">{label}</span>
      <span className="cm-muted">
        {shown}
        {unit}
      </span>
      <input
        type="range"
        className="cm-snd-range"
        aria-label={label}
        min={min}
        max={max}
        step={1}
        value={shown}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
    </label>
  );
}
