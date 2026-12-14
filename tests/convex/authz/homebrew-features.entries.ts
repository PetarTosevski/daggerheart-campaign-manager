import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Area, World } from "./harness";
import { freshKey } from "./synth";

/**
 * Authz matrix: homebrew features (plan homebrew HB12; docs/tasks/TASK-HB12.md). Every `homebrewFeatures` function is
 * the GM's and every co-GM's (player FORBIDDEN, outsider NOT_FOUND), the give / take intents included. The world turns
 * the `homebrew` switch on for everyone (FEATURE_OFF is in tests/convex/homebrew-features.test.ts) and holds one new
 * community feature, "Tide Reader" (beside), which `give` hands to Ash. Writes name its version; a second allowed role on
 * a shared world may meet the version the first one moved (HOMEBREW_CHANGED still means "access granted").
 */

async function setup(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
  const { entryId } = await w.as("gm").mutation(api.homebrewFeatures.createNew, {
    campaignId: w.campaignId,
    source: "community",
    name: "Tide Reader",
    text: "You always know when the tide turns.",
    idempotencyKey: freshKey(),
  });
  w.use("homebrewFeatures", entryId);
}

const entryId = async (w: World) => (await w.idOf("homebrewFeatures")) as Id<"homebrewFeatures">;
const entry = async (w: World) => ({ entryId: await entryId(w), version: 1 });
const okCodes = ["HOMEBREW_CHANGED"];

const area: Area = {
  area: "homebrew-features",
  setup,
  entries: [
    { fn: api.homebrewFeatures.list, access: "gm" },
    { fn: api.homebrewFeatures.create, access: "gm", args: () => ({ basedOn: "ancestry:simiah:nimble", mode: "beside" }) },
    { fn: api.homebrewFeatures.createNew, access: "gm", args: () => ({ source: "class", name: "Second Wind", text: "Breathe." }) },
    { fn: api.homebrewFeatures.update, access: "gm", args: async (w) => ({ ...(await entry(w)), change: { field: "text", value: "Homebrew text." } }), okCodes },
    { fn: api.homebrewFeatures.setMode, access: "gm", args: async (w) => ({ ...(await entry(w)), mode: "beside" }), okCodes },
    { fn: api.homebrewFeatures.archive, access: "gm", args: entry, okCodes },
    { fn: api.homebrewFeatures.restore, access: "gm", args: entry, okCodes },
    { fn: api.homebrewFeatures.revisions, access: "gm", args: async (w) => ({ entryId: await entryId(w) }) },
    // No revision 1 is kept until a write: HOMEBREW_UNKNOWN after the access check means "access granted" here.
    { fn: api.homebrewFeatures.restoreVersion, access: "gm", args: async (w) => ({ ...(await entry(w)), revision: 1 }), okCodes: [...okCodes, "HOMEBREW_UNKNOWN"] },
    { fn: api.homebrewFeatures.holders, access: "gm", args: async (w) => ({ entryId: await entryId(w) }) },
    // An earlier allowed role may have archived it: INVALID ("restore it first") after the access check is still access.
    { fn: api.homebrewFeatures.give, access: "gm", args: (w) => ({ characterId: w.characterA, featureId: "community:homebrew:tide-reader" }), okCodes: ["INVALID"] },
    { fn: api.homebrewFeatures.take, access: "gm", args: (w) => ({ characterId: w.characterA, featureId: "community:homebrew:tide-reader" }) },
  ],
};

export default area;
