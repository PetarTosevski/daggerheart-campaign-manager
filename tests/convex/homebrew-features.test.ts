// Plan homebrew HB12: class, subclass, ancestry and community features. A replacing copy changes every holder's numbers
// at once (an edited Nimble gives +2 Evasion); a beside or new feature is given to one character and taken back, each a
// GM intent with an undoable action-log row; upgrades from later subclass cards keep applying to a replaced feature; the
// 13 built-in features have editable steps (HB17); versions, modes, archive and restore; FEATURE_OFF with the switch off.
// Role checks: tests/convex/authz/homebrew-features.entries.ts. docs/tasks/TASK-HB12.md.
import { describe, expect, it } from "vitest";

import { BUILT_IN_FEATURES } from "../../src/components/homebrew/features/built-in";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { featureScope } from "../../convex/lib/featureScope";
import { ownedHere } from "../../convex/lib/featureOwned";
import { contentOf } from "../../convex/lib/homebrew";
import { derivedDefense } from "../../src/lib/domain/characters/derived";
import { featureHashCollision } from "../../src/lib/domain/feature-effects/passives";
import { holdingsFor, owned } from "../../src/lib/domain/feature-effects/owned";
import { applyUpgrades } from "../../src/lib/domain/feature-effects/upgrades";
import { homebrewFeatureId } from "../../src/lib/homebrew/ids";
import { NO_HOMEBREW } from "../../src/lib/homebrew/overlay";
import { resolveFeature } from "../../src/lib/homebrew/resolve/feature";
import { resolveFeatureEffect } from "../../src/lib/homebrew/resolve/feature-effect";
import { featureEffect } from "../../src/lib/srd/feature-effects/index";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { characterDraft } from "../fixtures/characters";
import { errorCode, key } from "./helpers";

const NIMBLE = "ancestry:simiah:nimble";
const GIFTED = "subclass:troubadour:gifted-performer";
const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

/** Nimble's effect with its Evasion bonus changed from +1 to `delta`. */
function nimbleEffects(delta: number): string {
  const effect = structuredClone(featureEffect(NIMBLE)!) as unknown as { uses: { mods: { delta: { value: number } }[] }[] };
  expect(effect.uses[0]!.mods[0]!.delta).toEqual({ kind: "fixed", value: 1 });
  effect.uses[0]!.mods[0]!.delta.value = delta;
  return JSON.stringify(effect);
}

async function world() {
  const w = await buildWorld();
  await switchOn(w);
  const gm = w.as("gm");
  const { campaignId } = w;
  const row = (entryId: Id<"homebrewFeatures">) => w.t.run(async (ctx) => (await ctx.db.get("homebrewFeatures", entryId))!);
  const sheetOf = (id: Id<"characters">) => w.t.run(async (ctx) => readSheet((await ctx.db.get("characters", id))!.sheet));
  /** The sheet's held features and Evasion as the server derives them with the campaign's homebrew. */
  const derived = (id: Id<"characters">) =>
    w.t.run(async (ctx) => {
      const campaign = (await ctx.db.get("campaigns", campaignId))!;
      const sheet = readSheet((await ctx.db.get("characters", id))!.sheet);
      const overlay = await contentOf(ctx, campaign);
      return { held: ownedHere(sheet, campaign, overlay), evasion: derivedDefense(sheet, [], featureScope(campaign, overlay)).evasion };
    });
  const setSheet = (id: Id<"characters">, patch: Partial<CharacterSheet>) =>
    w.t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", id))!.sheet);
      await saveSheet(ctx, id, { ...s, ...patch } as CharacterSheet);
    });
  return { w, gm, campaignId, row, sheetOf, derived, setSheet };
}

