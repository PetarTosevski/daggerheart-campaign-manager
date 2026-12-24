// Loot and consumables in a character's inventory (plan homebrew LT2, docs/tasks/TASK-LT2.md). An inventory line with
// `ref` stands for an entry of the campaign's loot list (src/components/party/inventory/catalog.ts: the books' items and
// consumables with the campaign's copies in their place, plus its homebrew ones) and holds `count` of it. Plain-text
// lines stay with characters.addInventory / removeInventory.
//
// - `add` (owner or GM): one intent (ref, count); a second add of the same entry raises that line's count.
// - `use` (owner or GM): a consumable's line loses one (at none the line goes), its text goes to the feed; undo gives
//   it back (the row carries the sheet before).
// - `give` (the GM and co-GMs): `add` for any character of the campaign, posted to the feed and undoable.
// A character holds at most five of one consumable (CB p.132).

import { v } from "convex/values";

import { lootOf, maxCountOf, type LootEntry } from "../src/components/party/inventory/catalog";
import { appError } from "../src/lib/errors/app-error";
import type { CharacterSheet } from "../src/lib/validation/characters";
import { logAction } from "./lib/actionLog";
import { editable, loadCharacter, readSheet, saveSheet } from "./lib/characterSheet";
import { keyedGmMutation, keyedUserMutation } from "./lib/functions";
import { contentOf } from "./lib/homebrew";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

/** The most lines an inventory holds (`characterSheetSchema`). */
const MAX_LINES = 60;

function invalid(message: string): never {
  throw appError("INVALID", message);
}

/** The pickable entry `ref` names in this campaign; an archived homebrew entry is no longer offered. */
async function pickable(ctx: QueryCtx, campaign: Doc<"campaigns">, ref: string): Promise<LootEntry> {
  const entry = lootOf(await contentOf(ctx, campaign), ref);
  if (entry === undefined || entry.archived) invalid("That item is not in this campaign's loot list.");
  return entry;
}

/** The inventory with `count` more of `entry` (on its line if the sheet has one), and that line's id. */
function withLoot(sheet: CharacterSheet, entry: LootEntry, count: number): { inventory: CharacterSheet["inventory"]; itemId: string } {
  const max = maxCountOf(entry.kind);
  if (!Number.isInteger(count) || count < 1 || count > max) invalid(`Add between 1 and ${max}.`);
  const line = sheet.inventory.find((item) => item.ref === entry.id);
  if (line !== undefined) {
    const total = (line.count ?? 1) + count;
    if (total > max) invalid(entry.kind === "consumable" ? `A character carries at most ${max} of each consumable.` : `At most ${max} on one line.`);
    return { inventory: sheet.inventory.map((item) => (item.id === line.id ? { ...item, name: entry.name, count: total } : item)), itemId: line.id };
  }
  if (sheet.inventory.length >= MAX_LINES) invalid(`The inventory holds at most ${MAX_LINES} items.`);
  const itemId = crypto.randomUUID();
  return { inventory: [...sheet.inventory, { id: itemId, name: entry.name, ref: entry.id, count }], itemId };
}

const amount = (count: number, name: string) => (count === 1 ? name : `${count} × ${name}`);

/** Adds `count` of a loot item or consumable from the campaign's list. Owner or GM. Returns the line's id. */
export const add = keyedUserMutation({
  args: { characterId: v.id("characters"), ref: v.string(), count: v.number() },
  returns: v.object({ itemId: v.string() }),
  handler: async (ctx, { characterId, ref, count }) =>
    ctx.once("inventory_add", { characterId, ref, count }, async () => {
      const { campaign, character, sheet } = await editable(ctx, ctx.user, characterId);
      const entry = await pickable(ctx, campaign, ref);
      const { inventory, itemId } = withLoot(sheet, entry, count);
      await saveSheet(ctx, character._id, { ...sheet, inventory });
      return { itemId };
    }),
});

/**
 * Uses one consumable: its line loses one (the last one removes the line) and the feed shows its text. Undoable.
 * Owner or GM. A line that is not a consumable of the list is INVALID; a line already gone is NOT_FOUND.
 */
export const use = keyedUserMutation({
  args: { characterId: v.id("characters"), itemId: v.string() },
  returns: v.null(),
  handler: async (ctx, { characterId, itemId }) =>
    ctx.once("inventory_use", { characterId, itemId }, async () => {
      const { campaign, character, sheet } = await editable(ctx, ctx.user, characterId);
      const line = sheet.inventory.find((item) => item.id === itemId);
      if (line === undefined) throw appError("NOT_FOUND");
      // Holders keep an archived entry, so it is still used up.
      const entry = line.ref === undefined ? undefined : lootOf(await contentOf(ctx, campaign), line.ref);
      if (entry === undefined || entry.kind !== "consumable") invalid("Only a consumable is used up.");
      const left = (line.count ?? 1) - 1;
      const inventory = left > 0 ? sheet.inventory.map((item) => (item.id === itemId ? { ...item, count: left } : item)) : sheet.inventory.filter((item) => item.id !== itemId);
      await saveSheet(ctx, character._id, { ...sheet, inventory });
      await logAction(ctx, {
        campaignId: campaign._id,
        characterId: character._id,
        actorId: ctx.user._id,
        kind: "feature",
        visibility: "public",
        summary: `${sheet.name} used ${entry.name}: ${entry.text}`,
        before: sheet,
        undoable: true,
      });
      return null;
    }),
});

/** The GM gives `count` of a loot item or consumable to a character of the campaign. Posted to the feed; undoable. */
export const give = keyedGmMutation({
  args: { characterId: v.id("characters"), ref: v.string(), count: v.number() },
  returns: v.object({ itemId: v.string() }),
  handler: async (ctx, { characterId, ref, count }) =>
    ctx.once("inventory_give", { characterId, ref, count }, async () => {
      const { campaign, character } = await loadCharacter(ctx, ctx.user, characterId, "owner");
      if (campaign._id !== ctx.campaign._id) throw appError("NOT_FOUND");
      const sheet = readSheet(character.sheet);
      const entry = await pickable(ctx, campaign, ref);
      const { inventory, itemId } = withLoot(sheet, entry, count);
      await saveSheet(ctx, character._id, { ...sheet, inventory });
      await logAction(ctx, {
        campaignId: campaign._id,
        characterId: character._id,
        actorId: ctx.user._id,
        kind: "feature",
        visibility: "public",
        summary: `${sheet.name} received ${amount(count, entry.name)}`,
        before: sheet,
        undoable: true,
      });
      return { itemId };
    }),
});
