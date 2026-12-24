import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { key } from "./helpers";

const OWN = JSON.stringify({ uses: [{ id: "main", name: "Homebrew", activation: { kind: "action" }, targets: { side: "self", range: "unlimited", count: { kind: "one" } }, steps: [{ kind: "gainHope", to: "self", amount: { kind: "fixed", value: 1 } }] }] });

describe("HB17 tide (out-of-owns callers)", () => {
  allowWorldEmails();
  it("Know the Tide: a roll with Fear places no token with its own steps", async () => {
    const w = await buildWorld();
    const { t, campaignId } = w;
    await t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
    const a = w.characterA;
    const edit = (patch: object) => t.run(async (ctx) => saveSheet(ctx, a, { ...readSheet((await ctx.db.get("characters", a))!.sheet), ...patch }));
    const tokens = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", a))!.sheet).sessionFeatures?.tideTokens ?? 0);
    await edit({ communityId: "seaborne", level: 3, sessionFeatures: undefined });
    const gm = w.as("gm");
    const action = { kind: "action" as const, trait: "agility" as const, modifier: 0, experienceIds: [], advantage: 0, disadvantage: 0, help: 0, attack: false, options: [] };
    const roll = () => gm.mutation(api.rolls.manualRoll, { characterId: a, roll: action, values: [3, 8], idempotencyKey: key() });
    await roll();
    expect(await tokens()).toBe(1);
    await t.run(async (ctx) => {
      await ctx.db.insert("homebrewFeatures", { campaignId, key: "tide", mode: "replace", basedOn: "community:seaborne:know-the-tide", source: "community", name: "Tide", text: "x", effects: OWN, schemaVersion: 1, version: 1, createdAt: 1, updatedAt: 1 } as never);
      await ctx.db.patch("campaigns", campaignId, { homebrewCounts: { cards: 0, features: 1, items: 0, adversaries: 0 } });
    });
    await roll();
    expect(await tokens()).toBe(1);
  });
});
