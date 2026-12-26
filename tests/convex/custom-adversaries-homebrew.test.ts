// Plan homebrew HB16 on the server: a custom block's attack modifier may be dice and a countdown its printed label (user
// decision 2026-12-26, widened only): a copy of a book adversary keeps both, its attack rolls the dice and Start builds the
// countdown; anything else is refused before it is stored. A block made before homebrew becomes a homebrew one with
// `makeHomebrew`. A player reads none of it. docs/tasks/TASK-HB16.md.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { blockOf } from "../../convex/lib/adversaryFeatures";
import { fromSrd, validateCustom } from "../../src/lib/adversaries/custom";
import { ADVERSARIES } from "../../src/lib/srd/adversaries";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { errorCode, key } from "./helpers";

const copyOf = (id: string) => fromSrd(ADVERSARIES.find((a) => a.id === id)!);
const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));
/** An adversary whose feature prints a looping countdown. */
const LOOPING = ADVERSARIES.find((a) => a.features.some((f) => f.countdown === "Countdown (Loop 1d6)"))!;

async function world() {
  const w = await buildWorld();
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
  const { campaignId } = w;
  const gm = w.as("gm");
  const create = ({ basedOn, ...adversary }: ReturnType<typeof fromSrd>) => gm.mutation(api.customAdversaries.create, { campaignId, adversary, basedOn, idempotencyKey: key() });
  const row = (id: Id<"customAdversaries">) => w.t.run(async (ctx) => (await ctx.db.get("customAdversaries", id))!);
  const setSwitch = (mode: "off" | "everyone") => w.t.run(async (ctx) => ctx.db.patch("featureSwitches", (await ctx.db.query("featureSwitches").first())!._id, { mode }));
  /** A block as it was stored before homebrew: no key, no mode, numbers only. */
  const legacy = (name = "Old Bear") =>
    w.t.run((ctx) => ctx.db.insert("customAdversaries", { ...validateCustom({ ...copyOf("bear"), name, effects: undefined, resistance: undefined }), campaignId, basedOn: "bear", createdAt: 1, updatedAt: 1 }));
  const running = async (customId: Id<"customAdversaries">) => {
    const { encounterId } = await gm.mutation(api.encounters.create, { campaignId, name: "Den", idempotencyKey: key() });
    const { instanceIds } = await gm.mutation(api.encounters.addAdversary, { campaignId, encounterId, source: { kind: "custom", customId }, count: 1, summoned: false, idempotencyKey: key() });
    await gm.mutation(api.encounters.start, { campaignId, encounterId });
    return instanceIds[0]!;
  };
  return { w, gm, campaignId, create, row, setSwitch, legacy, running };
}

