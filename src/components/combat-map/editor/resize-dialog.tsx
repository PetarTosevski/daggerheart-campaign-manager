"use client";

import { useId, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { Modal } from "@/components/brand/modal";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { CombatMapLayout } from "../../../../convex/combatMaps";
import {
  ANCHORS,
  anchorName,
  AREA_SHAPE_LABEL,
  croppedPaint,
  DEFAULT_ODD_SIDE,
  isNoResize,
  MAP_BOUNDS,
  oddAxes,
  planResize,
  sidesFor,
  type Anchor,
  type OddSide,
} from "./area-model";
import { useAreaEdits } from "./area-tools";
import { objectLabel } from "./edit-model";

/**
 * Resize the map (plan map-editor ME10): a new width and height and an anchor picker (where the old map stays: a
 * corner, an edge or the centre). Everything on the map moves with it: objects, wall runs, painted squares and terrain
 * areas. Before a crop the dialog lists what it removes; Resize is one undo step (undo puts it all back). Painted and
 * generated maps only: an uploaded image keeps its own size.
 */
export function ResizeMap({ campaignId, layout }: { campaignId: Id<"campaigns">; layout: CombatMapLayout }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <BrandButton type="button" variant="neutral" size="sm" onClick={() => setOpen(true)} data-testid="combat-resize-open">
        ⤢ Resize map
      </BrandButton>
      <Modal open={open} onClose={() => setOpen(false)} title="Resize map">
        {/* Mounted only while open, so it starts from the map's size each time. */}
        {open ? <ResizeForm campaignId={campaignId} layout={layout} onDone={() => setOpen(false)} /> : null}
      </Modal>
    </>
  );
}

const clampInt = (n: number, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : lo);

/** Up to this many names per kind in the crop list; the rest are counted. */
const LIST_NAMES = 6;

function listed(names: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  const parts = [...counts].map(([name, n]) => (n > 1 ? `${name} × ${n}` : name));
  return parts.length > LIST_NAMES ? `${parts.slice(0, LIST_NAMES).join(", ")} and ${parts.length - LIST_NAMES} more` : parts.join(", ");
}

