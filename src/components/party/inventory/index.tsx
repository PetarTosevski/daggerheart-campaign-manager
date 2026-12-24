"use client";

import dynamic from "next/dynamic";

import { Small } from "@/components/party/sheet-ui";

// Plan homebrew LT2: the inventory's loot list. Both parts import the whole LOOT list (src/lib/srd/loot.ts), so they load
// with next/dynamic: the picker when it opens, a line's text and Use button when the sheet carries a line of the list
// (docs/performance.md: the sheet route's initial JS does not grow).

function Loading() {
  return (
    <Small as="p" role="status">
      Loading the loot list…
    </Small>
  );
}

/** The loot picker dialog (search, kind, rarity; Add, or Give for the GM). */
export const LootPicker = dynamic(() => import("./picker").then((m) => m.LootPicker), { loading: Loading });

/** A loot line's text and, for a consumable, its Use button. */
export const LootDetail = dynamic(() => import("./detail").then((m) => m.LootDetail), { loading: () => null });