describe("dice attack modifiers and countdown labels", () => {
  allowWorldEmails();

  it("a copy keeps the book's +2d4, and its attack rolls d20 + 2d4", async () => {
    const { w, gm, campaignId, create, row, running } = await world();
    const { customId } = await create(copyOf("outer-realms-abomination"));
    expect((await row(customId)).attack).toMatchObject({ modifier: "+2d4", name: "Massive Pseudopod" });
    const instanceId = await running(customId);
    const block = await w.t.run(async (ctx) => (await blockOf(ctx, (await ctx.db.get("encounterAdversaries", instanceId))!))!);
    expect(block.attack.modifier).toBe("+2d4");

    const send = (spendFear?: number) =>
      gm.mutation(api.adversaryActions.attack, { campaignId, instanceId, targets: [w.characterA], ...(spendFear === undefined ? {} : { spendFear }), idempotencyKey: key() });
    let result = await send();
    if (result.status === "confirmFear") result = await send(result.fear);
    if (result.status !== "resolved") throw new Error("The attack did not resolve.");
    const { dice, modifier, total } = result.roll!;
    const d20 = dice.find((d) => d.sides === 20)!.value;
    // The bonus is 2d4: 2 to 8, whether the record lists its dice or folds them into the modifier.
    expect(total - d20).toBeGreaterThanOrEqual(2);
    expect(total - d20).toBeLessThanOrEqual(8);
    expect(Number.isInteger(modifier)).toBe(true);
  });

  it("a copy keeps a looping countdown, and Start builds it from the label", async () => {
    const { w, gm, campaignId, create, row, running } = await world();
    const { customId } = await create(fromSrd(LOOPING));
    const feature = (await row(customId)).features.find((f) => f.countdown === "Countdown (Loop 1d6)")!;
    expect(feature.text).toBe(LOOPING.features.find((f) => f.name === feature.name)!.text);
    const instanceId = await running(customId);
    const started = await gm.mutation(api.adversaryActions.startCountdown, { campaignId, instanceId, feature: feature.name, label: "Countdown (Loop 1d6)", idempotencyKey: key() });
    expect(started.startingValue).toBeGreaterThanOrEqual(1);
    expect(started.startingValue).toBeLessThanOrEqual(6);
    expect(await w.t.run((ctx) => ctx.db.get("countdowns", started.countdownId))).toMatchObject({ repeat: "loop" });
  });

  it("refuses dice the server should not roll, on create and on update, and stores nothing", async () => {
    const { gm, campaignId, create, row } = await world();
    const bear = copyOf("bear");
    const { customId } = await create(bear);
    const before = await row(customId);
    const update = (patch: Record<string, unknown>) => gm.mutation(api.customAdversaries.update, { campaignId, customId, patch });
    for (const modifier of ["99999999d6", "11d6", "2d7", "-2d4", "2d4+1", "", "lots", 21]) {
      const attack = { ...bear.attack, modifier };
      expect([modifier, await fail(create({ ...bear, attack }))]).toEqual([modifier, "ENCOUNTER_RULE"]);
      expect([modifier, await fail(update({ attack }))]).toEqual([modifier, "ENCOUNTER_RULE"]);
    }
    for (const countdown of ["Countdown (99999999d6)", "Countdown (Loop 0)", "Soon", "", 101]) {
      expect([countdown, await fail(update({ features: [{ ...bear.features[0]!, countdown }] }))]).toEqual([countdown, "ENCOUNTER_RULE"]);
    }
    expect(await row(customId)).toEqual(before);
    // Written as the roller and the stat block read them; numbers stay numbers.
    await update({ attack: { ...bear.attack, modifier: "2D4" }, features: [{ ...bear.features[0]!, countdown: "Countdown (6)" }] });
    const after = await row(customId);
    expect([after.attack.modifier, after.features[0]!.countdown]).toEqual(["+2d4", 6]);
  });
});

describe("a copy with an edited on-hit condition", () => {
  allowWorldEmails();

  it("runs in a fight: its Bite gives the new condition, not the book's", async () => {
    const { w, gm, campaignId, create, running } = await world();
    const bear = copyOf("bear");
    const effects = bear.effects!.replace('"condition":"restrained"', '"condition":"vulnerable"');
    expect(effects).not.toBe(bear.effects);
    // +20 always meets the Evasion of a level 1 character.
    const { customId } = await create({ ...bear, name: "Dire Bear", effects, attack: { ...bear.attack, modifier: 20 } });
    const instanceId = await running(customId);
    const send = (spendFear?: number) =>
      gm.mutation(api.adversaryActions.useFeature, { campaignId, instanceId, feature: "Bite", targets: [w.characterA], ...(spendFear === undefined ? {} : { spendFear }), idempotencyKey: key() });
    let result = await send();
    if (result.status === "confirmFear") result = await send(result.fear);
    if (result.status !== "resolved") throw new Error("Bite did not resolve.");
    expect(result.targets[0]!.hit).toBe(true);
    const requestId = result.targets[0]!.requestId;
    if (requestId) await gm.mutation(api.adversaryActions.resolve, { campaignId, requestId, idempotencyKey: key() });
    const { conditions } = (await gm.query(api.charactersReads.get, { characterId: w.characterA }))!.sheet;
    expect(conditions).toContain("vulnerable");
    expect(conditions).not.toContain("restrained");
  });
});

