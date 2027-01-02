"use client";

import "../config.css";

import { BookOpen, Check, Clock, Feather, FlaskConical, Library, type LucideIcon, ScrollText, Sparkles, Table2, Users, X } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Suspense, useEffect, useId, useRef, useState, type ComponentType } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { SlotBoundary } from "@/components/party/session/boundary";
import { useFeature } from "@/lib/use-feature";

import type { CampaignSummary } from "../../../../convex/campaigns";
import { SETTINGS_FOOTER, sectionsFor, SETTINGS_SECTIONS, SETTINGS_TITLE, type SettingsSection, type SettingsSectionProps } from "../slots";
import { closeSettings, openSettings, useSettingsSection } from "./url";

/** The board's section icons (table, book, people, Lorekeeper book, clock). */
const SECTION_ICON: Record<SettingsSection, LucideIcon> = {
  table: Table2,
  rules: ScrollText,
  expansions: Library,
  players: Users,
  ai: Sparkles,
  lorekeeper: BookOpen,
  weaver: Feather,
  sessions: Clock,
};

function SectionLoading() {
  return (
    <p role="status" className="cfg-muted">
      Loading…
    </p>
  );
}

type SectionSlot = ComponentType<SettingsSectionProps>;

/**
 * Each section's slot (../slots.ts): the tracer that owns the file fills it. Each loads with `next/dynamic` when the GM
 * opens it (dcm-xgbe): the shell mounts this panel on every campaign route, closed. React keeps a rejected import for
 * good, so these are functions: "Try again" makes a new `dynamic`, whose `import()` asks for the chunk again (SW8).
 */
const LAZY_SECTION: Record<SettingsSection, () => SectionSlot> = {
  table: () => dynamic(() => import("../sections/table").then((m) => m.TableSection), { loading: SectionLoading }),
  rules: () => dynamic(() => import("../sections/rules").then((m) => m.HouseRulesSection), { loading: SectionLoading }),
  expansions: () => dynamic(() => import("../sections/expansions").then((m) => m.ExpansionsSection), { loading: SectionLoading }),
  players: () => dynamic(() => import("../sections/players").then((m) => m.PlayersSection), { loading: SectionLoading }),
  ai: () => dynamic(() => import("../sections/ai").then((m) => m.AiSection), { loading: SectionLoading }),
  lorekeeper: () => dynamic(() => import("../sections/lorekeeper").then((m) => m.LorekeeperSection), { loading: SectionLoading }),
  weaver: () => dynamic(() => import("../sections/weaver").then((m) => m.WeaverSection), { loading: SectionLoading }),
  sessions: () => dynamic(() => import("../sections/sessions").then((m) => m.SessionsSection), { loading: SectionLoading }),
};

const SECTION_SLOT: Record<SettingsSection, SectionSlot> = {
  table: LAZY_SECTION.table(),
  rules: LAZY_SECTION.rules(),
  expansions: LAZY_SECTION.expansions(),
  players: LAZY_SECTION.players(),
  ai: LAZY_SECTION.ai(),
  lorekeeper: LAZY_SECTION.lorekeeper(),
  weaver: LAZY_SECTION.weaver(),
  sessions: LAZY_SECTION.sessions(),
};

/**
 * Campaign settings (design `.setp`): the GM's slide-over on the right, open while the URL has `?settings=`. A native
 * modal `<dialog>`: the browser traps focus, Escape closes it (its `close` event removes the param), the backdrop click
 * closes it, and focus goes back to the button that opened it. It stays in the shell's DOM, so it inherits
 * `data-viewer` and its glass buttons take the GM's colours. Mount it once, for the GM only.
 */
export function CampaignSettingsPanel({ campaign }: { campaign: CampaignSummary }) {
  return (
    <Suspense fallback={null}>
      <Panel campaign={campaign} />
    </Suspense>
  );
}

/** The current section's nav item: focus starts there, and returns there when "Try again" goes away. */
function focusCurrentSection(dialog: HTMLDialogElement | null) {
  dialog?.querySelector<HTMLElement>('[data-settings-nav] [aria-current="true"]')?.focus();
}

