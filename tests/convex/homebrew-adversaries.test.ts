// Plan homebrew HB5: homebrew adversaries. A copy made with the `homebrew` switch on keeps its effect data and resistance
// and runs it in a fight under `hb-<key>`; a replacing copy is what the campaign gets wherever the SRD slug is named
// (encounters, summons, Battle Points, Transform); an edit reaches a running encounter's attack and features at once and
// its numbers on `updateNumbers` (Q7 a); `update` patches, so the homebrew fields survive; custom blocks made before
// homebrew behave as before. Role checks: tests/convex/authz/homebrew-adversaries.entries.ts. docs/tasks/TASK-HB5.md.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { ADVERSARY_SHEET_EFFECT, blockOf, formInstanceEffect, instanceStatsOf } from "../../convex/lib/adversaryFeatures";
import { sheetModsOn } from "../../convex/lib/cardRunner";
import { contentOf } from "../../convex/lib/homebrew";
import { fromSrd, validateCustom } from "../../src/lib/adversaries/custom";
import { adversaryEffects } from "../../src/lib/srd/adversary-effects/index";
import { ADVERSARIES } from "../../src/lib/srd/adversaries";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { errorCode, key } from "./helpers";

const BEAR = ADVERSARIES.find((a) => a.id === "bear")!;
const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

/** Turns the `homebrew` switch on for everyone (it defaults to Only me, and the world's GM is not the app owner). */
async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