/** Two radios for where a centred odd change's extra column or row goes (E5). */
function OddPicker<T extends string>({
  legend,
  testId,
  options,
  value,
  onPick,
}: {
  legend: string;
  testId: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onPick: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="cm-ed-row" data-testid={testId} style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className="cm-lbl">{legend}</legend>
      {options.map(([key, label]) => (
        <label key={key} className="cm-lbl" style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 44 }}>
          <input type="radio" name={name} value={key} checked={value === key} onChange={() => onPick(key)} />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

function ResizeForm({ campaignId, layout, onDone }: { campaignId: Id<"campaigns">; layout: CombatMapLayout; onDone: () => void }) {
  const edits = useAreaEdits(campaignId, layout._id);
  const [w, setW] = useState(layout.w);
  const [h, setH] = useState(layout.h);
  const [anchor, setAnchor] = useState<Anchor>({ col: 1, row: 1 });
  const [odd, setOdd] = useState<OddSide>(DEFAULT_ODD_SIDE);
  const wId = useId();
  const hId = useId();
  const anchorId = useId();

  const newW = clampInt(w, MAP_BOUNDS.minW, MAP_BOUNDS.maxW);
  const newH = clampInt(h, MAP_BOUNDS.minH, MAP_BOUNDS.maxH);
  // E5: a centred odd change asks where the extra square goes (the pick stays while the size changes; it only counts
  // while that axis is odd).
  const uneven = oddAxes(layout.w, layout.h, newW, newH, anchor);
  const sides = sidesFor(layout.w, layout.h, newW, newH, anchor, odd);
  const walls = edits.walls ?? [];
  const plan = planResize(layout.w, layout.h, sides, { objects: layout.objects, walls, areas: layout.areas });
  const paint = croppedPaint([...layout.cells.filter((t) => t.layer !== "fog"), ...(layout.textureCells ?? [])], layout.w, layout.h, sides);
  const removed = [
    plan.objects.removed.length > 0
      ? `${plan.objects.removed.length === 1 ? "1 object" : `${plan.objects.removed.length} objects`}: ${listed(plan.objects.removed.map((o) => objectLabel(o.kind)))}`
      : null,
    plan.walls.removed.length > 0 ? (plan.walls.removed.length === 1 ? "1 wall" : `${plan.walls.removed.length} walls`) : null,
    plan.areas.removed.length > 0
      ? `${plan.areas.removed.length === 1 ? "1 terrain area" : `${plan.areas.removed.length} terrain areas`}: ${listed(plan.areas.removed.map(({ area }) => `${AREA_SHAPE_LABEL[area.shape].toLowerCase()} of ${area.terrain}`))}`
      : null,
    paint > 0 ? (paint === 1 ? "1 painted square" : `${paint} painted squares`) : null,
  ].filter((line): line is string => line !== null);
  const unchanged = isNoResize(sides);
  const loading = edits.walls === undefined;

  function submit() {
    if (unchanged || loading) return;
    void edits.perform(removed.length > 0 ? "Crop map" : "Resize map", [{ fn: "resize", sides }]);
    onDone();
  }

  return (
    <form
      className="cm-ed-sub"
      data-testid="combat-resize-dialog"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="cm-muted cm-m0">
        Now {layout.w} × {layout.h} squares. A map is {MAP_BOUNDS.minW} to {MAP_BOUNDS.maxW} squares wide and {MAP_BOUNDS.minH} to {MAP_BOUNDS.maxH} tall.
      </p>
      <div className="cm-ed-row">
        <label className="cm-lbl" htmlFor={wId}>
          Width
        </label>
        <input id={wId} className="cm-in" type="number" inputMode="numeric" min={MAP_BOUNDS.minW} max={MAP_BOUNDS.maxW} step={1} value={w} onChange={(e) => setW(e.target.valueAsNumber)} />
        <label className="cm-lbl" htmlFor={hId}>
          Height
        </label>
        <input id={hId} className="cm-in" type="number" inputMode="numeric" min={MAP_BOUNDS.minH} max={MAP_BOUNDS.maxH} step={1} value={h} onChange={(e) => setH(e.target.valueAsNumber)} />
      </div>
      <div role="radiogroup" aria-labelledby={anchorId} className="cm-ed-anchor" style={{ display: "grid", gridTemplateColumns: "repeat(3, 44px)", gap: 4 }}>
        <span id={anchorId} className="cm-lbl" style={{ gridColumn: "1 / -1" }}>
          Keep the map at
        </span>
        {ANCHORS.map((a) => {
          const on = a.col === anchor.col && a.row === anchor.row;
          return (
            <BrandButton
              key={`${a.col}-${a.row}`}
              type="button"
              variant="tool"
              size="sm"
              role="radio"
              aria-checked={on}
              aria-label={anchorName(a)}
              title={anchorName(a)}
              style={{ minWidth: 44, minHeight: 44 }}
              onClick={() => setAnchor(a)}
            >
              <span aria-hidden="true">{on ? "●" : "·"}</span>
            </BrandButton>
          );
        })}
      </div>
      {uneven.x ? (
        <OddPicker
          legend={`The extra column is ${newW > layout.w ? "added" : "removed"} on the`}
          testId="combat-resize-odd-x"
          options={[
            ["left", "Left"],
            ["right", "Right"],
          ]}
          value={odd.x}
          onPick={(x) => setOdd((o) => ({ ...o, x }))}
        />
      ) : null}
      {uneven.y ? (
        <OddPicker
          legend={`The extra row is ${newH > layout.h ? "added" : "removed"}`}
          testId="combat-resize-odd-y"
          options={[
            ["above", "Above"],
            ["below", "Below"],
          ]}
          value={odd.y}
          onPick={(y) => setOdd((o) => ({ ...o, y }))}
        />
      ) : null}
      <p className="cm-muted cm-m0" aria-live="polite">
        {unchanged
          ? "Pick a new size."
          : `${newW} × ${newH} squares: ${[
              sides.left !== 0 ? `${sides.left > 0 ? "+" : "−"}${Math.abs(sides.left)} left` : null,
              sides.right !== 0 ? `${sides.right > 0 ? "+" : "−"}${Math.abs(sides.right)} right` : null,
              sides.top !== 0 ? `${sides.top > 0 ? "+" : "−"}${Math.abs(sides.top)} top` : null,
              sides.bottom !== 0 ? `${sides.bottom > 0 ? "+" : "−"}${Math.abs(sides.bottom)} bottom` : null,
            ]
              .filter(Boolean)
              .join(", ")}.`}
      </p>
      {removed.length > 0 ? (
        <div role="alert" className="cm-alert" data-testid="combat-resize-removed">
          <strong>The crop removes:</strong>
          <ul className="cm-m0">
            {removed.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <span className="cm-muted">Undo puts it back.</span>
        </div>
      ) : null}
      <p className="cm-muted cm-m0">Tokens stay where they stand until you publish; Publish moves any outside the new edge onto it.</p>
      <div className="cm-ed-row">
        <BrandButton type="button" variant="cancel" size="sm" onClick={onDone}>
          Cancel
        </BrandButton>
        <BrandButton type="submit" variant={removed.length > 0 ? "danger" : "confirm"} size="sm" disabled={unchanged || loading}>
          {removed.length > 0 ? "Crop and resize" : "Resize"}
        </BrandButton>
      </div>
    </form>
  );
}
