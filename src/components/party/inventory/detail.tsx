"use client";

import { useMutation } from "convex/react";
import { useState } from "react";

import "./inventory.css";

import { useHomebrewOverlay } from "@/components/homebrew/provider";
import { Pill, Small } from "@/components/party/sheet-ui";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { lootOf } from "./catalog";

/**
 * The text of an inventory line that stands for a loot item or consumable (the campaign's version), and for a
 * consumable a Use button: one fewer at once (optimistic), its text in the feed, undone from the feed.
 */
export function LootDetail({ characterId, itemId, lootRef, canEdit }: { characterId: Id<"characters">; itemId: string; lootRef: string; canEdit: boolean }) {
  const overlay = useHomebrewOverlay();
  const entry = lootOf(overlay, lootRef);
  const use = useMutation(api.inventory.use).withOptimisticUpdate((store, args) => {
    const view = store.getQuery(api.charactersReads.get, { characterId: args.characterId });
    if (!view) return;
    const line = view.sheet.inventory.find((item) => item.id === args.itemId);
    if (!line) return;
    const left = (line.count ?? 1) - 1;
    const inventory = left > 0 ? view.sheet.inventory.map((item) => (item.id === args.itemId ? { ...item, count: left } : item)) : view.sheet.inventory.filter((item) => item.id !== args.itemId);
    store.setQuery(api.charactersReads.get, { characterId: args.characterId }, { ...view, sheet: { ...view.sheet, inventory } });
  });
  const [error, setError] = useState<string | null>(null);
  if (entry === undefined) return null;
  const meta = [entry.kind === "consumable" ? "Consumable" : "Item", entry.page, entry.homebrew ? "Homebrew" : undefined].filter(Boolean).join(" · ");
  return (
    <div className="inv-detail">
      <Small as="p">{entry.text}</Small>
      <Small as="p" className="italic">
        {meta}
      </Small>
      {canEdit && entry.kind === "consumable" ? (
        <Pill
          variant="solid"
          aria-label={`Use ${entry.name}`}
          onClick={() => {
            setError(null);
            use({ characterId, itemId, idempotencyKey: crypto.randomUUID() }).catch((e: unknown) => setError(errorMessage(e)));
          }}
        >
          Use
        </Pill>
      ) : null}
      {error ? (
        <Small as="p" role="alert" className="st-err">
          {error}
        </Small>
      ) : null}
    </div>
  );
}
