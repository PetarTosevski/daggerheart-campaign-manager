"use client";

import "./catalogue.css";

import { ChevronDown } from "lucide-react";
import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import {
  NO_FILTERS,
  PAGE_FIRST,
  PAGE_MORE,
  countLine,
  filterAdversaries,
  groupByTier,
  moreLabel,
  normalizeSearch,
  openCount,
  sortAdversaries,
  toggleChip,
  typeLabel,
  type CatalogueBook,
  type CatalogueFilters,
  type CatalogueSort,
  type CatalogueTier,
} from "@/lib/adversaries/catalogue";
import { BrandButton } from "@/components/brand/buttons";
import { useUiState } from "@/lib/use-ui-state";
import { adversariesFor } from "@/lib/domain/adversaries";
import { adversaryArt } from "@/lib/srd/adversary-art";
import { ADVERSARY_INDEX, type AdversaryIndexEntry } from "@/lib/srd/adversary-index";
import { ADVERSARY_TYPES, type AdversaryDef, type AdversaryType } from "@/lib/srd/types";
import { prefersReducedMotion } from "@/lib/use-reduced-motion";
import { screenQuery } from "@/lib/zoom-media.mjs";

import { NO_VERSIONS } from "../../homebrew/adversaries/use-campaign-adversaries";
import type { CatalogueProps } from "../slots";
import { campaignVersion } from "./campaign";
import { HomebrewPill, HopeFearPill, StatBlock } from "./stat-block";

const TIERS: readonly CatalogueTier[] = [1, 2, 3, 4];

/**
 * The full stat blocks (src/lib/srd/adversaries.ts, about 320 KB) in their own chunk (RD4b): the list and its count
 * read the light index, and the table loads as the catalogue mounts, for the opened stat block and the text search
 * (descriptions and features). A failed load shows in the stat block's place with a retry.
 */
type TableState = { list: readonly AdversaryDef[] | null; failed: boolean };
const NO_TABLE: TableState = { list: null, failed: false };
let table: TableState = NO_TABLE;
let loading: Promise<void> | null = null;
const tableListeners = new Set<() => void>();

function setTable(next: TableState) {
  table = next;
  for (const listener of tableListeners) listener();
}

function loadTable() {
  loading ??= import("@/lib/srd/adversaries").then(
    (m) => setTable({ list: m.ADVERSARIES, failed: false }),
    () => {
      loading = null;
      setTable({ list: null, failed: true });
    },
  );
}

function subscribeTable(onChange: () => void) {
  tableListeners.add(onChange);
  loadTable();
  return () => {
    tableListeners.delete(onChange);
  };
}

function retryTable() {
  setTable(NO_TABLE);
  loadTable();
}
const BOOKS: readonly { id: CatalogueBook; label: string }[] = [
  { id: "core", label: "Core Rulebook" },
  { id: "hope-and-fear", label: "Hope & Fear" },
];

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <BrandButton variant="neutral" size="sm" className="min-w-11" aria-pressed={on} onClick={onClick}>
      {children}
    </BrandButton>
  );
}

/** Round thumbnail of the rulebook art (AA1); an empty circle where the rulebook has none. Decorative: the name follows. */
function Thumb({ id }: { id: string }) {
  const art = adversaryArt(id);
  // An empty circle where there is no art, so every name in the list starts at the same place (user 2026-10-19).
  if (!art) return <span className="adc-thumb-none" aria-hidden="true" />;
  // eslint-disable-next-line @next/next/no-img-element -- static pre-optimised WebP from public/
  return <img className="adc-thumb" src={art.src} width={32} height={32} alt="" loading="lazy" decoding="async" />;
}

function ChipRow<T extends string | number>({
  label,
  values,
  current,
  name,
  onPick,
}: {
  label: string;
  values: readonly T[];
  current: T | null;
  name: (value: T) => string;
  onPick: (value: T | null) => void;
}) {
  return (
    <div className="adc-chips" role="group" aria-label={label}>
      <span className="adc-flab">{label}</span>
      <Chip on={current === null} onClick={() => onPick(null)}>
        All
      </Chip>
      {values.map((value) => (
        <Chip key={value} on={current === value} onClick={() => onPick(toggleChip(current, value))}>
          {name(value)}
        </Chip>
      ))}
    </div>
  );
}

/** Catalogue tab (D8 A2): search, Tier / Type / Book chips, tier-grouped list with paging, and the selected stat block. */
/** "An adversary's type represents the role they play in a conflict." The types as the Core Rulebook lists them (p.194). */
const TYPE_MEANING: Record<AdversaryType, string> = {
  Bruiser: "Tough and deliver powerful attacks.",
  Horde: "Groups of identical creatures acting together as a single unit.",
  Leader: "Command and summon other adversaries.",
  Minion: "Easily dispatched but dangerous in numbers.",
  Ranged: "Fragile in close encounters but can attack from a distance for high damage.",
  Skulk: "Maneuver and exploit opportunities to ambush opponents.",
  Social: "Present unique challenges to overcome through conversation rather than combat.",
  Solo: "Present a formidable challenge to a whole party, with or without support.",
  Standard: "Rank-and-file adversaries representative of their fictional group.",
  Support: "Enhance their allies and disrupt their opponents.",
};

