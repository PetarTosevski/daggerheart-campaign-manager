"use client";

import "../catalogue/catalogue.css";
import "./custom.css";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import type { CustomAdversaryInput, CustomTier } from "@/lib/adversaries/custom";
import { typeLabel } from "@/lib/adversaries/catalogue";
import { errorMessage } from "@/lib/convex-errors";
import { ADVERSARY_INDEX } from "@/lib/srd/adversary-index";
import { prefersReducedMotion } from "@/lib/use-reduced-motion";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { HomebrewControls } from "../../homebrew/adversaries/controls";
import { useHomebrewOn } from "../../homebrew/adversaries/use-campaign-adversaries";
import { HomebrewPill, StatBlock, type StatBlockAdversary } from "../catalogue/stat-block";
import type { CatalogueEntryRef, CustomProps } from "../slots";
import { AddCustomToEncounter } from "./add-to-encounter";
import type { EditorTarget } from "./editor";
import { useEditorOpener, type EditorParts } from "./editor-opener";

export { AddCustomToEncounter } from "./add-to-encounter";

/** The id of the custom section, so "Duplicate & edit" can bring the saved block into view. */
export const CUSTOM_SECTION_ID = "adv-custom";

/** The "Custom" book pill (the board's Hope & Fear pill shape in the accent colour). */
export function CustomPill({ large }: { large?: boolean }) {
  return <span className={large ? "adx-pill adx-pill-lg" : "adx-pill"}>Custom</span>;
}

/** The block as the editor opens it; its resistance and effects come along, so a duplicate keeps them (HB16). */
function inputOf(row: Doc<"customAdversaries">, { validateCustom }: EditorParts): CustomAdversaryInput {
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
    ...(row.resistance !== undefined ? { resistance: row.resistance } : {}),
    ...(row.effects !== undefined ? { effects: row.effects } : {}),
  });
}

const editTarget = (row: Doc<"customAdversaries">, parts: EditorParts): EditorTarget => ({
  mode: "edit",
  customId: row._id,
  initial: inputOf(row, parts),
  ...(row.basedOn !== undefined ? { basedOn: row.basedOn } : {}),
  ...(row.mode !== undefined ? { version: row.version ?? 1 } : {}),
});

export const statBlockOf = (row: Doc<"customAdversaries">): StatBlockAdversary => ({ ...row, tier: row.tier as CustomTier, homebrew: row.mode !== undefined });

/** "Edit" for one block outside the custom section: the catalogue's campaign version, and the Homebrew library. */
export function EditAdversary({ row, onSaved }: { row: Doc<"customAdversaries">; onSaved?: (customId: Id<"customAdversaries">) => void }) {
  const { open, notice, editor } = useEditorOpener({ campaignId: row.campaignId, onSaved });
  return (
    <>
      <BrandButton variant="neutral" ink onClick={(event) => open(event, (parts) => editTarget(row, parts))} aria-label={`Edit ${row.name}`}>
        Edit
      </BrandButton>
      {notice}
      {editor}
    </>
  );
}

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
  const { open, notice, editor } = useEditorOpener({
    campaignId,
    onSaved: (id) => {
      onSaved?.(id);
      scrollToCustom();
    },
  });
  if (!ADVERSARY_INDEX.some((a) => a.id === adversary.id)) return null;
  return (
    <>
      <BrandButton
        variant="neutral"
        ink
        onClick={(event) =>
          open(event, ({ ADVERSARIES, fromSrd }) => {
            const def = ADVERSARIES.find((a) => a.id === adversary.id);
            if (!def) return null;
            const { basedOn, ...initial } = fromSrd(def);
            return { mode: "new", initial, basedOn };
          })
        }
        aria-label={`Duplicate and edit ${adversary.name}`}
      >
        Duplicate &amp; edit
      </BrandButton>
      {notice}
      {editor}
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
 * from a catalogue duplicate. Plan homebrew HB16: a homebrew block carries its pill and says whether it replaces its
 * original, with the switch, Archive and Restore; a block made before homebrew can be turned into one.
 */
export function CustomAdversaries({
  campaignId,
  selectedId,
  onSelect,
}: CustomProps & { selectedId: string | null; onSelect: (customId: string) => void }) {
  const rows = useQuery(api.customAdversaries.list, { campaignId });
  const homebrewOn = useHomebrewOn(campaignId);
  const { open, notice, editor } = useEditorOpener({ campaignId, onSaved: onSelect });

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
        <BrandButton variant="confirm" onClick={(event) => open(event, ({ blank }) => ({ mode: "new", initial: blank(1, "Standard"), blank: true }))}>
          New adversary
        </BrandButton>
      </div>
      {/* Not beside Edit: with a short list the stat block column is as short, and would cut the notice off. */}
      {notice}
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
                      {row.mode !== undefined ? <HomebrewPill /> : null}
                      {row.archivedAt !== undefined ? <span className="adc-sub">Archived</span> : null}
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
                    {/* An archived block is out of the pickers (ADVERSARY_UNKNOWN). */}
                    {selected.archivedAt === undefined ? <AddCustomToEncounter campaignId={campaignId} custom={selected} /> : null}
                    <BrandButton variant="neutral" ink onClick={(event) => open(event, (parts) => editTarget(selected, parts))}>
                      Edit
                    </BrandButton>
                    <BrandButton
                      variant="neutral"
                      ink
                      onClick={(event) =>
                        open(event, (parts) => ({
                          mode: "new",
                          initial: inputOf(selected, parts),
                          ...(selected.basedOn ? { basedOn: selected.basedOn } : {}),
                        }))
                      }
                    >
                      Duplicate &amp; edit
                    </BrandButton>
                    <DeleteCustom key={selected._id} campaignId={campaignId} custom={selected} onDeleted={() => onSelect("")} />
                    <HomebrewControls key={`hb-${selected._id}`} row={selected} on={homebrewOn} ink />
                  </>
                }
              />
            ) : null}
          </div>
        </div>
      )}
      {editor}
    </section>
  );
}
