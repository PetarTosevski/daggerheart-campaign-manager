"use client";

import type { ComponentType, ReactNode } from "react";

import { lazyChunk, LazyRetry, useLazyChunk, type LazyChunk } from "../../lazy-chunk";
import { PART_RETRY_DELAYS_MS } from "./boundary";
import { hudButtonClass } from "./popup";

function HudAlertButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={hudButtonClass()} onClick={onClick}>
      {children}
    </button>
  );
}

/** A failed chunk's "Try again" (then "Reload the page" too), with the HUD's buttons. */
export function HudRetry({ chunk }: { chunk: LazyChunk<unknown> }) {
  return <LazyRetry chunk={chunk} Button={HudAlertButton} />;
}

/**
 * A HUD component that loads when it first shows (SW6), for `next/dynamic`: that keeps a rejected import for good, so
 * "Try again" could never bring the part back. `name` completes "Loading …" and "… failed to load"; a failure is retried
 * quietly first, like any HUD part. Call it at module level.
 */
export function lazyPart<P extends object>(name: string, load: () => Promise<ComponentType<P>>, className = "hud-muted"): ComponentType<P> {
  const chunk = lazyChunk(load, PART_RETRY_DELAYS_MS);
  return function LazyPart(props: P) {
    const state = useLazyChunk(chunk);
    if (state.status === "ready") return <state.value {...props} />;
    if (state.status === "loading") {
      return (
        <p role="status" className={className}>
          Loading {name}…
        </p>
      );
    }
    return (
      <div role="alert" className="hud-alert">
        <span>{`${name[0]!.toUpperCase()}${name.slice(1)} failed to load.`}</span>
        <HudRetry chunk={chunk} />
      </div>
    );
  };
}
