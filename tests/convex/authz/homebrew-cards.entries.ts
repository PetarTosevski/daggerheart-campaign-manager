import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Area, World } from "./harness";
import { freshKey } from "./synth";

/**
 * Authz matrix: homebrew domain cards (plan homebrew HB3; docs/tasks/TASK-HB3.md). `homebrew.content` is every member's
 * (the HomebrewProvider's read); the `homebrewCards` writes and the list are the GM's and every co-GM's (player
 * FORBIDDEN, outsider NOT_FOUND). The world turns the `homebrew` switch on for everyone (it defaults to Only me, and
 * the world's GM is not the app owner; FEATURE_OFF is in tests/convex/homebrew-cards.test.ts) and holds one replacing
 * copy of Cinder Grasp. HB6 adds `homebrew.library`, `createNew`, `revisions`, `restoreVersion` and `holders` (GM only).
 * Writes name its version; a second allowed role on a shared world may meet the version the
 * first one moved (HOMEBREW_CHANGED still means "access granted").
 */

async function setup(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
  const { entryId } = await w.as("gm").mutation(api.homebrewCards.create, { campaignId: w.campaignId, basedOn: "cinder-grasp", mode: "replace", idempotencyKey: freshKey() });
  w.use("homebrewCards", entryId);
}

const entry = async (w: World) => ({ entryId: (await w.idOf("homebrewCards")) as Id<"homebrewCards">, version: 1 });
const okCodes = ["HOMEBREW_CHANGED"];

const area: Area = {
  area: "homebrew-cards",
  setup,
  entries: [
    { fn: api.homebrew.content, access: "view" },
    { fn: api.homebrewCards.list, access: "gm" },
    { fn: api.homebrewCards.create, access: "gm", args: () => ({ basedOn: "bolt-beacon", mode: "beside" }) },
    { fn: api.homebrewCards.update, access: "gm", args: async (w) => ({ ...(await entry(w)), change: { field: "text", value: "Homebrew text." } }), okCodes },
    { fn: api.homebrewCards.setMode, access: "gm", args: async (w) => ({ ...(await entry(w)), mode: "beside" }), okCodes },
    { fn: api.homebrewCards.archive, access: "gm", args: entry, okCodes },
    { fn: api.homebrewCards.restore, access: "gm", args: entry, okCodes },
    { fn: api.homebrew.library, access: "gm" },
    {
      fn: api.homebrewCards.createNew,
      access: "gm",
      args: () => ({ name: "Storm Edge", domain: "blade", level: 1, type: "ability", recallCost: 1, text: "Thunder rolls." }),
    },
    { fn: api.homebrewCards.revisions, access: "gm", args: async (w) => ({ entryId: (await entry(w)).entryId }) },
    // No revision 1 is kept until a write: HOMEBREW_UNKNOWN after the access check means "access granted" here.
    { fn: api.homebrewCards.restoreVersion, access: "gm", args: async (w) => ({ ...(await entry(w)), revision: 1 }), okCodes: [...okCodes, "HOMEBREW_UNKNOWN"] },
    { fn: api.homebrewCards.holders, access: "gm", args: async (w) => ({ entryId: (await entry(w)).entryId }) },
  ],
};

export default area;
