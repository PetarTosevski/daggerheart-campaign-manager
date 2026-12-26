// Plan homebrew HB12b (Q1 a): a feature the GM gives can take the place of one the character has. While Quick Feet is
// held in place of Nimble (CB p.70: "Gain a permanent +1 bonus to your Evasion at character creation"), Nimble is not:
// its Evasion bonus is gone from every derived number, it is not in the drawer, and it is back once Quick Feet is taken
// back (or either write is undone). Refused: a feature the character does not have, a Hope feature, one that runs on
// built-in code or is already added into the sheet, and a second given feature for the same place. With the `homebrew`
// switch off the character has the book's feature again. docs/tasks/TASK-HB12b.md.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { pcCombatant } from "../../convex/lib/cardRunner";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { ownedHere } from "../../convex/lib/featureOwned";
import { featureScope } from "../../convex/lib/featureScope";
import { contentOf } from "../../convex/lib/homebrew";
import { derivedDefense } from "../../src/lib/domain/characters/derived";
import { BUILT_IN_FEATURES } from "../../src/lib/domain/class-features/built-in";
import { owned, READ_OUTSIDE_OWNED, replaceableFeatures } from "../../src/lib/domain/feature-effects/owned";
import { homebrewFeatureId } from "../../src/lib/homebrew/ids";
import { NO_HOMEBREW } from "../../src/lib/homebrew/overlay";
import { FEATURE_CLASSIFICATION } from "../../src/lib/srd/feature-effects/classification";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { errorCode, key } from "./helpers";

const NIMBLE = "ancestry:simiah:nimble";
const CLIMBER = "ancestry:simiah:natural-climber";
const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

async function world() {
  const w = await buildWorld();
  const { campaignId, characterA } = w;
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
  const gm = w.as("gm");
  const sheetOf = (id: Id<"characters"> = characterA) => w.t.run(async (ctx) => readSheet((await ctx.db.get("characters", id))!.sheet));
  const edit = (patch: Partial<CharacterSheet>) =>
    w.t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", characterA))!.sheet);
      await saveSheet(ctx, characterA, { ...s, ...patch } as CharacterSheet);
    });
  /** The held feature ids and the Evasion the server derives with the campaign's homebrew. */
  const derived = () =>
    w.t.run(async (ctx) => {
      const campaign = (await ctx.db.get("campaigns", campaignId))!;
      const sheet = readSheet((await ctx.db.get("characters", characterA))!.sheet);
      const overlay = await contentOf(ctx, campaign);
      return { ids: ownedHere(sheet, campaign, overlay).map((f) => f.featureId), evasion: derivedDefense(sheet, [], featureScope(campaign, overlay)).evasion };
    });
  const make = async (name: string) => {
    const { entryId, key: k } = await gm.mutation(api.homebrewFeatures.createNew, { campaignId, source: "ancestry", name, text: `${name}: homebrew words.`, idempotencyKey: key() });
    return { entryId, featureId: homebrewFeatureId("ancestry", k) };
  };
  const give = (featureId: string, replaces?: string) =>
    gm.mutation(api.homebrewFeatures.give, { campaignId, characterId: characterA, featureId, ...(replaces === undefined ? {} : { replaces }), idempotencyKey: key() });
  const take = (featureId: string) => gm.mutation(api.homebrewFeatures.take, { campaignId, characterId: characterA, featureId, idempotencyKey: key() });
  const logRow = async (summary: string) =>
    (await w.t.run((ctx) => ctx.db.query("actionLog").withIndex("by_campaign_at", (q) => q.eq("campaignId", campaignId)).collect())).find((r) => r.summary === summary)!;
  await edit({ ancestry: { kind: "single", id: "simiah" } });
  return { w, gm, player: w.as("player"), campaignId, sheetOf, edit, derived, make, give, take, logRow };
}

