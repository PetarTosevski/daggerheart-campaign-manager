import type { SheetData } from "../types";

/** The inventory after one of line `itemId` is used, as `inventory.use` leaves it: the last one takes the line with it. */
export function usedOne(inventory: SheetData["inventory"], itemId: string): SheetData["inventory"] {
  return inventory.flatMap((item) => {
    if (item.id !== itemId) return [item];
    const left = (item.count ?? 1) - 1;
    return left > 0 ? [{ ...item, count: left }] : [];
  });
}
