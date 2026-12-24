// Plan homebrew LT2: the loot list the inventory picks from (src/components/party/inventory). The campaign's copies
// stand in for the book's entries, beside and new entries join the list, archived ones leave it; search by name,
// filter by kind and rarity; the picker sends one intent (ref, count): Add for the owner, Give for the GM. The list
// (src/lib/srd/loot.ts) stays off the sheet's initial JS. Convex is mocked. docs/tasks/TASK-LT2.md.
//
// Expected values: Minor Health Potion (CB p.132): consumable, roll 7. Premium Bedroll (CB p.129): item, roll 1, common.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { filterLoot, lootList, lootOf } from "@/components/party/inventory/catalog";
import { buildOverlay, NO_HOMEBREW } from "@/lib/homebrew/overlay";
import type { HomebrewLootRow } from "@/lib/homebrew/types";
import { LOOT } from "@/lib/srd/loot";

import type { Id } from "../../convex/_generated/dataModel";

const calls: { name: string; args: Record<string, unknown> }[] = [];

vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  return {
    useQueries: () => ({}),
    useMutation: (fn: Parameters<typeof getFunctionName>[0]) => {
      const run = (args: Record<string, unknown>) => {
        calls.push({ name: getFunctionName(fn), args });
        return Promise.resolve({ itemId: "line" });
      };
      return Object.assign(run, { withOptimisticUpdate: () => run });
    },
  };
});

afterEach(() => {
  calls.length = 0;
});

const base = { schemaVersion: 1, version: 1 } as const;
const tonic: HomebrewLootRow = { ...base, key: "red-tonic", mode: "replace", basedOn: "minor-health-potion", kind: "loot", name: "Red Tonic", lootKind: "consumable", text: "Clear 2 HP." };
const coin: HomebrewLootRow = { ...base, key: "lucky-coin", mode: "beside", kind: "loot", name: "Lucky Coin", lootKind: "item", text: "Reroll once." };
const gone: HomebrewLootRow = { ...base, key: "old-charm", mode: "beside", kind: "loot", name: "Old Charm", lootKind: "item", text: "Nothing.", archivedAt: 1 };
const overlay = buildOverlay({ cards: [], features: [], items: [tonic, coin, gone] });

describe("loot catalog", () => {
  it("lists every book entry, a replacing copy in its place, then live homebrew", () => {
    expect(lootList(NO_HOMEBREW)).toHaveLength(LOOT.length);
    const list = lootList(overlay);
    expect(list).toHaveLength(LOOT.length + 1);
    expect(list.find((e) => e.id === "minor-health-potion")).toMatchObject({ name: "Red Tonic", text: "Clear 2 HP.", kind: "consumable", page: "CB 132", homebrew: true });
    expect(list.at(-1)).toMatchObject({ id: "hb-lucky-coin", name: "Lucky Coin", rarities: [], homebrew: true });
    expect(list.some((e) => e.id === "hb-old-charm")).toBe(false);
    // Holders keep an archived entry.
    expect(lootOf(overlay, "hb-old-charm")).toMatchObject({ name: "Old Charm", archived: true });
    expect(lootOf(overlay, "no-such-thing")).toBeUndefined();
  });

  it("searches by name and filters by kind and rarity", () => {
    const list = lootList(NO_HOMEBREW);
    // Minor Health Potion Recipe (an item, CB p.129) also matches the name.
    expect(filterLoot(list, { query: "minor health", kind: "any", rarity: "any" }).map((e) => e.id)).toEqual(["minor-health-potion-recipe", "minor-health-potion"]);
    expect(filterLoot(list, { query: "minor health", kind: "consumable", rarity: "any" }).map((e) => e.id)).toEqual(["minor-health-potion"]);
    const common = filterLoot(list, { query: "", kind: "item", rarity: "common" });
    expect(common.map((e) => e.id)).toContain("premium-bedroll");
    expect(common.every((e) => e.kind === "item" && e.rarities.includes("common"))).toBe(true);
  });
});

describe("loot picker", () => {
  const characterId = "k1" as Id<"characters">;
  const campaignId = "c1" as Id<"campaigns">;

  // Native <dialog> methods are missing in jsdom.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };

  it("the owner adds one intent (ref, count)", async () => {
    const { LootPicker } = await import("@/components/party/inventory/picker");
    render(<LootPicker characterId={characterId} campaignId={campaignId} isGm={false} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Search loot by name"), { target: { value: "minor health potion" } });
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "2" } });
    const list = screen.getByRole("list", { name: "Loot list" });
    fireEvent.click(within(list).getByRole("button", { name: "Add Minor Health Potion" }));
    await screen.findByText("Added 2 × Minor Health Potion.");
    expect(calls).toEqual([{ name: "inventory:add", args: { characterId, ref: "minor-health-potion", count: 2, idempotencyKey: expect.any(String) } }]);
  });

  it("the GM gives", async () => {
    const { LootPicker } = await import("@/components/party/inventory/picker");
    render(<LootPicker characterId={characterId} campaignId={campaignId} isGm onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "item" } });
    fireEvent.click(screen.getByRole("button", { name: "Give Premium Bedroll" }));
    await screen.findByText("Gave Premium Bedroll.");
    expect(calls[0]).toEqual({ name: "inventory:give", args: { characterId, campaignId, ref: "premium-bedroll", count: 1, idempotencyKey: expect.any(String) } });
  });
});

describe("bundle (docs/performance.md)", () => {
  const read = (path: string) => readFileSync(join(__dirname, "..", "..", path), "utf8");
  const staticImports = (source: string) => [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

  it("the sheet loads the loot list only with next/dynamic", () => {
    const story = staticImports(read("src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/story.tsx"));
    expect(story).toContain("@/components/party/inventory");
    expect(story.some((s) => s?.includes("srd/loot") || s?.includes("inventory/catalog"))).toBe(false);
    const index = read("src/components/party/inventory/index.tsx");
    expect(staticImports(index).some((s) => s?.startsWith("./"))).toBe(false);
    expect(index).toMatch(/dynamic\(\(\) => import\("\.\/picker"\)/);
    expect(index).toMatch(/dynamic\(\(\) => import\("\.\/detail"\)/);
  });
});
