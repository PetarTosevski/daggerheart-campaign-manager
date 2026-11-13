import { api } from "../../../convex/_generated/api";
import type { Area, Outcome, Role } from "./harness";
import { freshKey } from "./synth";

/**
 * Authz matrix: AI room furnishing (plan map-editor ME11, docs/tasks/TASK-ME11.md). `furnish` is a userAction with an
 * internal GM check (as `combatMapGenerate.generate`): signed out UNAUTHENTICATED, outsider NOT_FOUND, player FORBIDDEN,
 * GM ok. Without ANTHROPIC_API_KEY the keyword furnisher places the objects, so no row reaches the Messages API. The
 * setting (`settings`, `setScope`) is GM only. What they do: tests/convex/combat-map-furnish.test.ts.
 */
const GM_ONLY: Partial<Record<Role, Outcome>> = { anon: "UNAUTHENTICATED", outsider: "NOT_FOUND", player: "FORBIDDEN", gm: "ok" };

const furnish: Area = {
  area: "combat-map-furnish",
  setup: async (w) => {
    const { mapId } = await w.as("gm").mutation(api.combatMaps.create, { campaignId: w.campaignId, size: "medium", idempotencyKey: freshKey() });
    w.use("combatMaps", mapId);
  },
  entries: [
    {
      fn: api.combatMapFurnish.furnish,
      access: "scoped",
      setup: async () => void delete process.env.ANTHROPIC_API_KEY,
      args: () => ({ room: [[2, 2], [10, 2], [10, 8], [2, 8]], theme: "tavern" }),
      expect: GM_ONLY,
    },
    { fn: api.combatMapFurnish.settings, access: "gm" },
    { fn: api.combatMapFurnish.setScope, access: "gm", args: () => ({ scope: "room" }) },
  ],
};

export default furnish;
