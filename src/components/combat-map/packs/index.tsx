"use client";

import "./packs.css";

import Link from "next/link";

import { brandButton } from "@/components/brand/buttons";

import { lazyChunk, useLazyChunk } from "../lazy-chunk";
import { PageRetry } from "../lazy-retry";
import { packsHref, type PacksLinkProps, type PacksScreenProps } from "../slots";

/**
 * Packs slot (sprite packs P8): the link to the GM's sprite packs screen and the screen itself. The GM creates a
 * pack (a setting of its own or added to a built-in setting, Q3), drops a sheet or single sprites, sees them cut in
 * the browser (D9), labels and uploads the chosen ones, and edits or deletes them later. Export names and props
 * follow src/components/combat-map/slots.ts; styles: combat-map.css (`cm-*`) plus the colocated packs.css.
 */

export function PacksLink({ campaignId }: PacksLinkProps) {
  return (
    <Link className={brandButton({ variant: "neutral", className: "no-underline" })} href={packsHref(campaignId)}>
      Sprite packs
    </Link>
  );
}

// SW6: the Combat Map takes only the link from here; the screen (forms, sheet cutting) loads with its own route.
const screen = lazyChunk(() => import("./screen"));

export function PacksScreen(props: PacksScreenProps) {
  const chunk = useLazyChunk(screen);
  if (chunk.status === "ready") return <chunk.value.PacksScreen {...props} />;
  if (chunk.status === "loading") {
    return (
      <p role="status" className="cm-muted">
        Loading sprite packs…
      </p>
    );
  }
  return (
    <div role="alert" className="cm-alert">
      <span>The sprite packs screen failed to load.</span>
      <PageRetry chunk={screen} />
    </div>
  );
}
