"use client";

import type { ComponentType } from "react";

import { useLazyChunk, type LazyChunk } from "../lazy-chunk";
import { PageRetry } from "../lazy-retry";

/**
 * A part of the GM's Edit mode, loaded when Edit first shows it (NB3). Not `next/dynamic` (SW6): that keeps a rejected
 * import for good, so "Try again" could never bring the part back. Parts of one module take the same `chunk`, so one
 * retry brings all of them back. `quiet` never says anything itself (the map layer, whose words would lie under the
 * canvas): the tools card beside the map, on the same chunk, does. Call it at module level.
 */
export function lazyEditPart<M, P extends object>(label: string, chunk: LazyChunk<M>, pick: (module: M) => ComponentType<P>, quiet = false): ComponentType<P> {
  return function LazyEditPart(props: P) {
    const state = useLazyChunk(chunk);
    if (state.status === "ready") {
      const Part = pick(state.value);
      return <Part {...props} />;
    }
    if (quiet) return null;
    if (state.status === "loading") {
      return (
        <p role="status" className="cm-muted">
          Loading…
        </p>
      );
    }
    return (
      <div role="alert" className="cm-alert">
        <span>{label} failed to load.</span>
        <PageRetry chunk={chunk} />
      </div>
    );
  };
}