function Panel({ campaign }: { campaign: CampaignSummary }) {
  const wanted = useSettingsSection();
  const sections = sectionsFor(campaign.settings, { weaver: useFeature("backstory") });
  // A link to a section that AI off hides opens the AI section, which says why.
  const section = wanted === null || sections.some((s) => s.id === wanted) ? wanted : "ai";
  const open = section !== null;
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Held here, not in the section, so a section loaded by "Try again" stays loaded while the GM moves around.
  const [slots, setSlots] = useState(SECTION_SLOT);
  const [attempt, setAttempt] = useState(0);

  function retry(failed: SettingsSection) {
    focusCurrentSection(ref.current);
    const slot = LAZY_SECTION[failed]();
    setSlots((current) => ({ ...current, [failed]: slot }));
    setAttempt((n) => n + 1);
  }

  // Keeps the native dialog in step with the URL (a DOM sync, as brand/modal.tsx does; no state is copied).
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Start on the current section's nav item, not the ✕.
      focusCurrentSection(dialog);
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="cfg-setp"
      data-testid="campaign-settings"
      onClose={closeSettings}
      onClick={(event) => {
        if (event.target === ref.current) closeSettings();
      }}
    >
      {section ? (
        <>
          <div className="cfg-setp-h">
            <div>
              <div className="cfg-kick">{campaign.name} · GM only</div>
              <h2 id={titleId} className="cfg-setp-title">
                {SETTINGS_TITLE}
              </h2>
            </div>
            <BrandButton variant="cancel" icon round aria-label="Close campaign settings" onClick={closeSettings} className="flex-none">
              <X aria-hidden="true" />
            </BrandButton>
          </div>
          <div className="cfg-setp-b">
            <nav className="cfg-snav" aria-label="Settings sections" data-settings-nav="">
              {sections.map(({ id, label }) => {
                const Icon = SECTION_ICON[id];
                return (
                  <button
                    key={id}
                    type="button"
                    className="cfg-sn"
                    aria-current={id === section ? "true" : undefined}
                    onClick={() => openSettings(id)}
                  >
                    <Icon size={16} strokeWidth={2} aria-hidden="true" />
                    {label}
                  </button>
                );
              })}
              {/* Plan homebrew HB6 (Q2 a): Homebrew is its own GM page, opened from here. */}
              <Link href={`/campaigns/${campaign._id}/homebrew`} className="cfg-sn no-underline">
                <FlaskConical size={16} strokeWidth={2} aria-hidden="true" />
                Homebrew
              </Link>
            </nav>
            <SectionView
              key={`${section}:${attempt}`}
              section={section}
              Slot={slots[section]}
              campaign={campaign}
              onRetry={() => retry(section)}
            />
          </div>
          <div className="cfg-setp-f">
            <Check size={16} strokeWidth={2} aria-hidden="true" />
            {SETTINGS_FOOTER}
          </div>
        </>
      ) : null}
    </dialog>
  );
}

type SectionViewProps = { section: SettingsSection; Slot: SectionSlot; campaign: CampaignSummary; onRetry: () => void };

/** Keyed by the section and the attempt (not live content), so a failed section's boundary resets on both. */
function SectionView({ section, Slot, campaign, onRetry }: SectionViewProps) {
  const headingId = useId();
  const { title } = SETTINGS_SECTIONS.find((s) => s.id === section)!;
  return (
    <section className="cfg-secs" aria-labelledby={headingId} data-section={section}>
      <h3 id={headingId} className="cfg-sec-title">
        {title}
      </h3>
      {/* One boundary per section (CL1). */}
      <SlotBoundary
        fallback={
          <div role="alert" className="cfg-muted">
            <p className="m-0">This section could not load.</p>
            <BrandButton variant="neutral" size="sm" className="mt-2" onClick={onRetry}>
              Try again
            </BrandButton>
          </div>
        }
      >
        <Slot campaign={campaign} />
      </SlotBoundary>
    </section>
  );
}
