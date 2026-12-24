import { api } from "../../../convex/_generated/api";
import { readSheet, saveSheet } from "../../../convex/lib/characterSheet";
import type { Area, World } from "./harness";

/**
 * Authz matrix: loot and consumables in the inventory (plan homebrew LT2; docs/tasks/TASK-LT2.md). `add` and `use` are
 * the character's owner's and the GM's (another player FORBIDDEN, outsider NOT_FOUND); `give` is the GM's and every
 * co-GM's (player FORBIDDEN). The world puts five Minor Health Potions (CB p.132) on characterA for `use`; `add` and
 * `give` add a Premium Bedroll (an item, no five-cap), so a second allowed role still succeeds.
 */

async function setup(w: World) {
  await w.t.run(async (ctx) => {
    const sheet = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
    await saveSheet(ctx, w.characterA, { ...sheet, inventory: [...sheet.inventory, { id: "potions", name: "Minor Health Potion", ref: "minor-health-potion", count: 5 }] });
  });
}

const area: Area = {
  area: "inventory-loot",
  setup,
  entries: [
    { fn: api.inventory.add, access: "own", args: () => ({ ref: "premium-bedroll", count: 1 }) },
    { fn: api.inventory.use, access: "own", args: () => ({ itemId: "potions" }) },
    { fn: api.inventory.give, access: "gm", args: (w) => ({ characterId: w.characterA, ref: "premium-bedroll", count: 1 }) },
  ],
};

export default area;
