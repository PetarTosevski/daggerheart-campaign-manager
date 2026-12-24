"use client";

import "./inventory.css";

import { useMemo, useState } from "react";

import { useHomebrewOverlay } from "@/components/homebrew/provider";
import { PaperInput, PaperModal, Small } from "@/components/party/sheet-ui";
import type { LootKind, LootRarity } from "@/lib/srd/loot-types";
import { useIntent } from "@/lib/use-intent";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { filterLoot, lootList, MAX_CONSUMABLES, type LootEntry } from "./catalog";

const KINDS: { value: LootKind | "any"; label: string }[] = [
  { value: "any", label: "Items and consumables" },
  { value: "item", label: "Items" },
  { value: "consumable", label: "Consumables" },
];

const RARITIES: { value: LootRarity | "any"; label: string }[] = [
  { value: "any", label: "Any rarity" },
  { value: "common", label: "Common" },
  { value: "uncommon", label: "Uncommon" },
  { value: "rare", label: "Rare" },
  { value: "legendary", label: "Legendary" },
];

/**
 * The loot list as a dialog: the books' items and consumables (CB p.129-133, HF p.54-59) with the campaign's copies in
 * their place, plus its homebrew ones. Search by name, filter by kind and rarity; Add sends one intent (ref, count).
 * The GM's button is Give (`inventory.give`: posted to the feed).
 */
export function LootPicker({ characterId, campaignId, isGm, onClose }: { characterId: Id<"characters">; campaignId: Id<"campaigns">; isGm: boolean; onClose: () => void }) {
  const overlay = useHomebrewOverlay();
  const list = useMemo(() => lootList(overlay), [overlay]);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<LootKind | "any">("any");
  const [rarity, setRarity] = useState<LootRarity | "any">("any");
  const [count, setCount] = useState(1);
  const [done, setDone] = useState<string | null>(null);
  const add = useIntent(api.inventory.add);
  const give = useIntent(api.inventory.give);
  const shown = filterLoot(list, { query, kind, rarity });
  const verb = isGm ? "Give" : "Add";
  const error = add.error ?? give.error;

  async function pick(entry: LootEntry) {
    setDone(null);
    const args = { characterId, ref: entry.id, count };
    const ok = isGm ? await give.fire({ ...args, campaignId }) : await add.fire(args);
    if (ok) setDone(`${isGm ? "Gave" : "Added"} ${count === 1 ? entry.name : `${count} × ${entry.name}`}.`);
  }

  return (
    <PaperModal open onClose={onClose} title="Loot list" subtitle="Items and consumables (CB 129-133, HF 54-59). A character carries at most five of each consumable.">
      <div className="inv-filters">
        <label>
          <span className="sr-only">Search loot by name</span>
          <PaperInput type="search" placeholder="Search by name" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <label>
          <span className="sr-only">Kind</span>
          <select className="sh-in" value={kind} onChange={(e) => setKind(e.target.value as LootKind | "any")}>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">Rarity</span>
          <select className="sh-in" value={rarity} onChange={(e) => setRarity(e.target.value as LootRarity | "any")}>
            {RARITIES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">How many</span>
          <select className="sh-in" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {Array.from({ length: MAX_CONSUMABLES }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Small as="p" role="status" aria-live="polite">
        {done ?? `${shown.length} of ${list.length}`}
      </Small>
      {error ? (
        <Small as="p" role="alert" className="st-err">
          {error}
        </Small>
      ) : null}
      <ul className="inv-list" aria-label="Loot list">
        {shown.map((entry) => (
          <li key={entry.id} className="inv-entry">
            <div className="inv-entry-text">
              <strong>{entry.name}</strong>
              <Small as="p" className="italic">
                {[entry.kind === "consumable" ? "Consumable" : "Item", entry.page, entry.homebrew ? "Homebrew" : undefined].filter(Boolean).join(" · ")}
              </Small>
              <Small as="p">{entry.text}</Small>
            </div>
            <button type="button" className="sh-modal-ok" aria-label={`${verb} ${entry.name}`} disabled={add.pending || give.pending} onClick={() => void pick(entry)}>
              {verb}
            </button>
          </li>
        ))}
      </ul>
    </PaperModal>
  );
}
