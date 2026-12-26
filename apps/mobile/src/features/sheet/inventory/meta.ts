import type { LootEntry } from "../../../../../../src/components/party/inventory/catalog";

/** "Consumable · CB 132 · Homebrew". */
export function lootMeta(entry: LootEntry): string {
  return [entry.kind === "consumable" ? "Consumable" : "Item", entry.page, entry.homebrew ? "Homebrew" : undefined].filter(Boolean).join(" · ");
}
