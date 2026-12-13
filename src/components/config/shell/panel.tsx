"use client";

import "../config.css";

import { BookOpen, Check, Clock, FlaskConical, Library, ScrollText, Table2, Users, X, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Suspense, useEffect, useId, useRef, type ComponentType } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { SlotBoundary } from "@/components/party/session/boundary";

import type { CampaignSummary } from "../../../../convex/campaigns";
import { SETTINGS_FOOTER, SETTINGS_SECTIONS, SETTINGS_TITLE, type SettingsSection, type SettingsSectionProps } from "../slots";
import { closeSettings, openSettings, useSettingsSection } from "./url";

/** The board's section icons (table, book, people, Lorekeeper book, clock). */
const SECTION_ICON: Record<SettingsSection, LucideIcon> = {
  table: Table2,
  rules: ScrollText,
  expansions: Library,
  players: Users,
  lorekeeper: BookOpen,
  sessions: Clock,
};

function SectionLoading() {
  return (
    <p role="status" className="cfg-muted">
      Loading…
    </p>
  );
}

/**
 * Each section's slot (../slots.ts): the tracer that owns the file fills it. Each loads with `next/dynamic` when the GM
 * opens it (dcm-xgbe): the shell mounts this panel on every campaign route, closed.
 */
const SECTION_SLOT: Record<SettingsSection, ComponentType<SettingsSectionProps>> = {
  table: dynamic(() => import("../sections/table").then((m) => m.TableSection), { loading: SectionLoading }),
  rules: dynamic(() => import("../sections/rules").then((m) => m.HouseRulesSection), { loading: SectionLoading }),
  expansions: dynamic(() => import("../sections/expansions").then((m) => m.ExpansionsSection), { loading: SectionLoading }),
  players: dynamic(() => import("../sections/players").then((m) => m.PlayersSection), { loading: SectionLoading }),
  lorekeeper: dynamic(() => import("../sections/lorekeeper").then((m) => m.LorekeeperSection), { loading: SectionLoading }),
  sessions: dynamic(() => import("../sections/sessions").then((m) => m.SessionsSection), { loading: SectionLoading }),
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

function Panel({ campaign }: { campaign: CampaignSummary }) {
  const section = useSettingsSection();
  const open = section !== null;
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // Keeps the native dialog in step with the URL (a DOM sync, as brand/modal.tsx does; no state is copied).
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Start on the current section's nav item, not the ✕.
      dialog.querySelector<HTMLElement>('[data-settings-nav] [aria-current="true"]')?.focus();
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
              {SETTINGS_SECTIONS.map(({ id, label }) => {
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
            <SectionView section={section} campaign={campaign} />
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

function SectionView({ section, campaign }: { section: SettingsSection; campaign: CampaignSummary }) {
  const headingId = useId();
  const { title } = SETTINGS_SECTIONS.find((s) => s.id === section)!;
  const Slot = SECTION_SLOT[section];
  return (
    <section className="cfg-secs" aria-labelledby={headingId} data-section={section}>
      <h3 id={headingId} className="cfg-sec-title">
        {title}
      </h3>
      {/* One boundary per section (CL1); keyed by the section id (not live content) so a failed one resets on switch. */}
      <SlotBoundary
        key={section}
        fallback={
          <p role="alert" className="cfg-muted">
            This section could not load. Close the settings and open them again.
          </p>
        }
      >
        <Slot campaign={campaign} />
      </SlotBoundary>
    </section>
  );
}
