"use client";

import type { ReactNode } from "react";

import { BrandButton } from "@/components/brand/buttons";

import { LazyRetry, type LazyChunk } from "./lazy-chunk";

function PageButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <BrandButton type="button" variant="neutral" size="sm" onClick={onClick}>
      {children}
    </BrandButton>
  );
}

/** `LazyRetry` with the page's buttons (the board, Edit mode, the sprite packs screen); the HUD's is `hud/ui/lazy-part.tsx`. */
export function PageRetry({ chunk }: { chunk: LazyChunk<unknown> }) {
  return <LazyRetry chunk={chunk} Button={PageButton} />;
}