describe("makeHomebrew", () => {
  allowWorldEmails();

  it("turns a block made before homebrew into one: then it holds effects, replaces its original and is archived", async () => {
    const { w, gm, campaignId, create, row, legacy } = await world();
    await create({ ...copyOf("bear"), name: "Old Bear" });
    const customId = await legacy();
    const before = await row(customId);
    const effects = copyOf("bear").effects!;
    expect(await fail(gm.mutation(api.customAdversaries.update, { campaignId, customId, patch: { effects } }))).toBe("INVALID");

    expect(await gm.mutation(api.customAdversaries.makeHomebrew, { campaignId, customId })).toEqual({ version: 1 });
    const { updatedAt, ...after } = await row(customId);
    const { updatedAt: _then, ...printed } = before;
    void updatedAt;
    void _then;
    // Its printed fields are untouched, and its key is free although another block has the same name.
    expect(after).toEqual({ ...printed, key: "old-bear-2", mode: "beside", schemaVersion: 1, version: 1 });
    const count = () => w.t.run(async (ctx) => (await ctx.db.get("campaigns", campaignId))!.homebrewCounts?.adversaries);
    expect(await count()).toBe(2);
    // Again: nothing happens.
    expect(await gm.mutation(api.customAdversaries.makeHomebrew, { campaignId, customId })).toEqual({ version: 1 });
    expect(await count()).toBe(2);

    await gm.mutation(api.customAdversaries.update, { campaignId, customId, version: 1, patch: { effects } });
    expect(await gm.mutation(api.customAdversaries.setMode, { campaignId, customId, version: 2, mode: "replace" })).toEqual({ version: 3 });
    expect(await gm.mutation(api.customAdversaries.archive, { campaignId, customId, version: 3 })).toEqual({ version: 4 });
    // Deleting it gives its place back.
    await gm.mutation(api.customAdversaries.remove, { campaignId, customId });
    expect(await count()).toBe(1);
  });

  it("is refused while homebrew is off, at the row cap, to a player and across campaigns", async () => {
    const { w, gm, campaignId, setSwitch, legacy } = await world();
    const customId = await legacy();
    const make = (client = gm, target = campaignId) => client.mutation(api.customAdversaries.makeHomebrew, { campaignId: target, customId });
    await setSwitch("off");
    expect(await fail(make())).toBe("FEATURE_OFF");
    await setSwitch("everyone");
    await w.t.run((ctx) => ctx.db.patch("campaigns", campaignId, { homebrewCounts: { cards: 0, features: 0, items: 0, adversaries: 100 } }));
    expect(await fail(make())).toBe("HOMEBREW_LIMIT");
    expect(await fail(make(w.as("player")))).toBe("FORBIDDEN");
    const other = (await gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Other", idempotencyKey: key() })).campaignId;
    expect(await fail(make(gm, other))).toBe("NOT_FOUND");
  });
});

describe("hidden information", () => {
  allowWorldEmails();

  it("a player's homebrew, campaign and token reads never name a homebrew adversary", async () => {
    const { w, gm, campaignId, create, running } = await world();
    const secret = "Zzyx the Unseen";
    const { customId } = await create({ ...copyOf("bear"), name: secret });
    await gm.mutation(api.customAdversaries.setMode, { campaignId, customId, version: 1, mode: "replace" });
    await running(customId);
    const player = w.as("player");
    const reads = JSON.stringify([await player.query(api.homebrew.content, { campaignId }), await player.query(api.campaigns.get, { campaignId }), await player.query(api.campaigns.list, {})]);
    expect(reads).not.toContain("Zzyx");
    expect(reads).not.toContain("zzyx");
    expect(await fail(player.query(api.customAdversaries.list, { campaignId }))).toBe("FORBIDDEN");
    expect(await fail(player.query(api.homebrew.library, { campaignId }))).toBe("FORBIDDEN");
  });
});