export function Catalogue({ hopeAndFear, frameId, renderActions, versions = NO_VERSIONS }: CatalogueProps) {
  const full = useSyncExternalStore(subscribeTable, () => table, () => NO_TABLE);
  // Plan homebrew HB16: a replaced entry is listed once, as the campaign's version (name, tier, type and texts included).
  const visible = useMemo(
    () =>
      adversariesFor(ADVERSARY_INDEX, { hopeAndFear, frameId }).map((def) => {
        const row = versions.get(def.id);
        return row ? campaignVersion(def, row) : def;
      }),
    [hopeAndFear, frameId, versions],
  );
  const visibleFull = useMemo(
    () =>
      full.list
        ? adversariesFor(full.list, { hopeAndFear, frameId }).map((def) => {
            const row = versions.get(def.id);
            return row ? campaignVersion(def, row) : def;
          })
        : null,
    [full.list, hopeAndFear, frameId, versions],
  );
  const [filters, setFilters] = useState<CatalogueFilters>(NO_FILTERS);
  const [limit, setLimit] = useState(PAGE_FIRST);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The replaced entry whose book version is open ("Read the original"); picking another entry closes it.
  const [originalId, setOriginalId] = useState<string | null>(null);
  // Tier groups the GM folded away (click a tier's heading).
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(() => new Set());
  // A–Z or book order, stored on the account (plan config U6e, Q15 b), so it follows the GM to every device.
  const [sort, setSort] = useUiState("adversarySort");
  function chooseSort(next: CatalogueSort) {
    setLimit(PAGE_FIRST);
    setSort(next);
  }
  const detailRef = useRef<HTMLElement>(null);

  // The Book row exists only with Hope & Fear on; a Book filter left over from before the switch went off is ignored.
  const book = hopeAndFear ? filters.book : null;
  const { query, tier, type } = filters;
  const fullMatches = useMemo(
    () => (visibleFull ? sortAdversaries(filterAdversaries(visibleFull, { query, tier, type, book }), sort) : null),
    [visibleFull, query, tier, type, book, sort],
  );
  // Until the table loads, the chips filter the index; a text query waits for the texts it searches.
  const searching = fullMatches === null && normalizeSearch(query) !== "";
  const indexMatches = useMemo(
    () =>
      fullMatches !== null || searching
        ? []
        : sortAdversaries(
            visible.filter((def) => (tier === null || def.tier === tier) && (type === null || def.type === type) && (book === null || def.source === book)),
            sort,
          ),
    [fullMatches, searching, visible, tier, type, book, sort],
  );
  const matches: readonly AdversaryIndexEntry[] = fullMatches ?? indexMatches;
  const groups = groupByTier(matches, limit, collapsed);
  const more = moreLabel(openCount(matches, collapsed), limit);
  const current = matches.find((def) => def.id === selectedId) ?? matches[0] ?? null;
  const selected = (current && fullMatches?.find((def) => def.id === current.id)) ?? null;
  const replaced = selected !== null && versions.has(selected.id);
  const original = replaced && originalId === selected.id ? (full.list?.find((def) => def.id === selected.id) ?? null) : null;

  function update(patch: Partial<CatalogueFilters>) {
    setFilters((current) => ({ ...current, ...patch }));
    setLimit(PAGE_FIRST);
  }

  function pick(id: string) {
    setSelectedId(id);
    setOriginalId(null);
    // One column (under 980 px; screenQuery scales it like the stylesheets, dcm-jkxa): the stat block sits below the list, so bring it into view.
    if (window.matchMedia(screenQuery("(max-width: 980px)")).matches) {
      const smooth = !prefersReducedMotion();
      detailRef.current?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
    }
  }

  return (
    <>
      {/* The count sits above the grid so the stat block lines up with the search bar and the list's bottom. */}
      <p className="adc-count" aria-live="polite" data-testid="catalogue-count">
        {countLine(visible, matches.length)}
      </p>
      <div className="adc-grid">
      <section className="adc-browse" aria-label="Adversary list">
        <div className="adc-filters">
          <input
            className="adc-search"
            type="search"
            placeholder="Search by name, type, motive or feature"
            aria-label="Search adversaries"
            value={filters.query}
            onChange={(event) => update({ query: event.target.value })}
          />
          <div className="adc-chips" role="group" aria-label="Order">
            <span className="adc-flab">Order</span>
            <Chip on={sort === "name"} onClick={() => chooseSort("name")}>
              A–Z
            </Chip>
            <Chip on={sort === "book"} onClick={() => chooseSort("book")}>
              Book order
            </Chip>
          </div>
          <ChipRow label="Tier" values={TIERS} current={tier} name={String} onPick={(tier) => update({ tier })} />
          <ChipRow<AdversaryType> label="Type" values={ADVERSARY_TYPES} current={type} name={String} onPick={(type) => update({ type })} />
          <details className="adc-legend">
            <summary>What do the types mean?</summary>
            <dl>
              {ADVERSARY_TYPES.map((t) => (
                <div key={t} className="contents">
                  <dt>{t}</dt>
                  <dd>{TYPE_MEANING[t]}</dd>
                </div>
              ))}
            </dl>
            <p className="adc-legend-src">Core Rulebook p. 194, “Adversary Types”.</p>
          </details>
          {hopeAndFear ? (
            <ChipRow<CatalogueBook>
              label="Book"
              values={BOOKS.map((b) => b.id)}
              current={book}
              name={(id) => BOOKS.find((b) => b.id === id)!.label}
              onPick={(book) => update({ book })}
            />
          ) : null}
        </div>
        <div className="adc-list">
          {groups.map((group) => (
            <div key={group.tier} role="group" aria-labelledby={`adc-tier-${group.tier}`}>
              <h3 className="adc-tierhead-h" id={`adc-tier-${group.tier}`}>
                <button
                  type="button"
                  className="adc-tierhead"
                  aria-expanded={!collapsed.has(group.tier)}
                  onClick={() => {
                    setCollapsed((c) => {
                      const next = new Set(c);
                      if (next.has(group.tier)) next.delete(group.tier);
                      else next.add(group.tier);
                      return next;
                    });
                    // A fresh page of 60 from the tiers still open (user 2026-10-18).
                    setLimit(PAGE_MORE);
                  }}
                >
                  <span className="adc-tierhead-title">{group.title}</span>
                  <span className="adc-tierhead-sub">{group.sub}</span>
                  <ChevronDown className="adc-tierhead-chev size-4" aria-hidden="true" />
                </button>
              </h3>
              {collapsed.has(group.tier) ? null : group.entries.map((def) => (
                <button
                  key={def.id}
                  type="button"
                  className="adc-item"
                  aria-current={def.id === current?.id ? "true" : undefined}
                  onClick={() => pick(def.id)}
                >
                  <span className="adc-item-main">
                    <span className="adc-nm">
                      <Thumb id={def.id} />
                      {def.name}
                      {def.source === "hope-and-fear" ? <HopeFearPill /> : null}
                      {versions.has(def.id) ? <HomebrewPill /> : null}
                    </span>
                    <span className="adc-sub">{def.motives}</span>
                  </span>
                  <span className="adc-type">{typeLabel(def)}</span>
                  <span className="adc-num" aria-hidden="true">
                    <span>
                      <strong>{def.difficulty}</strong>Diff
                    </span>
                    <span>
                      <strong>{def.hp}</strong>HP
                    </span>
                    <span>
                      <strong>{def.stress ?? "–"}</strong>Stress
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ))}
          {more ? (
            <BrandButton variant="neutral" className="m-2.5 w-[calc(100%-20px)]" onClick={() => setLimit((n) => n + PAGE_MORE)}>
              {more}
            </BrandButton>
          ) : null}
          {searching ? (
            <p role="status" className="adc-empty">
              Loading the search…
            </p>
          ) : matches.length === 0 ? (
            <p className="adc-empty">No adversaries match these filters. Clear the search or pick another tier or type.</p>
          ) : null}
        </div>
      </section>
      <aside ref={detailRef} className="adc-detail" aria-label="Stat block">
        {selected ? (
          <StatBlock
            adversary={original ?? selected}
            actions={
              <>
                {renderActions(original ?? selected, original ? "original" : replaced ? "campaign" : "book")}
                {replaced ? (
                  <BrandButton variant="neutral" ink onClick={() => setOriginalId(original ? null : selected.id)}>
                    {original ? "Back to the campaign’s version" : "Read the original"}
                  </BrandButton>
                ) : null}
                {original ? <p className="adc-orig">The book’s version. This campaign plays its homebrew version instead.</p> : null}
              </>
            }
          />
        ) : full.failed ? (
          <div role="alert" className="adc-empty">
            <p className="m-0">The stat blocks failed to load.</p>
            <BrandButton variant="neutral" size="sm" className="mt-2" onClick={retryTable}>
              Try again
            </BrandButton>
          </div>
        ) : current ? (
          <p role="status" className="adc-empty">
            Loading the stat block…
          </p>
        ) : null}
      </aside>
      </div>
    </>
  );
}