describe("homebrewFeatures", () => {
  allowWorldEmails();

  it("a replacing copy of Nimble with +2 changes the holder's Evasion at once; another campaign keeps the book", async () => {
    const { w, gm, campaignId, row, derived, setSheet } = await world();
    await setSheet(w.characterA, { ancestry: { kind: "single", id: "simiah" } });
    const before = await derived(w.characterA);
    expect(before.held.some((f) => f.featureId === NIMBLE && f.homebrew === undefined)).toBe(true);

    const { entryId } = await gm.mutation(api.homebrewFeatures.create, { campaignId, basedOn: NIMBLE, mode: "replace", idempotencyKey: key() });
    expect(await row(entryId)).toMatchObject({ mode: "replace", basedOn: NIMBLE, source: "ancestry", name: "Nimble", version: 1 });
    await gm.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 1, change: { field: "effects", value: nimbleEffects(2) } });
    await gm.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 2, change: { field: "text", value: "Gain a permanent +2 bonus to your Evasion." } });

    const after = await derived(w.characterA);
    expect(after.evasion).toBe(before.evasion + 1);
    const nimble = after.held.find((f) => f.featureId === NIMBLE)!;
    expect(nimble).toMatchObject({ text: "Gain a permanent +2 bonus to your Evasion.", homebrew: { mode: "replace", version: 3 } });

    // The holders list names Ash (holds the original), not as given.
    expect(await gm.query(api.homebrewFeatures.holders, { campaignId, entryId })).toEqual([{ characterId: w.characterA, name: "Ash", given: false }]);

    // Archived: the book's +1 comes back.
    await gm.mutation(api.homebrewFeatures.archive, { campaignId, entryId, version: 3 });
    expect((await derived(w.characterA)).evasion).toBe(before.evasion);

    // Another campaign never sees the copy.
    await gm.mutation(api.homebrewFeatures.restore, { campaignId, entryId, version: 4 });
    const { campaignId: otherId } = await gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Other", idempotencyKey: key() });
    const text = await w.t.run(async (ctx) => resolveFeature(await contentOf(ctx, (await ctx.db.get("campaigns", otherId))!), NIMBLE)?.text);
    expect(text).toBe(resolveFeature(NO_HOMEBREW, NIMBLE)!.text);
  });

  it("a new feature is given to one character (sheet and held features only) and taken back; both undo", async () => {
    const { w, gm, campaignId, row, sheetOf, derived } = await world();
    const { entryId, key: k } = await gm.mutation(api.homebrewFeatures.createNew, {
      campaignId,
      source: "community",
      name: "Tide Reader",
      text: "You always know when the tide turns.",
      idempotencyKey: key(),
    });
    expect(await row(entryId)).toMatchObject({ mode: "beside", source: "community", key: "tide-reader" });
    const featureId = homebrewFeatureId("community", k);
    expect(featureHashCollision(featureId)).toBeNull();

    await gm.mutation(api.homebrewFeatures.give, { campaignId, featureId, characterId: w.characterA, idempotencyKey: key() });
    expect((await sheetOf(w.characterA)).homebrewFeatures).toEqual([featureId]);
    expect((await sheetOf(w.characterB)).homebrewFeatures ?? []).toEqual([]);
    const held = (await derived(w.characterA)).held.find((f) => f.featureId === featureId);
    expect(held).toMatchObject({ name: "Tide Reader", source: "community", usage: "outOfCombat", homebrew: { mode: "beside" } });
    expect((await derived(w.characterB)).held.some((f) => f.featureId === featureId)).toBe(false);
    expect(await gm.query(api.homebrewFeatures.holders, { campaignId, entryId })).toEqual([{ characterId: w.characterA, name: "Ash", given: true }]);

    // The give is an undoable public row with the sheet before.
    const rows = await w.t.run((ctx) => ctx.db.query("actionLog").withIndex("by_campaign_at", (q) => q.eq("campaignId", campaignId)).collect());
    const given = rows.find((r) => r.summary === "Ash is given the homebrew feature Tide Reader")!;
    expect(given).toMatchObject({ kind: "feature", visibility: "public", undoable: true, characterId: w.characterA });
    await gm.mutation(api.actionLog.undo, { entryId: given._id, idempotencyKey: key() });
    expect((await sheetOf(w.characterA)).homebrewFeatures ?? []).toEqual([]);

    // Given again, then taken back (also undoable).
    await gm.mutation(api.homebrewFeatures.give, { campaignId, featureId, characterId: w.characterA, idempotencyKey: key() });
    await gm.mutation(api.homebrewFeatures.take, { campaignId, characterId: w.characterA, featureId, idempotencyKey: key() });
    expect((await sheetOf(w.characterA)).homebrewFeatures ?? []).toEqual([]);
    const taken = (await w.t.run((ctx) => ctx.db.query("actionLog").withIndex("by_campaign_at", (q) => q.eq("campaignId", campaignId)).collect())).find(
      (r) => r.summary === "Ash no longer has the homebrew feature Tide Reader",
    )!;
    expect(taken.undoable).toBe(true);
    await gm.mutation(api.actionLog.undo, { entryId: taken._id, idempotencyKey: key() });
    expect((await sheetOf(w.characterA)).homebrewFeatures).toEqual([featureId]);

    // Taking back one the sheet does not hold changes nothing.
    await gm.mutation(api.homebrewFeatures.take, { campaignId, characterId: w.characterB, featureId, idempotencyKey: key() });
    expect((await sheetOf(w.characterB)).homebrewFeatures ?? []).toEqual([]);
  });

  it("give refuses a replacing copy, an archived feature and another campaign's character", async () => {
    const { w, gm, campaignId } = await world();
    await gm.mutation(api.homebrewFeatures.create, { campaignId, basedOn: NIMBLE, mode: "replace", idempotencyKey: key() });
    const give = (featureId: string, characterId: Id<"characters">) => gm.mutation(api.homebrewFeatures.give, { campaignId, featureId, characterId, idempotencyKey: key() });
    expect(await fail(give(homebrewFeatureId("ancestry", "nimble"), w.characterA))).toBe("INVALID");
    expect(await fail(give("ancestry:homebrew:nobody", w.characterA))).toBe("HOMEBREW_UNKNOWN");
    expect(await fail(give(NIMBLE, w.characterA))).toBe("HOMEBREW_UNKNOWN");
    const { entryId: beside, key: besideKey } = await gm.mutation(api.homebrewFeatures.create, { campaignId, basedOn: NIMBLE, mode: "beside", idempotencyKey: key() });
    expect(besideKey).toBe("nimble-2");
    const besideId = homebrewFeatureId("ancestry", besideKey);
    await gm.mutation(api.homebrewFeatures.archive, { campaignId, entryId: beside, version: 1 });
    expect(await fail(give(besideId, w.characterA))).toBe("INVALID");
    await gm.mutation(api.homebrewFeatures.restore, { campaignId, entryId: beside, version: 2 });
    const { campaignId: otherId } = await gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Other", idempotencyKey: key() });
    const { characterId: stranger } = await gm.mutation(api.characters.create, { campaignId: otherId, draft: characterDraft("Cass"), idempotencyKey: key() });
    expect(await fail(give(besideId, stranger))).toBe("NOT_FOUND");
    // A beside copy given to Bryn is held beside the book's Nimble (Bryn is not a Simiah).
    await give(besideId, w.characterB);
    const sheet = readSheet((await w.t.run(async (ctx) => (await ctx.db.get("characters", w.characterB))!)).sheet);
    expect(sheet.homebrewFeatures).toEqual([besideId]);
  });

  it("upgrades from later subclass cards still apply to a replaced feature while the use they change exists", async () => {
    const { w, gm, campaignId } = await world();
    const { entryId } = await gm.mutation(api.homebrewFeatures.create, { campaignId, basedOn: GIFTED, mode: "replace", idempotencyKey: key() });
    await gm.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 1, change: { field: "name", value: "Gifted Busker" } });
    // holdingsFor / owned keep the replaced feature under its original id; Virtuoso's upgrade still applies.
    const out = await w.t.run(async (ctx) => {
      const overlay = await contentOf(ctx, (await ctx.db.get("campaigns", campaignId))!);
      const sheet = { ...readSheet((await ctx.db.get("characters", w.characterA))!.sheet), classId: "bard", subclassId: "troubadour", subclassRank: "mastery" as const };
      const held = owned(sheet, { overlay });
      const entry = resolveFeatureEffect(overlay, GIFTED)!;
      const upgraded = applyUpgrades(entry, holdingsFor(sheet, held));
      return {
        name: held.find((f) => f.featureId === GIFTED)?.name,
        upgrades: entry.upgrades,
        times: upgraded.uses.map((u) => (u.limit as { times?: number } | undefined)?.times),
      };
    });
    expect(out.name).toBe("Gifted Busker");
    expect(out.upgrades).toEqual(featureEffect(GIFTED)!.upgrades);
    expect(out.times.length).toBeGreaterThan(0);
    expect(out.times.every((t) => t === 2)).toBe(true);

    // An upgrade naming a use the copy removed is refused with its path.
    const broken = structuredClone(featureEffect(GIFTED)!) as unknown as { uses: unknown[]; upgrades: { useId?: string }[] };
    broken.upgrades[0]!.useId = "gone";
    expect(await fail(gm.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 2, change: { field: "effects", value: JSON.stringify(broken) } }))).toBe("INVALID");
  });

  it("the 13 built-in features: text and steps editable (HB17 switches the built-in part off)", async () => {
    const { gm, campaignId, row } = await world();
    expect(BUILT_IN_FEATURES.size).toBe(13);
    for (const id of BUILT_IN_FEATURES.keys()) expect(resolveFeature(NO_HOMEBREW, id), id).toBeDefined();
    const { entryId } = await gm.mutation(api.homebrewFeatures.create, { campaignId, basedOn: "class:bard:rally", mode: "replace", idempotencyKey: key() });
    await gm.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 1, change: { field: "text", value: "Rally, homebrew words." } });
    const effects = JSON.parse((await row(entryId)).effects!) as { uses: { name: string }[] };
    effects.uses[0]!.name = "Rally, homebrew";
    await gm.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 2, change: { field: "effects", value: JSON.stringify(effects) } });
    expect(await row(entryId)).toMatchObject({ version: 3 });
  });

  it("modes, Hope features, versions, archive, restore and FEATURE_OFF", async () => {
    const { w, gm, campaignId, row } = await world();
    // A Hope feature can only be replaced.
    expect(await fail(gm.mutation(api.homebrewFeatures.create, { campaignId, basedOn: "hope:warrior", mode: "beside", idempotencyKey: key() }))).toBe("INVALID");
    const { entryId: hope } = await gm.mutation(api.homebrewFeatures.create, { campaignId, basedOn: "hope:warrior", mode: "replace", idempotencyKey: key() });
    expect(await fail(gm.mutation(api.homebrewFeatures.setMode, { campaignId, entryId: hope, version: 1, mode: "beside" }))).toBe("INVALID");
    expect(await fail(gm.mutation(api.homebrewFeatures.create, { campaignId, basedOn: "hope:warrior", mode: "replace", idempotencyKey: key() }))).toBe("HOMEBREW_REPLACED");
    expect(await fail(gm.mutation(api.homebrewFeatures.create, { campaignId, basedOn: "no-such-feature", mode: "replace", idempotencyKey: key() }))).toBe("HOMEBREW_UNKNOWN");

    // From scratch: no original to replace; text and name ranges.
    expect(await fail(gm.mutation(api.homebrewFeatures.createNew, { campaignId, source: "class", name: " ", text: "x", idempotencyKey: key() }))).toBe("INVALID");
    const { entryId } = await gm.mutation(api.homebrewFeatures.createNew, { campaignId, source: "class", name: "Second Wind", text: "Breathe.", idempotencyKey: key() });
    expect(await fail(gm.mutation(api.homebrewFeatures.setMode, { campaignId, entryId, version: 1, mode: "replace" }))).toBe("INVALID");
    expect(await fail(gm.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 1, change: { field: "text", value: "x".repeat(4001) } }))).toBe("INVALID");

    // Versions and a stale write.
    await gm.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 1, change: { field: "text", value: "Breathe deeply." } });
    expect(await fail(gm.mutation(api.homebrewFeatures.update, { campaignId, entryId, version: 1, change: { field: "name", value: "Old" } }))).toBe("HOMEBREW_CHANGED");
    const revisions = await gm.query(api.homebrewFeatures.revisions, { campaignId, entryId });
    expect(revisions).toMatchObject([{ version: 1, text: "Breathe.", hasEffects: false }]);
    await gm.mutation(api.homebrewFeatures.restoreVersion, { campaignId, entryId, version: 2, revision: 1 });
    expect(await row(entryId)).toMatchObject({ text: "Breathe.", version: 3 });
    expect(await fail(gm.mutation(api.homebrewFeatures.restoreVersion, { campaignId, entryId, version: 3, revision: 99 }))).toBe("HOMEBREW_UNKNOWN");

    // The list shows each feature with its own id (a Hope feature has none).
    const list = await gm.query(api.homebrewFeatures.list, { campaignId });
    expect(list.enabled).toBe(true);
    expect(list.features.map((f) => f.featureId).sort()).toEqual([null, homebrewFeatureId("class", "second-wind")].sort());

    // Switch off: FEATURE_OFF for the writes; the list says so.
    await w.t.run(async (ctx) => {
      const sw = await ctx.db.query("featureSwitches").collect();
      for (const s of sw) await ctx.db.patch("featureSwitches", s._id, { mode: "owner" });
    });
    expect(await fail(gm.mutation(api.homebrewFeatures.createNew, { campaignId, source: "class", name: "Off", text: "Off.", idempotencyKey: key() }))).toBe("FEATURE_OFF");
    expect(await fail(gm.mutation(api.homebrewFeatures.give, { campaignId, featureId: homebrewFeatureId("class", "second-wind"), characterId: w.characterA, idempotencyKey: key() }))).toBe("FEATURE_OFF");
    expect((await gm.query(api.homebrewFeatures.list, { campaignId })).enabled).toBe(false);
  });
});
