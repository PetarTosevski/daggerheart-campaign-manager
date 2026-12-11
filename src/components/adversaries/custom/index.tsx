"use client";

import "../catalogue/catalogue.css";
import "./custom.css";

import { useMutation, useQuery } from "convex/react";
import dynamic from "next/dynamic";
import { useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import type { CustomAdversaryInput, CustomTier } from "@/lib/adversaries/custom";
import { typeLabel } from "@/lib/adversaries/catalogue";
import { errorMessage } from "@/lib/convex-errors";
import { ADVERSARY_INDEX } from "@/lib/srd/adversary-index";
import { prefersReducedMotion } from "@/lib/use-reduced-motion";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { StatBlock, type StatBlockAdversary } from "../catalogue/stat-block";
import type { CatalogueEntryRef, CustomProps } from "../slots";
import { AddCustomToEncounter } from "./add-to-encounter";
import type { EditorTarget } from "./editor";

// RD4c: src/lib/adversaries/custom.ts (blank, fromSrd, validateCustom) reads the full SRD table
// (src/lib/srd/adversaries.ts, about 320 KB), and so does the editor through it. Both load on the first click that
// opens the editor, so the Adversaries route's initial JS does not carry the table.
const CustomEditor = dynamic(() => import("./editor").then((m) => m.CustomEditor));
const loadCustom = () => import("@/lib/adversaries/custom");

export { AddCustomToEncounter } from "./add-to-encounter";

/** The id of the custom section, so "Duplicate & edit" can bring the saved block into view. */
export const CUSTOM_SECTION_ID = "adv-custom";

/** The "Custom" book pill (the board's Hope & Fear pill shape in the accent colour). */
export function CustomPill({ large }: { large?: boolean }) {
  return <span className={large ? "adx-pill adx-pill-lg" : "adx-pill"}>Custom</span>;
}

async function inputOf(row: Doc<"customAdversaries">): Promise<CustomAdversaryInput> {
  const { validateCustom } = await loadCustom();
  return validateCustom({
    name: row.name,
    tier: row.tier,
    type: row.type,
    ...(row.hordePerHp !== undefined ? { hordePerHp: row.hordePerHp } : {}),
    description: row.description,
    motives: row.motives,
    difficulty: row.difficulty,
    thresholds: row.thresholds,
    hp: row.hp,
    stress: row.stress,
    attack: row.attack,
    experiences: row.experiences,
    features: row.features,
  });
}

const statBlockOf = (row: Doc<"customAdversaries">): StatBlockAdversary => ({ ...row, tier: row.tier as CustomTier });

function scrollToCustom() {
  const smooth = !prefersReducedMotion();
  document.getElementById(CUSTOM_SECTION_ID)?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
}

/**
 * "Duplicate & edit" for a catalogue stat block's actions: opens the editor on a copy of the SRD entry; the saved copy
 * is a custom adversary of this campaign (`onSaved` selects it in the custom section).
 */
export function DuplicateAdversary({
  campaignId,
  adversary,
  onSaved,
}: {
  campaignId: Id<"campaigns">;
  adversary: CatalogueEntryRef;
  onSaved?: (customId: Id<"customAdversaries">) => void;
}) {
  const [target, setTarget] = useState<EditorTarget | null>(null);
  if (!ADVERSARY_INDEX.some((a) => a.id === adversary.id)) return null;
  async function open() {
    const [{ ADVERSARIES }, { fromSrd }] = await Promise.all([import("@/lib/srd/adversaries"), loadCustom()]);
    const def = ADVERSARIES.find((a) => a.id === adversary.id);
    if (!def) return;
    const { basedOn, ...initial } = fromSrd(def);
    setTarget({ mode: "new", initial, basedOn });
  }
  return (
    <>
      <BrandButton variant="neutral" ink onClick={() => void open()} aria-label={`Duplicate and edit ${adversary.name}`}>
        Duplicate &amp; edit
      </BrandButton>
      <CustomEditor
        campaignId={campaignId}
        target={target}
        onClose={() => setTarget(null)}
        onSaved={(id) => {
          onSaved?.(id);
          scrollToCustom();
        }}
      />
    </>
  );
}

function DeleteCustom({ campaignId, custom, onDeleted }: { campaignId: Id<"campaigns">; custom: Doc<"customAdversaries">; onDeleted: () => void }) {
  const remove = useMutation(api.customAdversaries.remove);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function click() {
    if (!confirming) return setConfirming(true);
    try {
      await remove({ campaignId, customId: custom._id });
      onDeleted();
    } catch (e) {
      setError(errorMessage(e));
      setConfirming(false);
    }
  }
  return (
    <>
      <BrandButton variant="danger" ink onClick={() => void click()} onBlur={() => setConfirming(false)}>
        {confirming ? "Confirm delete" : "Delete"}
      </BrandButton>
      {error ? (
        <p role="alert" className="adx-error">
          {error}
        </p>
      ) : null}
    </>
  );
}

/**
 * The campaign's custom adversaries (D8 A5), under the catalogue: a list with the "Custom" pill and the selected
 * block on parchment with Edit, Duplicate & edit, Delete and Add to encounter; "New adversary" starts a blank block
 * prefilled with the improvised statistics (CB p.208). `selectedId` / `onSelect` let the page select a block saved
 * from a catalogue duplicate.
 */
export function CustomAdversaries({
  campaignId,
  selectedId,
  onSelect,
}: CustomProps & { selectedId: string | null; onSelect: (customId: string) => void }) {
  const rows = useQuery(api.customAdversaries.list, { campaignId });
  const [target, setTarget] = useState<EditorTarget | null>(null);

  if (rows === undefined) {
    return (
      <p role="status" className="adx-count">
        Loading custom adversaries…
      </p>
    );
  }

  const selected = rows.find((r) => r._id === selectedId) ?? rows[0] ?? null;

  return (
    <section id={CUSTOM_SECTION_ID} className="adx-section" aria-labelledby="adx-title">
      <div className="adx-head">
        <h2 id="adx-title" className="adx-title">
          Custom adversaries
        </h2>
        <CustomPill large />
        <span className="adx-count">
          {rows.length === 0 ? "None yet" : `${rows.length} ${rows.length === 1 ? "adversary" : "adversaries"}`} · only in this campaign
        </span>
        <BrandButton variant="confirm" onClick={() => void loadCustom().then(({ blank }) => setTarget({ mode: "new", initial: blank(1, "Standard"), blank: true }))}>
          New adversary
        </BrandButton>
      </div>
      {rows.length === 0 ? (
        <p className="adx-empty">
          Use “Duplicate &amp; edit” on any stat block above, or start a new adversary from the improvised statistics by tier (Core Rulebook p. 208).
        </p>
      ) : (
        <div className="adc-grid">
          <div className="adc-list" role="list" aria-label="Custom adversary list">
            {rows.map((row) => (
              <div role="listitem" key={row._id}>
                <button
                  type="button"
                  className="adc-item"
                  aria-current={row._id === selected?._id ? "true" : undefined}
                  onClick={() => onSelect(row._id)}
                >
                  <span className="adc-item-main">
                    <span className="adc-nm">
                      {row.name}
                      <CustomPill />
                    </span>
                    <span className="adc-sub">{row.motives || `Tier ${row.tier}`}</span>
                  </span>
                  <span className="adc-type">{typeLabel(row)}</span>
                  <span className="adc-num" aria-hidden="true">
                    <span>
                      <strong>{row.difficulty}</strong>Diff
                    </span>
                    <span>
                      <strong>{row.hp}</strong>HP
                    </span>
                    <span>
                      <strong>{row.stress}</strong>Stress
                    </span>
                  </span>
                </button>
              </div>
            ))}
          </div>
          <div className="adc-detail" aria-label="Custom stat block" role="region">
            {selected ? (
              <StatBlock
                adversary={statBlockOf(selected)}
                actions={
                  <>
                    <CustomPill large />
                    <AddCustomToEncounter campaignId={campaignId} custom={selected} />
                    <BrandButton variant="neutral" ink onClick={() => void inputOf(selected).then((initial) => setTarget({ mode: "edit", customId: selected._id, initial }))}>
                      Edit
                    </BrandButton>
                    <BrandButton
                      variant="neutral"
                      ink
                      onClick={() =>
                        void inputOf(selected).then((initial) => setTarget({ mode: "new", initial, ...(selected.basedOn ? { basedOn: selected.basedOn } : {}) }))
                      }
                    >
                      Duplicate &amp; edit
                    </BrandButton>
                    <DeleteCustom key={selected._id} campaignId={campaignId} custom={selected} onDeleted={() => onSelect("")} />
                  </>
                }
              />
            ) : null}
          </div>
        </div>
      )}
      <CustomEditor campaignId={campaignId} target={target} onClose={() => setTarget(null)} onSaved={(id) => onSelect(id)} />
    </section>
  );
}
