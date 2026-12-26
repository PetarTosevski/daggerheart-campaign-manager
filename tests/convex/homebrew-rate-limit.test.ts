// Plan solid-website SW5 (bead dcm-jh6d.73.1): every homebrew and custom adversary write takes from the `homebrewEdit`
// bucket (120 per minute, bursts of 240, per user). Past it each write of each module is RATE_LIMITED, nobody else is,
// and it fills again; two writes a second (a GM tabbing through fields) never reach it. The clock is frozen, so the
// bucket fills only when a test moves it. Also here: deleting a homebrew adversary gives its place in the row cap back and
// takes its older versions with it. docs/tasks/TASK-SW5.md.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { fromSrd } from "../../src/lib/adversaries/custom";
import { ADVERSARIES } from "../../src/lib/srd/adversaries";
import { buildWorld } from "./authz/world";
import { errorCode, key } from "./helpers";

const BURST = 240;
const PER_SECOND = 2;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 25) });
});
afterEach(() => {
  vi.useRealTimers();
});

const code = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

/** A campaign with one entry of each module, made before the bucket is measured (it is full again when this returns). */
async function world() {
  const w = await buildWorld();
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
  const { campaignId, characterA: characterId } = w;
  const gm = w.as("gm");
  const { basedOn, ...adversary } = fromSrd(ADVERSARIES.find((a) => a.id === "bear")!);
  const card = (await gm.mutation(api.homebrewCards.create, { campaignId, basedOn: "cinder-grasp", mode: "replace", idempotencyKey: key() })).entryId;
  const feature = (await gm.mutation(api.homebrewFeatures.create, { campaignId, basedOn: "ancestry:simiah:nimble", mode: "replace", idempotencyKey: key() })).entryId;
  const item = (await gm.mutation(api.homebrewItems.create, { campaignId, kind: "armor", basedOn: "gambeson-armor", mode: "replace", idempotencyKey: key() })).entryId;
  const { customId } = await gm.mutation(api.customAdversaries.create, { campaignId, adversary, basedOn, mode: "beside", idempotencyKey: key() });
  vi.setSystemTime(Date.now() + 60_000);

  const change = (version: number) => ({ field: "name" as const, value: `Name ${version}` });
  const keyed = () => ({ campaignId, idempotencyKey: key() });
  /** Per module: one single-field edit based on `version` by `who`, and every write the module has. */
  const modules = {
    homebrewCards: {
      edit: (version: number, who = gm) => who.mutation(api.homebrewCards.update, { campaignId, entryId: card, version, change: change(version) }),
      writes: {
        create: () => gm.mutation(api.homebrewCards.create, { ...keyed(), basedOn: "bolt-beacon", mode: "beside" }),
        update: () => gm.mutation(api.homebrewCards.update, { campaignId, entryId: card, version: 1, change: change(1) }),
        setMode: () => gm.mutation(api.homebrewCards.setMode, { campaignId, entryId: card, version: 1, mode: "beside" }),
        archive: () => gm.mutation(api.homebrewCards.archive, { campaignId, entryId: card, version: 1 }),
        restore: () => gm.mutation(api.homebrewCards.restore, { campaignId, entryId: card, version: 1 }),
        createNew: () => gm.mutation(api.homebrewCards.createNew, { ...keyed(), name: "New", domain: "blade", level: 1, type: "ability", recallCost: 1, text: "Text." }),
        restoreVersion: () => gm.mutation(api.homebrewCards.restoreVersion, { campaignId, entryId: card, version: 2, revision: 1 }),
      },
    },
    homebrewFeatures: {
      edit: (version: number, who = gm) => who.mutation(api.homebrewFeatures.update, { campaignId, entryId: feature, version, change: change(version) }),
      writes: {
        create: () => gm.mutation(api.homebrewFeatures.create, { ...keyed(), basedOn: "class:bard:rally", mode: "beside" }),
        createNew: () => gm.mutation(api.homebrewFeatures.createNew, { ...keyed(), source: "community", name: "New", text: "Text." }),
        update: () => gm.mutation(api.homebrewFeatures.update, { campaignId, entryId: feature, version: 1, change: change(1) }),
        setMode: () => gm.mutation(api.homebrewFeatures.setMode, { campaignId, entryId: feature, version: 1, mode: "beside" }),
        archive: () => gm.mutation(api.homebrewFeatures.archive, { campaignId, entryId: feature, version: 1 }),
        restore: () => gm.mutation(api.homebrewFeatures.restore, { campaignId, entryId: feature, version: 1 }),
        restoreVersion: () => gm.mutation(api.homebrewFeatures.restoreVersion, { campaignId, entryId: feature, version: 2, revision: 1 }),
        give: () => gm.mutation(api.homebrewFeatures.give, { ...keyed(), characterId, featureId: "hb-new" }),
        take: () => gm.mutation(api.homebrewFeatures.take, { ...keyed(), characterId, featureId: "hb-new" }),
      },
    },
    homebrewItems: {
      edit: (version: number, who = gm) => who.mutation(api.homebrewItems.update, { campaignId, entryId: item, version, change: change(version) }),
      writes: {
        create: () => gm.mutation(api.homebrewItems.create, { ...keyed(), kind: "weapon", basedOn: "broadsword", mode: "beside" }),
        createNew: () => gm.mutation(api.homebrewItems.createNew, { ...keyed(), item: { kind: "loot", name: "New", lootKind: "item", text: "Text." } }),
        update: () => gm.mutation(api.homebrewItems.update, { campaignId, entryId: item, version: 1, change: change(1) }),
        setMode: () => gm.mutation(api.homebrewItems.setMode, { campaignId, entryId: item, version: 1, mode: "beside" }),
        archive: () => gm.mutation(api.homebrewItems.archive, { campaignId, entryId: item, version: 1 }),
        restore: () => gm.mutation(api.homebrewItems.restore, { campaignId, entryId: item, version: 1 }),
        restoreVersion: () => gm.mutation(api.homebrewItems.restoreVersion, { campaignId, entryId: item, version: 2, revision: 1 }),
      },
    },
    customAdversaries: {
      customId,
      edit: (version: number, who = gm) => who.mutation(api.customAdversaries.update, { campaignId, customId, version, patch: { name: `Name ${version}` } }),
      writes: {
        create: () => gm.mutation(api.customAdversaries.create, { ...keyed(), adversary, basedOn }),
        update: () => gm.mutation(api.customAdversaries.update, { campaignId, customId, patch: { name: "New" } }),
        setMode: () => gm.mutation(api.customAdversaries.setMode, { campaignId, customId, version: 1, mode: "beside" }),
        archive: () => gm.mutation(api.customAdversaries.archive, { campaignId, customId, version: 1 }),
        makeHomebrew: () => gm.mutation(api.customAdversaries.makeHomebrew, { campaignId, customId }),
        restore: () => gm.mutation(api.customAdversaries.restore, { campaignId, customId, version: 1 }),
        remove: () => gm.mutation(api.customAdversaries.remove, { campaignId, customId }),
      },
    },
  };
  return { w, modules, bear: { adversary, basedOn } };
}

