import { api } from "../../../convex/_generated/api";
import type { Area } from "./harness";
import { freshKey } from "./synth";

/**
 * Authz matrix: editing a generated map's terrain areas and resizing a map (plan map-editor ME10,
 * docs/tasks/TASK-ME10.md). Every function is a GM mutation that writes the map's draft: player, other player and
 * grantee FORBIDDEN, outsider NOT_FOUND, GM and co-GM ok.
 *
 * The setup gives every world a medium map with three areas ("a1" a rectangle, "a2" an ellipse, "a4" a path; MF3 adds
 * insertVertex, removeVertex and setWidth), so every GM row has an
 * area to act on. What they do: tests/convex/combat-map-area-edit.test.ts.
 */
const area: Area = {
  area: "combat-map-area-edit",
  setup: async (w) => {
    const { mapId } = await w.as("gm").mutation(api.combatMaps.create, { campaignId: w.campaignId, size: "medium", idempotencyKey: freshKey() });
    await w.t.run((ctx) =>
      ctx.db.patch("combatMaps", mapId, {
        source: "generated",
        areas: [
          { id: "a1", terrain: "water", shape: "rect", x: 2, y: 2, w: 4, h: 3 },
          { id: "a2", terrain: "sand", shape: "ellipse", x: 12, y: 8, rx: 3, ry: 2 },
          { id: "a4", terrain: "water", shape: "path", points: [[1, 12], [8, 12], [14, 14]], width: 2 },
        ],
      }),
    );
    w.use("combatMaps", mapId);
  },
  entries: [
    { fn: api.combatMapAreaEdit.move, access: "gm", args: () => ({ areaId: "a1", dx: 1, dy: 0 }) },
    { fn: api.combatMapAreaEdit.moveVertex, access: "gm", args: () => ({ areaId: "a1", index: 2, x: 7, y: 6 }) },
    { fn: api.combatMapAreaEdit.setTerrain, access: "gm", args: () => ({ areaId: "a2", terrain: "snow" }) },
    { fn: api.combatMapAreaEdit.setTexture, access: "gm", args: () => ({ areaId: "a2", texture: null }) },
    { fn: api.combatMapAreaEdit.insertVertex, access: "gm", args: () => ({ areaId: "a4", index: 1, x: 4, y: 11 }) },
    { fn: api.combatMapAreaEdit.removeVertex, access: "gm", args: () => ({ areaId: "a4", index: 1 }) },
    { fn: api.combatMapAreaEdit.setWidth, access: "gm", args: () => ({ areaId: "a4", width: 3 }) },
    { fn: api.combatMapAreaEdit.remove, access: "gm", args: () => ({ areaId: "a2" }) },
    {
      fn: api.combatMapAreaEdit.insert,
      access: "gm",
      args: () => ({ area: { id: "a3", terrain: "stone", shape: "poly", points: [[1, 1], [4, 1], [4, 4]] }, index: 0 }),
    },
    { fn: api.combatMapAreaEdit.resize, access: "gm", args: () => ({ left: 2, top: 0, right: -1, bottom: 1 }) },
  ],
};

export default area;
