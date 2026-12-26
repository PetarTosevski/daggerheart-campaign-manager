"use client";

import { useQuery } from "convex/react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { api } from "../../../../convex/_generated/api";

import { lazyChunk, useLazyChunk } from "../lazy-chunk";
import { closeActionRing, useActionRing } from "./action-ring/store";
import { usePanel } from "./panels";
import { hudResults } from "./result/store";
import { useHud, type HudPartProps } from "./state";
import { HudRetry, PART_RETRY_DELAYS_MS } from "./ui";

/**
 * Loads the HUD's rules parts (rules-parts.ts, SW6): the hand, the action ring, the pickers, the result, the prompts
 * (incoming hit, death move, ally picks) and the sheets. The load starts when the shell mounts, right after the page's
 * own code has run and beside the map's queries, so a prompt that comes in later finds its window loaded; it never waits
 * for a click. A failed load is retried quietly like any HUD part (`PART_RETRY_DELAYS_MS`), then `RulesStatus` shows an
 * alert with "Try again".
 */

export type RulesParts = typeof import("./rules-parts");

const rules = lazyChunk<RulesParts>(() => import("./rules-parts"), PART_RETRY_DELAYS_MS);

/**
 * Renders `children` with the loaded parts; until then `loading`. By default that is nothing, and `RulesStatus` speaks
 * for the part. `inline` is for a part a click opens in a place of its own (a tab, a pop-over): that place says
 * "Loading <inline>…" itself, and offers the retry. `children` also gets how long this place waited for the code (0 when
 * it was already there), for a part whose news must not get lost in that time.
 */
export function WithRules({ loading = null, inline, children }: { loading?: ReactNode; inline?: string; children: (parts: RulesParts, waitedMs: number) => ReactNode }): ReactNode {
  const chunk = useLazyChunk(rules);
  const [mountedAt] = useState(() => Date.now());
  if (chunk.status === "ready") return children(chunk.value, Math.max(0, (rules.readyAt() ?? 0) - mountedAt));
  if (inline === undefined) return chunk.status === "loading" ? loading : null;
  if (chunk.status === "loading") {
    return (
      <p role="status" className="hud-muted">
        Loading {inline}…
      </p>
    );
  }
  return (
    <div className="hud-alert">
      <span>This part failed to load.</span>
      <HudRetry chunk={rules} />
    </div>
  );
}

/**
 * What the shell says while the rules parts are not there: what a click asked for ("Loading the sheet…"; its store keeps
 * the request, so the part opens as soon as it has loaded; Escape takes the request back, as does a press on the bare map for the
 * ring), or the failed load.
 */
export function RulesStatus({ state }: HudPartProps): ReactNode {
  const { status } = useLazyChunk(rules);
  return status === "ready" ? null : <Waiting state={state} failed={status === "failed"} />;
}

/** The GM's list of the players' results as the HUD opened: what lands while the panel's code loads still pops up. */
function useResultsBaseline({ campaignId, role }: HudPartProps["state"]): void {
  const rows = useQuery(api.combatHud.playerResults, role === "gm" ? { campaignId } : "skip");
  useEffect(() => {
    if (rows !== undefined) hudResults.baseline(campaignId, rows.map((r) => r.entryId));
  }, [rows, campaignId]);
}

function Waiting({ state, failed }: HudPartProps & { failed: boolean }) {
  useResultsBaseline(state);
  const hud = useHud();
  const ring = useActionRing();
  const panel = usePanel();
  const asked = hud.sheet !== null ? "the sheet" : ring !== null ? "the actions" : panel === "areas" ? "the areas" : null;

  // The loaded ring and sheet do this themselves.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    closeActionRing();
    hud.closeSheet();
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey(e);
    const down = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target && target.closest(".hud-map") !== null && target.closest("[data-token]") === null) closeActionRing();
    };
    window.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down, true);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", down, true);
    };
  }, []);

  if (failed) {
    return (
      <div role="alert" className="hud-alert hud-rules-note" data-testid="hud-rules-failed">
        <span>The hand, the actions and the sheets failed to load. Until they do, hits and death moves can’t be answered here either.</span>
        <HudRetry chunk={rules} />
      </div>
    );
  }
  if (asked === null) return null;
  return (
    <p role="status" className="hud-rules-note" data-testid="hud-rules-loading">
      Loading {asked}…
    </p>
  );
}
