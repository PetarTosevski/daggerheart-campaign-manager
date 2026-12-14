import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Area, World } from "./harness";
import { freshKey } from "./synth";

/**
 * Authz matrix: homebrew items (plan homebrew HB13; docs/tasks/TASK-HB13.md). Every `homebrewItems` function is the
 * GM's and every co-GM's (player FORBIDDEN, outsider NOT_FOUND). The world turns the `homebrew` switch on for everyone
 * (FEATURE_OFF is in tests/convex/homebrew-items.test.ts) and holds one replacing copy of the Broadsword. Writes name
 * its version; a second allowed role on a shared world may meet the version the first one moved (HOMEBREW_CHANGED
 * still means "access granted").
 */

async function setup(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
  const { entryId } = await w.as("gm").mutation(api.homebrewItems.create, { campaignId: w.campaignId, kind: "weapon", basedOn: "broadsword", mode: "replace", idempotencyKey: freshKey() });
  w.use("homebrewItems", entryId);
}

const entry = async (w: World) => ({ entryId: (await w.idOf("homebrewItems")) as Id<"homebrewItems">, version: 1 });
const okCodes = ["HOMEBREW_CHANGED"];

const area: Area = {
  area: "homebrew-items",
  setup,
  entries: [
    { fn: api.homebrewItems.list, access: "gm" },
    { fn: api.homebrewItems.create, access: "gm", args: () => ({ kind: "loot", basedOn: "premium-bedroll", mode: "beside" }) },
    {
      fn: api.homebrewItems.createNew,
      access: "gm",
      args: () => ({ item: { kind: "loot", name: "Lucky Coin", lootKind: "item", text: "Once per session, reroll a die." } }),
    },
    { fn: api.homebrewItems.update, access: "gm", args: async (w) => ({ ...(await entry(w)), change: { field: "name", value: "Bright Sword" } }), okCodes },
    { fn: api.homebrewItems.setMode, access: "gm", args: async (w) => ({ ...(await entry(w)), mode: "beside" }), okCodes },
    { fn: api.homebrewItems.archive, access: "gm", args: entry, okCodes },
    { fn: api.homebrewItems.restore, access: "gm", args: entry, okCodes },
    { fn: api.homebrewItems.revisions, access: "gm", args: async (w) => ({ entryId: (await entry(w)).entryId }) },
    // No revision 1 is kept until a write: HOMEBREW_UNKNOWN after the access check means "access granted" here.
    { fn: api.homebrewItems.restoreVersion, access: "gm", args: async (w) => ({ ...(await entry(w)), revision: 1 }), okCodes: [...okCodes, "HOMEBREW_UNKNOWN"] },
    { fn: api.homebrewItems.holders, access: "gm", args: async (w) => ({ entryId: (await entry(w)).entryId }) },
  ],
};

export default area;