describe("a given feature takes the place of one the character has", () => {
  allowWorldEmails();

  it("replacing Nimble removes its Evasion bonus while held, and taking the feature back restores it", async () => {
    const a = await world();
    const before = await a.derived();
    expect(before.ids).toContain(NIMBLE);
    const { entryId, featureId } = await a.make("Quick Feet");

    await a.give(featureId, NIMBLE);
    expect(await a.sheetOf()).toMatchObject({ homebrewFeatures: [featureId], homebrewReplaces: [{ given: featureId, replaced: NIMBLE }] });
    const held = await a.derived();
    expect(held.evasion).toBe(before.evasion - 1);
    expect(held.ids).toContain(featureId);
    expect(held.ids).toContain(CLIMBER);
    expect(held.ids).not.toContain(NIMBLE);

    // The player's drawer and sheet read the same.
    const drawer = await a.player.query(api.combatFeaturesReads.drawer, { campaignId: a.campaignId, characterId: a.w.characterA });
    expect(drawer.features.some((f) => f.featureId === NIMBLE)).toBe(false);
    expect(drawer.features.some((f) => f.featureId === featureId)).toBe(true);
    const view = await a.player.query(api.charactersReads.get, { characterId: a.w.characterA });
    expect(view?.sheet.homebrewReplaces).toEqual([{ given: featureId, replaced: NIMBLE }]);

    // Archived, the character keeps it, so Nimble stays replaced.
    await a.gm.mutation(api.homebrewFeatures.archive, { campaignId: a.campaignId, entryId, version: 1 });
    expect((await a.derived()).ids).not.toContain(NIMBLE);

    await a.take(featureId);
    const sheet = await a.sheetOf();
    expect(sheet.homebrewFeatures).toBeUndefined();
    expect(sheet.homebrewReplaces).toBeUndefined();
    expect(await a.derived()).toEqual(before);
  });

  it("the give and the take are undoable, and the give's row names the replaced feature", async () => {
    const a = await world();
    const before = await a.derived();
    const { featureId } = await a.make("Quick Feet");
    await a.give(featureId, NIMBLE);
    const given = await a.logRow("Ash is given the homebrew feature Quick Feet in place of Nimble");
    expect(given).toMatchObject({ kind: "feature", undoable: true });
    await a.gm.mutation(api.actionLog.undo, { entryId: given._id, idempotencyKey: key() });
    expect(await a.derived()).toEqual(before);

    await a.give(featureId, NIMBLE);
    await a.take(featureId);
    const taken = await a.logRow("Ash no longer has the homebrew feature Quick Feet");
    await a.gm.mutation(api.actionLog.undo, { entryId: taken._id, idempotencyKey: key() });
    expect((await a.derived()).evasion).toBe(before.evasion - 1);
  });

  it("refuses a feature that is not there, a second one for the same place, and one already given beside", async () => {
    const a = await world();
    const { featureId: quick } = await a.make("Quick Feet");
    const { featureId: calm } = await a.make("Calm Mind");
    expect(await fail(a.give(quick, "ancestry:elf:celestial-trance"))).toBe("INVALID");
    expect(await fail(a.give(quick, "hope:warrior"))).toBe("INVALID");
    expect(await fail(a.give(quick, "class:warrior:combat-training"))).toBe("INVALID");
    expect(await fail(a.give(quick, quick))).toBe("INVALID");
    expect((await a.sheetOf()).homebrewFeatures).toBeUndefined();

    await a.give(quick, NIMBLE);
    // The same intent again changes nothing; Nimble's place is taken.
    await a.give(quick, NIMBLE);
    await a.give(quick);
    expect((await a.sheetOf()).homebrewReplaces).toHaveLength(1);
    expect(await fail(a.give(calm, NIMBLE))).toBe("INVALID");
    expect(await fail(a.give(calm, quick))).toBe("INVALID");
    // Given beside first: it can't silently start replacing.
    await a.give(calm);
    expect(await fail(a.give(calm, CLIMBER))).toBe("INVALID");
    // Taking one back leaves the other's pair.
    await a.take(calm);
    expect((await a.sheetOf()).homebrewReplaces).toEqual([{ given: quick, replaced: NIMBLE }]);
  });

  it("with the switch off a fight reads the book's feature again too, as the sheet does", async () => {
    const a = await world();
    const fight = () =>
      a.w.t.run(async (ctx) => {
        const campaign = (await ctx.db.get("campaigns", a.campaignId))!;
        return pcCombatant("a", readSheet((await ctx.db.get("characters", a.w.characterA))!.sheet), await contentOf(ctx, campaign)).evasion!;
      });
    const before = await fight();
    const { featureId } = await a.make("Quick Feet");
    await a.give(featureId, NIMBLE);
    expect(await fight()).toBe(before - 1);
    await a.w.t.run(async (ctx) => {
      const row = (await ctx.db.query("featureSwitches").collect()).find((r) => r.key === "homebrew")!;
      await ctx.db.patch("featureSwitches", row._id, { mode: "off" });
    });
    expect(await fight()).toBe(before);
    expect((await a.derived()).evasion).toBe(before);
  });

  it("with the switch off the character has the book's feature again", async () => {
    const a = await world();
    const before = await a.derived();
    const { featureId } = await a.make("Quick Feet");
    await a.give(featureId, NIMBLE);
    await a.w.t.run(async (ctx) => {
      for (const s of await ctx.db.query("featureSwitches").collect()) await ctx.db.patch("featureSwitches", s._id, { mode: "owner" });
    });
    expect(await a.derived()).toEqual(before);
  });
});

describe("owned() and replaceableFeatures()", () => {
  const simiah = { classId: "warrior", subclassId: "call-of-the-brave", subclassRank: "foundation", ancestry: { kind: "single", id: "simiah" }, communityId: "highborne", effects: [], classState: {}, level: 1 } as const;
  const pair = [{ given: "ancestry:homebrew:x", replaced: NIMBLE }];
  const ids = (sheet: object, scope?: Parameters<typeof owned>[1]) => owned(sheet as Parameters<typeof owned>[0], scope).map((f) => f.featureId);

  it("absent means nothing is replaced; a pair counts only while its given feature is on the sheet", () => {
    expect(ids(simiah)).toContain(NIMBLE);
    expect(ids({ ...simiah, homebrewReplaces: pair })).toContain(NIMBLE);
    // Without an overlay the pair is read as it stands (the phone); with one that lacks the feature, the original is back.
    expect(ids({ ...simiah, homebrewFeatures: ["ancestry:homebrew:x"], homebrewReplaces: pair })).not.toContain(NIMBLE);
    expect(ids({ ...simiah, homebrewFeatures: ["ancestry:homebrew:x"], homebrewReplaces: pair }, { overlay: NO_HOMEBREW })).toContain(NIMBLE);
  });

  it("offers no Hope feature and none that runs outside owned()", () => {
    const offered = replaceableFeatures(simiah as unknown as Parameters<typeof owned>[0]).map((f) => f.featureId);
    expect(offered).toEqual(expect.arrayContaining([NIMBLE, CLIMBER]));
    expect(offered.some((id) => id.startsWith("hope:") || BUILT_IN_FEATURES.has(id) || READ_OUTSIDE_OWNED.has(id))).toBe(false);
    for (const id of READ_OUTSIDE_OWNED) expect(FEATURE_CLASSIFICATION[id], id).toBeDefined();
  });
});