const MODULES = ["homebrewCards", "homebrewFeatures", "homebrewItems", "customAdversaries"] as const;

// Hundreds of writes per test: slow on a loaded machine.
describe("homebrew writes are rate limited per user", { timeout: 120_000 }, () => {
  it.each(MODULES)("%s: a burst of 240 edits passes, then every write is RATE_LIMITED until the bucket fills", async (name) => {
    const { w, modules } = await world();
    const { edit, writes } = modules[name];
    for (let version = 1; version <= BURST; version++) expect(await code(edit(version))).toBe("ok");
    for (const [write, run] of Object.entries(writes)) expect([write, await code(run())]).toEqual([write, "RATE_LIMITED"]);
    // The bucket is the user's: the campaign's co-GM still writes, and nothing was changed by the refused ones.
    expect(await code(edit(BURST + 1, w.as("coGm")))).toBe("ok");
    // One second later the GM has two writes again.
    vi.setSystemTime(Date.now() + 1000);
    expect(await code(edit(BURST + 2))).toBe("ok");
    expect(await code(edit(BURST + 3))).toBe("ok");
    expect(await code(edit(BURST + 4))).toBe("RATE_LIMITED");
  });

  it("two edits a second for five minutes after a full burst never reach the limit", async () => {
    const { modules } = await world();
    const { edit } = modules.homebrewItems;
    let version = 1;
    for (; version < BURST; version++) expect(await code(edit(version))).toBe("ok");
    for (let second = 0; second < 300; second++) {
      vi.setSystemTime(Date.now() + 1000);
      for (let i = 0; i < PER_SECOND; i++) expect(await code(edit(version++))).toBe("ok");
    }
  });
});

describe("deleting a homebrew adversary", { timeout: 120_000 }, () => {
  const state = (w: Awaited<ReturnType<typeof world>>["w"], entryId: string) =>
    w.t.run(async (ctx) => ({
      count: (await ctx.db.get("campaigns", w.campaignId))!.homebrewCounts?.adversaries,
      revisions: (await ctx.db.query("homebrewRevisions").collect()).filter((r) => r.entryId === entryId).length,
    }));

  it("lowers the campaign's count and deletes its versions only; 101 create-and-delete rounds never reach the row cap", async () => {
    const { w, modules, bear } = await world();
    const { campaignId } = w;
    const gm = w.as("gm");
    const create = () => gm.mutation(api.customAdversaries.create, { campaignId, ...bear, mode: "beside", idempotencyKey: key() });
    const kept = await modules.customAdversaries.edit(1).then(() => modules.customAdversaries.customId);
    const { customId } = await create();
    for (let version = 1; version <= 12; version++) await gm.mutation(api.customAdversaries.update, { campaignId, customId, version, patch: { name: `Bear ${version}` } });
    expect(await state(w, customId)).toEqual({ count: 2, revisions: 10 });
    await gm.mutation(api.customAdversaries.remove, { campaignId, customId });
    expect(await state(w, customId)).toEqual({ count: 1, revisions: 0 });
    expect(await state(w, kept)).toEqual({ count: 1, revisions: 1 });

    for (let round = 0; round < 101; round++) {
      vi.setSystemTime(Date.now() + 1000);
      const next = await create();
      await gm.mutation(api.customAdversaries.remove, { campaignId, customId: next.customId });
    }
    expect((await state(w, kept)).count).toBe(1);
  });

  it("a block made while homebrew is off was never counted: deleting it leaves the count alone", async () => {
    const { w, bear } = await world();
    const { campaignId } = w;
    const gm = w.as("gm");
    const setMode = (mode: "off" | "everyone") =>
      w.t.run(async (ctx) => ctx.db.patch("featureSwitches", (await ctx.db.query("featureSwitches").first())!._id, { mode }));
    await setMode("off");
    const { customId } = await gm.mutation(api.customAdversaries.create, { campaignId, ...bear, idempotencyKey: key() });
    await setMode("everyone");
    await gm.mutation(api.customAdversaries.remove, { campaignId, customId });
    expect((await state(w, customId)).count).toBe(1);
  });
});
