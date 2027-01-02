"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { memo, useEffect, useState } from "react";

import { SlotBoundary } from "@/components/party/session/boundary";
import { CAMPAIGN_SECTIONS, visibleToPlayers, type CampaignSection } from "@/lib/campaign-sections";
import { useAiOn, useWeaverOn } from "@/lib/campaign-ai";
import { useFeature } from "@/lib/use-feature";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

/** The section the app bar draws as its gold pill on the right instead of a nav item (user answer Q1, 2026-11-04). */
export const LOREKEEPER_SLUG = "lorekeeper";
const COMBAT_MAP_SLUG = "combat-map";
const BACKSTORY_SLUG = "backstory";
/** `backstoryFlags.count` stops counting here. */
const FLAGS_MAX = 100;

/** False until the browser first goes idle after mount (at most about 2 s), so background work waits for the page. */
function useAfterIdle(): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(() => setIdle(true), { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(() => setIdle(true), 1000);
    return () => window.clearTimeout(id);
  }, []);
  return idle;
}

/** The campaign's sections a viewer sees in the nav, in the user's order (`CAMPAIGN_SECTIONS`, never a copy). */
export function navSections(isGm: boolean, { withLorekeeper, withBackstory }: { withLorekeeper: boolean; withBackstory: boolean }): CampaignSection[] {
  return CAMPAIGN_SECTIONS.filter(
    (section) =>
      (isGm || visibleToPlayers(section)) &&
      (withLorekeeper || section.slug !== LOREKEEPER_SLUG) &&
      (withBackstory || section.slug !== BACKSTORY_SLUG),
  );
}

/** GM: how many clashes wait on the Backstory page (plan backstory-assistant BS3); nothing for none. */
function FlagCount({ campaignId }: { campaignId: Id<"campaigns"> }) {
  const count = useQuery(api.backstoryFlags.count, { campaignId });
  if (!count) return null;
  return (
    <>
      <span className="ab-count" aria-hidden="true">
        {count >= FLAGS_MAX ? `${FLAGS_MAX}+` : count}
      </span>
      <span className="sr-only"> ({count >= FLAGS_MAX ? `${FLAGS_MAX} or more` : count} to look at)</span>
    </>
  );
}

type NavProps = {
  campaignId: Id<"campaigns">;
  isGm: boolean;
  /**
   * "header": the tall art header's nav (every campaign page; the Combat Map on a phone). "bar": the Combat Map app
   * bar's 36 px items (board Main `.ab-nav`), without the Lorekeeper, which the bar draws as its pill.
   */
  variant: "header" | "bar";
  /** The Combat Map item carries the live dot (a map is live). */
  liveMap?: boolean;
};

/**
 * The campaign navigation ('Campaign sections'). Full prefetch of every tab (PF1, user answer Q3) starts once the page
 * is idle, so the tabs' payloads and code do not compete with the open page's own; until then the default prefetch
 * fetches the shell down to the loading boundary. Backstory follows its feature switch; the nav never fails with it. While
 * the campaign keeps AI off, the Lorekeeper and Backstory are left out; Backstory also while the GM keeps The Weaver off.
 */
export const CampaignNav = memo(function CampaignNav(props: NavProps) {
  return (
    <SlotBoundary fallback={<NavLinks {...props} withBackstory />}>
      <FeatureNav {...props} />
    </SlotBoundary>
  );
});

function FeatureNav(props: NavProps) {
  return <NavLinks {...props} withBackstory={useFeature("backstory")} />;
}

function NavLinks({ campaignId, isGm, variant, liveMap = false, withBackstory }: NavProps & { withBackstory: boolean }) {
  const pathname = usePathname();
  const fullPrefetch = useAfterIdle();
  const aiOn = useAiOn();
  const weaverOn = useWeaverOn();
  const base = `/campaigns/${campaignId}`;
  const bar = variant === "bar";
  return (
    <nav aria-label="Campaign sections" className={bar ? "ab-nav" : "flex flex-wrap gap-1 rounded-xl bg-black/35 p-1"}>
      {navSections(isGm, { withLorekeeper: !bar && aiOn, withBackstory: withBackstory && weaverOn }).map((section) => {
        const href = section.slug ? `${base}/${section.slug}` : base;
        const current = pathname === href;
        const live = bar && liveMap && section.slug === COMBAT_MAP_SLUG;
        return (
          <Link
            key={section.label}
            href={href}
            // Fully prefetched, a first click renders at once (the tab's RSC payload and code are here) and the router
            // cache serves revisits.
            prefetch={fullPrefetch ? true : null}
            aria-current={current ? "page" : undefined}
            className={
              bar
                ? "ab-nv"
                : cn(
                    "inline-flex min-h-11 items-center rounded-lg px-3.5 text-[14px]",
                    current ? "bg-brand text-brand-ink" : "text-[#e6ecea] hover:bg-white/10",
                  )
            }
          >
            {section.label}
            {live ? (
              <>
                <span className="ab-live" aria-hidden="true" data-testid="app-bar-live" />
                <span className="sr-only"> (live)</span>
              </>
            ) : null}
            {isGm && section.slug === BACKSTORY_SLUG ? (
              <SlotBoundary>
                <FlagCount campaignId={campaignId} />
              </SlotBoundary>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