async function world(on = true) {
  const w = await buildWorld();
  if (on) await switchOn(w);
  const gm = w.as("gm");
  const { campaignId } = w;
  const { basedOn, ...bear } = fromSrd(BEAR);
  const copy = (mode?: "replace" | "beside", adversary = bear) =>
    gm.mutation(api.customAdversaries.create, { campaignId, adversary, basedOn, ...(mode ? { mode } : {}), idempotencyKey: key() });
  const row = (id: Id<"customAdversaries">) => w.t.run(async (ctx) => (await ctx.db.get("customAdversaries", id))!);
  /** A running encounter with one instance of `source` (its numbers as given). */
  const running = (source: Doc<"encounterAdversaries">["source"], stats = { difficulty: 14, major: 9, severe: 17, hpMax: 7, stressMax: 2 }) =>
    w.t.run(async (ctx) => {
      const now = Date.now();
      const encounterId = await ctx.db.insert("encounters", { campaignId, name: "Den", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
      const instanceId = await ctx.db.insert("encounterAdversaries", {
        campaignId,
        encounterId,
        source,
        label: "Bear",
        order: 1,
        summoned: false,
        stats,
        hp: 0,
        stress: 0,
        defeated: false,
        conditions: [],
        tags: [],
        spotlights: 0,
        spotlightTurn: 1,
        updatedAt: now,
      });
      return { encounterId, instanceId };
    });
  const block = (instanceId: Id<"encounterAdversaries">) => w.t.run(async (ctx) => blockOf(ctx, (await ctx.db.get("encounterAdversaries", instanceId))!));
  return { w, gm, campaignId, bear, copy, row, running, block };
}

describe("homebrew adversaries: a copy keeps its working features", () => {
  allowWorldEmails();

  it("fromSrd copies the effect data and the resistance", () => {
    const { effects } = fromSrd(BEAR);
    expect(JSON.parse(effects!)).toEqual(JSON.parse(JSON.stringify(adversaryEffects("bear"))));
    const ghost = ADVERSARIES.find((a) => a.id === "skeleton-warrior")!;
    expect(fromSrd(ghost).resistance).toEqual({ physical: "resistant", magic: "none" });
    // The editor's check carries both through to `create`.
    expect(validateCustom(fromSrd(ghost))).toMatchObject({ resistance: { physical: "resistant", magic: "none" }, effects: fromSrd(ghost).effects });
  });

  it("a beside copy runs its effect data under hb-<key>, and featureAsk reads it", async () => {
    const { gm, campaignId, copy, row, running, block } = await world();
    const { customId } = await copy();
    expect(await row(customId)).toMatchObject({ key: "bear", mode: "beside", basedOn: "bear", version: 1, schemaVersion: 1 });
    const { instanceId } = await running({ kind: "custom", customId });
    const b = (await block(instanceId))!;
    expect(b.adversaryId).toBe("hb-bear");
    expect(b.effects.map((e) => e.feature)).toEqual(adversaryEffects("bear").map((e) => e.feature));
    expect(b.effects.every((e) => e.adversaryId === "hb-bear")).toBe(true);
    const ask = await gm.query(api.adversaryActions.featureAsk, { campaignId, instanceId, feature: "Bite" });
    expect(ask.automated).toBe(true);
  });

  it("a custom block's effect on a PC reads back under hb-<key>; the old custom:<id> key never matched", async () => {
    const { w, campaignId, row } = await world();
    const effects = JSON.stringify([
      {
        adversaryId: "hb-hexer",
        feature: "Hex",
        uses: [{ id: "main", activation: { kind: "action" }, needsSpotlight: true, steps: [{ kind: "effect", to: "targets", label: "Hexed", mods: [{ kind: "flag", flag: "cannotSpendHope" }] }] }],
      },
    ]);
    const now = Date.now();
    const id = await w.t.run(async (ctx) => {
      const rowId = await ctx.db.insert("customAdversaries", {
        ...validateCustom({ ...fromSrd(BEAR), name: "Hexer", effects: undefined, resistance: undefined }),
        campaignId,
        key: "hexer",
        mode: "beside",
        schemaVersion: 1,
        effects,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch("campaigns", campaignId, { homebrewCounts: { cards: 0, features: 0, items: 0, adversaries: 1 } });
      return rowId;
    });
    expect((await row(id)).key).toBe("hexer");
    const sheet = { effects: [{ id: "card:hb-hexer/Hex:1", text: "Hexed" }] } as unknown as Pick<CharacterSheet, "effects">;
    expect(ADVERSARY_SHEET_EFFECT.test(`card:custom:${id}/Hex:1`)).toBe(false);
    await w.t.run(async (ctx) => {
      const overlay = await contentOf(ctx, (await ctx.db.get("campaigns", campaignId))!);
      expect(sheetModsOn(sheet, overlay)).toEqual([{ kind: "flag", flag: "cannotSpendHope" }]);
    });
  });

  it("a block made with the switch off is a custom block as before: no key, no effects, custom:<id>", async () => {
    const { copy, row, running, block } = await world(false);
    const { customId } = await copy();
    const r = await row(customId);
    expect([r.key, r.mode, r.effects, r.version]).toEqual([undefined, undefined, undefined, undefined]);
    expect(await fail(copy("beside"))).toBe("FEATURE_OFF");
    const { instanceId } = await running({ kind: "custom", customId });
    expect(await block(instanceId)).toMatchObject({ adversaryId: `custom:${customId}`, effects: [] });
  });
});

describe("homebrew adversaries: a replacing copy is what the campaign gets", () => {
  allowWorldEmails();

  it("encounters, summons, Battle Points and Transform read the campaign's version of the slug", async () => {
    const { w, gm, campaignId, bear, copy, running, block } = await world();
    const { customId } = await copy("replace", { ...bear, name: "Dire Bear", hp: 9, attack: { ...bear.attack, name: "Maul" } });
    expect(await fail(copy("replace"))).toBe("HOMEBREW_REPLACED");

    const { encounterId } = await gm.mutation(api.encounters.create, { campaignId, name: "Den", idempotencyKey: key() });
    const { instanceIds } = await gm.mutation(api.encounters.addAdversary, { campaignId, encounterId, source: { kind: "srd", adversaryId: "bear" }, count: 1, summoned: true, idempotencyKey: key() });
    const view = (await gm.query(api.encounters.get, { campaignId, encounterId }))!;
    expect(view.instances.map((i) => [i.label, i.name, i.stats.hpMax, i.summoned])).toEqual([["Dire Bear", "Dire Bear", 9, true]]);
    // A homebrew block's own id is not an SRD source.
    expect(await fail(gm.mutation(api.encounters.addAdversary, { campaignId, encounterId, source: { kind: "srd", adversaryId: "hb-bear" }, count: 1, summoned: false, idempotencyKey: key() }))).toBe("ADVERSARY_UNKNOWN");

    const b = (await block(instanceIds[0]!))!;
    expect([b.adversaryId, b.attack.name, b.effects.length > 0]).toEqual(["bear", "Maul", true]);

    // Transform into the slug: the form is the campaign's version.
    await w.t.run(async (ctx) => {
      const overlay = await contentOf(ctx, (await ctx.db.get("campaigns", campaignId))!);
      const effects = formInstanceEffect([], "bear", "Transform", overlay);
      expect(effects[0]!.label).toBe("Form: Dire Bear");
      expect(instanceStatsOf({ effects, stats: { difficulty: 1, major: 1, severe: 2, hpMax: 1, stressMax: 0 } }, overlay).hpMax).toBe(9);
    });

    // Archived: the book's Bear comes back; an archived block leaves the pickers.
    await gm.mutation(api.customAdversaries.archive, { campaignId, customId, version: 1 });
    const { instanceId } = await running({ kind: "srd", adversaryId: "bear" });
    expect((await block(instanceId))!.attack.name).toBe(BEAR.attack.name);
    expect(await fail(gm.mutation(api.encounters.addAdversary, { campaignId, encounterId, source: { kind: "custom", customId }, count: 1, summoned: false, idempotencyKey: key() }))).toBe("ADVERSARY_UNKNOWN");
    expect(await fail(gm.mutation(api.customAdversaries.restore, { campaignId, customId, version: 1 }))).toBe("HOMEBREW_CHANGED");
    await gm.mutation(api.customAdversaries.restore, { campaignId, customId, version: 2 });
    expect((await block(instanceId))!.attack.name).toBe("Maul");
  });

  it("another campaign keeps the book's Bear", async () => {
    const { w, gm, bear, copy } = await world();
    await copy("replace", { ...bear, name: "Dire Bear" });
    const other = (await gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Other", idempotencyKey: key() })).campaignId;
    const { encounterId } = await gm.mutation(api.encounters.create, { campaignId: other, name: "Den", idempotencyKey: key() });
    await gm.mutation(api.encounters.addAdversary, { campaignId: other, encounterId, source: { kind: "srd", adversaryId: "bear" }, count: 1, summoned: false, idempotencyKey: key() });
    expect((await gm.query(api.encounters.get, { campaignId: other, encounterId }))!.instances[0]!.name).toBe("Bear");
    void w;
  });
});

describe("homebrew adversaries: edits (Q7 a)", () => {
  allowWorldEmails();

  it("an edit changes attack and features at once; updateNumbers refreshes the numbers and keeps the marks", async () => {
    const { w, gm, campaignId, copy, row, running, block } = await world();
    const { customId } = await copy();
    const { instanceId } = await running({ kind: "custom", customId });
    await w.t.run((ctx) => ctx.db.patch("encounterAdversaries", instanceId, { hp: 5, stress: 1 }));
    const before = (await row(customId)).features;

    await gm.mutation(api.customAdversaries.update, { campaignId, customId, version: 1, patch: { attack: { modifier: 2, name: "Maul", range: "Melee", damage: "2d8+3 phy" }, features: before.slice(1), hp: 4, difficulty: 16 } });
    const r = await row(customId);
    // Patched, not replaced: the homebrew fields are kept, the version moved and the old one is kept for Restore.
    expect(r).toMatchObject({ key: "bear", mode: "beside", version: 2, effects: fromSrd(BEAR).effects });
    expect(await w.t.run((ctx) => ctx.db.query("homebrewRevisions").collect())).toHaveLength(1);
    expect(await fail(gm.mutation(api.customAdversaries.update, { campaignId, customId, version: 1, patch: { hp: 3 } }))).toBe("HOMEBREW_CHANGED");

    const b = (await block(instanceId))!;
    expect([b.attack.name, b.features.map((f) => f.name)]).toEqual(["Maul", before.slice(1).map((f) => f.name)]);
    const stale = await w.t.run(async (ctx) => (await ctx.db.get("encounterAdversaries", instanceId))!);
    expect([stale.stats.hpMax, stale.stats.difficulty, stale.hp]).toEqual([7, 14, 5]);

    const updated = await gm.mutation(api.encounterTracking.updateNumbers, { campaignId, instanceId, idempotencyKey: key() });
    expect(updated).toEqual({ stats: { difficulty: 16, major: 9, severe: 17, hpMax: 4, stressMax: 2 }, hp: 4, stress: 1 });
  });

  it("updateNumbers on a replacing copy reads the slug's campaign version; refused outside a running encounter", async () => {
    const { w, gm, campaignId, bear, copy, running } = await world();
    await copy("replace", { ...bear, difficulty: 18 });
    const { instanceId, encounterId } = await running({ kind: "srd", adversaryId: "bear" });
    expect((await gm.mutation(api.encounterTracking.updateNumbers, { campaignId, instanceId, idempotencyKey: key() })).stats.difficulty).toBe(18);
    await w.t.run((ctx) => ctx.db.patch("encounters", encounterId, { status: "ended" }));
    expect(await fail(gm.mutation(api.encounterTracking.updateNumbers, { campaignId, instanceId, idempotencyKey: key() }))).toBe("ENCOUNTER_NOT_RUNNING");
  });

  it("checks effects text, keeps effects off a custom block made before homebrew, and refuses a mode switch on one", async () => {
    const { w, gm, campaignId, copy } = await world();
    const { customId } = await copy();
    expect(await fail(gm.mutation(api.customAdversaries.update, { campaignId, customId, patch: { effects: "[{}]" } }))).toBe("INVALID");
    expect(await fail(gm.mutation(api.customAdversaries.update, { campaignId, customId, patch: { effects: "not json" } }))).toBe("INVALID");
    await gm.mutation(api.customAdversaries.update, { campaignId, customId, patch: { effects: null } });
    expect((await w.t.run((ctx) => ctx.db.get("customAdversaries", customId)))!.effects).toBeUndefined();
    const legacy = await w.t.run((ctx) =>
      ctx.db.insert("customAdversaries", { ...validateCustom({ ...fromSrd(BEAR), effects: undefined, resistance: undefined }), campaignId, createdAt: 1, updatedAt: 1 }),
    );
    expect(await fail(gm.mutation(api.customAdversaries.update, { campaignId, customId: legacy, patch: { effects: fromSrd(BEAR).effects! } }))).toBe("INVALID");
    expect(await fail(gm.mutation(api.customAdversaries.setMode, { campaignId, customId: legacy, version: 1, mode: "replace" }))).toBe("INVALID");
    expect(await fail(gm.mutation(api.customAdversaries.setMode, { campaignId, customId, version: 2, mode: "replace" }))).toBe("ok");
  });
});
