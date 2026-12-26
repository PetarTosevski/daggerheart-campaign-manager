// Plan homebrew HB22: effects that trigger at the start of a session run by themselves in `sessions.start`: homebrew
// features, cards and items and the book's Unleash Chaos, on the active characters only, once each, after the class hooks
// and the built-in session features, in the start's undo group. A use with something to decide waits for its player and is
// named in the session log. House rules' Session-start effects on Manual posts a GM note per effect instead.
// Rows are seeded straight into the homebrew tables, as in homebrew-built-in.test.ts. docs/tasks/TASK-HB22.md.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { itemFeatureId } from "../../src/lib/domain/feature-effects/ids";
import { featureEffect } from "../../src/lib/srd/feature-effects";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { errorCode, key } from "./helpers";

const LUCK = "ancestry:halfling:luckbringer";
const n = (value: number) => ({ kind: "fixed", value });
const AT_START = { kind: "auto", trigger: { kind: "timing", at: "sessionStart" } };
const atStart = (steps: object[], over: object = {}) => ({ id: "main", name: "Dawn", activation: AT_START, steps, ...over });
const calm = (to: string, amount: object = n(1)) => ({ kind: "clear", to, track: "stress", amount });
const DELEGATE = { kind: "delegate", to: "self", feature: "luckbringer" };

async function world() {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const [a, b] = [w.characterA, w.characterB];
  await t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
  const gm = w.as("gm");
  const sheet = (id: Id<"characters">) => t.run(async (ctx) => readSheet((await ctx.db.get("characters", id))!.sheet));
  const edit = (id: Id<"characters">, patch: Partial<CharacterSheet>) =>
    t.run(async (ctx) => saveSheet(ctx, id, { ...readSheet((await ctx.db.get("characters", id))!.sheet), ...patch }));
  let rows = 0;
  const seed = (table: "homebrewFeatures" | "homebrewCards" | "homebrewItems", count: "features" | "cards" | "items", row: Record<string, unknown>) =>
    t.run(async (ctx) => {
      const effects = typeof row.effects === "string" || row.effects === undefined ? row.effects : JSON.stringify(row.effects);
      const id = await ctx.db.insert(table, { campaignId, key: `row-${++rows}`, mode: "beside", text: "Homebrew words.", schemaVersion: 1, version: 1, createdAt: 1, updatedAt: 1, ...row, effects } as never);
      const c = (await ctx.db.get("campaigns", campaignId))!;
      const counts = c.homebrewCounts ?? { cards: 0, features: 0, items: 0, adversaries: 0 };
      await ctx.db.patch("campaigns", campaignId, { homebrewCounts: { ...counts, [count]: counts[count] + 1 } });
      return id as string;
    });
  /** A replacing Luckbringer with these uses. */
  const luckbringer = (uses: object[]) => seed("homebrewFeatures", "features", { mode: "replace", basedOn: LUCK, source: "ancestry", name: "Bright Dawn", effects: { ...featureEffect(LUCK)!, uses } });
  /** A feature made from scratch, held by `id`. */
  const given = async (id: Id<"characters">, name: string, effects: object[] | string) => {
    await seed("homebrewFeatures", "features", { source: "class", name, key: name.toLowerCase(), effects: typeof effects === "string" ? effects : { uses: effects } });
    const featureId = `class:homebrew:${name.toLowerCase()}`;
    await edit(id, { homebrewFeatures: [...((await sheet(id)).homebrewFeatures ?? []), featureId] });
    return featureId;
  };
  const start = (idempotencyKey = key()) => gm.mutation(api.sessions.start, { campaignId, idempotencyKey });
  const end = () => gm.mutation(api.sessions.end, { campaignId, idempotencyKey: key() });
  const log = () => t.run(async (ctx) => (await ctx.db.query("sessionLog").collect()).map((r) => r.text));
  const actions = () => t.run((ctx) => ctx.db.query("actionLog").withIndex("by_campaign_at", (q) => q.eq("campaignId", campaignId)).collect());
  const manual = () => gm.mutation(api.ruleSettings.set, { campaignId, change: { key: "sessionStartEffects", value: "manual" } });
  await edit(a, { ancestry: { kind: "single", id: "halfling" }, hope: 0, stress: 3 });
  await edit(b, { ancestry: { kind: "single", id: "elf" }, hope: 0, stress: 3 });
  const names = { a: (await sheet(a)).name, b: (await sheet(b)).name };
  return { w, t, gm, campaignId, a, b, names, sheet, edit, seed, luckbringer, given, start, end, log, actions, manual };
}

/** A third character of player A's, active or not. */
async function third(x: Awaited<ReturnType<typeof world>>, status: "active" | "away" | "retired" | "dead") {
  return x.t.run(async (ctx) => {
    const { _id, _creationTime, ...row } = (await ctx.db.get("characters", x.a))!;
    void _id;
    void _creationTime;
    return ctx.db.insert("characters", { ...row, status, sheet: { ...row.sheet, name: `Third ${status}` } });
  });
}

describe("session-start effects (HB22)", () => {
  allowWorldEmails();

  it("a Luckbringer with its own steps clears a Stress on each active character and gives no built-in Hope", async () => {
    const x = await world();
    const others = await Promise.all((["away", "retired", "dead"] as const).map((s) => third(x, s)));
    await x.luckbringer([atStart([calm("selfAndAllies")])]);
    const started = await x.start();
    for (const id of [x.a, x.b]) expect(await x.sheet(id)).toMatchObject({ stress: 2, hope: 0 });
    // Away, retired and dead: Halflings with the same feature, who neither run it nor receive anything.
    for (const id of others) expect(await x.sheet(id)).toMatchObject({ stress: 3, hope: 0 });
    expect(started.features).toEqual([`${x.names.a}'s Bright Dawn: everyone clears 1 Stress`]);
    expect(await x.log()).toEqual(["Session started.", `${x.names.a}'s Bright Dawn: everyone clears 1 Stress.`]);
  });

  it("gives Luckbringer's Hope once: text-only copy, delegate beside new steps, two holders", async () => {
    const textOnly = await world();
    await textOnly.luckbringer([...featureEffect(LUCK)!.uses]);
    await textOnly.start();
    for (const id of [textOnly.a, textOnly.b]) expect(await textOnly.sheet(id)).toMatchObject({ hope: 1, stress: 3 });

    const both = await world();
    await both.luckbringer([atStart([DELEGATE, calm("selfAndAllies")])]);
    await both.edit(both.b, { ancestry: { kind: "single", id: "halfling" } });
    await both.start();
    // Two Halflings: each runs their own use once.
    for (const id of [both.a, both.b]) expect(await both.sheet(id)).toMatchObject({ hope: 2, stress: 1 });

    const single = await world();
    await single.luckbringer([atStart([DELEGATE, calm("selfAndAllies")])]);
    await single.start();
    for (const id of [single.a, single.b]) expect(await single.sheet(id)).toMatchObject({ hope: 1, stress: 2 });
  });

  it("rolls dice on the server and says the result; a card, items and Unleash Chaos run too", async () => {
    const x = await world();
    await x.given(x.b, "Embers", [atStart([calm("self", { kind: "dice", dice: { count: n(1), sides: 4 } })])]);
    await x.seed("homebrewCards", "cards", { key: "sunrise", name: "Sunrise", domain: "arcana", level: 1, type: "spell", recallCost: 0, effects: { cardId: "hb-sunrise", uses: [atStart([{ kind: "hope", to: "self", change: "gain", amount: n(2) }])] } });
    await x.seed("homebrewItems", "items", { key: "bell", kind: "loot", lootKind: "item", name: "Dawn Bell", effects: { featureId: itemFeatureId("hb-bell"), source: "class", owner: "hb-bell", uses: [atStart([{ kind: "inventory", to: "allies", op: "giveGold", amount: n(1) }])] } });
    const before = await x.sheet(x.a);
    const loadout = ["unleash-chaos", "hb-sunrise"];
    await x.edit(x.a, {
      ancestry: { kind: "single", id: "elf" },
      classId: "sorcerer",
      subclassId: "elemental-origin",
      traits: { ...before.traits, instinct: 2 },
      domainCards: { owned: loadout, loadout },
      inventory: [...before.inventory, { id: "bell", name: "Dawn Bell", ref: "hb-bell" }],
    });
    const gold = (await x.sheet(x.b)).gold.handfuls;
    await x.start();
    const [ash, bryn] = [await x.sheet(x.a), await x.sheet(x.b)];
    expect(ash.cardTokens).toEqual([{ cardId: "unleash-chaos", count: 2 }]);
    expect(ash.hope).toBe(2);
    expect(bryn.gold.handfuls).toBe(gold + 1);
    const lines = await x.log();
    expect(lines).toContain(`${x.names.a}'s Unleash Chaos: ${x.names.a} has 2 tokens on it.`);
    expect(lines).toContain(`${x.names.a}'s Sunrise: ${x.names.a} gains 2 Hope.`);
    expect(lines).toContain(`${x.names.a}'s Dawn Bell: ${x.names.b}: 1 handful of gold.`);
    const rolled = Number(/Embers: .*\(rolled d4: (\d)\)\.$/.exec(lines.find((l) => l.includes("Embers"))!)![1]);
    expect(bryn.stress).toBe(3 - Math.min(3, rolled));
  });

  it("a choice, several targets or a cost change nothing, are named, and the player can still use them", async () => {
    const x = await world();
    await x.edit(x.a, { ancestry: { kind: "single", id: "elf" }, hope: 1 });
    await third(x, "active");
    const gift = await x.given(x.a, "Gift", [
      atStart([{ kind: "choose", id: "gift", label: "Gift", options: [{ id: "calm", label: "Calm", steps: [calm("self")] }, { id: "hope", label: "Hope", steps: [{ kind: "hope", to: "self", change: "gain", amount: n(1) }] }] }]),
    ]);
    await x.given(x.a, "Bond", [atStart([calm("targets")], { targets: { side: "ally", range: "close", count: { kind: "one" } } })]);
    const price = await x.given(x.a, "Price", [atStart([calm("self")], { costs: [{ kind: "hope", amount: n(1) }] })]);
    const before = [await x.sheet(x.a), await x.sheet(x.b)];
    await x.start();
    expect([await x.sheet(x.a), await x.sheet(x.b)]).toEqual(before);
    const [, ...lines] = await x.log();
    expect(lines).toEqual([
      `${x.names.a}'s Gift waits for the player: it asks for a choice.`,
      `${x.names.a}'s Bond waits for the player: it needs a pick among several characters.`,
      `${x.names.a}'s Price waits for the player: it has a cost.`,
    ]);

    const player = x.w.as("player");
    const use = (featureId: string, choices: { id: string; value: string }[] = []) =>
      player.mutation(api.combatFeatures.useFeature, { campaignId: x.campaignId, characterId: x.a, featureId, useId: "main", targetTokenIds: [], choices, idempotencyKey: key() });
    expect((await use(gift)).status).toBe("needsChoice");
    expect((await use(gift, [{ id: "opt:gift", value: "calm" }])).status).toBe("resolved");
    expect((await use(price)).status).toBe("resolved");
    expect(await x.sheet(x.a)).toMatchObject({ stress: 1, hope: 0 });
  });

  it("an effect that runs by itself can't be used by hand: no Hope for the party from the book's Luckbringer, no tokens from Unleash Chaos", async () => {
    const x = await world();
    await x.edit(x.a, { domainCards: { owned: ["unleash-chaos"], loadout: ["unleash-chaos"] } });
    const player = x.w.as("player");
    const refused = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));
    expect(await refused(player.mutation(api.combatFeatures.useFeature, { campaignId: x.campaignId, characterId: x.a, featureId: LUCK, useId: "main", targetTokenIds: [], choices: [], idempotencyKey: key() }))).toBe("FEATURE_NOT_COMBAT");
    const { mapId } = await x.gm.mutation(api.combatMaps.create, { campaignId: x.campaignId, size: "medium", idempotencyKey: key() });
    await x.t.run((ctx) => ctx.db.insert("combatTokens", { campaignId: x.campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: x.a }, side: "pc", x: 5, y: 10, face: 0 }));
    expect(await refused(player.mutation(api.combatCards.useCard, { campaignId: x.campaignId, characterId: x.a, mapId, cardId: "unleash-chaos", spell: "session-start", targetTokenIds: [], choices: [], idempotencyKey: key() }))).toBe("CARD_NOT_COMBAT");
    expect([(await x.sheet(x.a)).hope, (await x.sheet(x.b)).hope]).toEqual([0, 0]);
  });

  it("a card with a cost waits too, and is still played from the hand", async () => {
    const x = await world();
    const card = "cinder-grasp";
    await x.seed("homebrewCards", "cards", { key: card, mode: "replace", basedOn: card, name: "Warm Hands", domain: "arcana", level: 1, type: "spell", recallCost: 0, effects: { cardId: card, uses: [atStart([calm("self")], { costs: [{ kind: "hope", amount: n(1) }] })] } });
    await x.edit(x.a, { ancestry: { kind: "single", id: "elf" }, hope: 1, domainCards: { owned: [card], loadout: [card] } });
    await x.start();
    expect(await x.sheet(x.a)).toMatchObject({ stress: 3, hope: 1 });
    expect(await x.log()).toContain(`${x.names.a}'s Warm Hands waits for the player: it has a cost.`);

    const { mapId } = await x.gm.mutation(api.combatMaps.create, { campaignId: x.campaignId, size: "medium", idempotencyKey: key() });
    await x.t.run((ctx) => ctx.db.insert("combatTokens", { campaignId: x.campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: x.a }, side: "pc", x: 5, y: 10, face: 0 }));
    const used = await x.w.as("player").mutation(api.combatCards.useCard, { campaignId: x.campaignId, characterId: x.a, mapId, cardId: card, spell: "main", targetTokenIds: [], choices: [], idempotencyKey: key() });
    expect(used.status).toBe("resolved");
    expect(await x.sheet(x.a)).toMatchObject({ stress: 2, hope: 0 });
  });

  it("runs after the class hooks and the built-in features, adds up, and stays within each sheet's limits", async () => {
    const x = await world();
    // Luckbringer's built-in Hope, then two effects: +1, +1 and -1 on the resulting Hope; more Stress cleared than marked.
    await x.given(x.a, "First", [atStart([{ kind: "hope", to: "selfAndAllies", change: "gain", amount: n(1) }])]);
    await x.given(x.b, "Second", [atStart([{ kind: "hope", to: "selfAndAllies", change: "gain", amount: n(1) }, calm("selfAndAllies", n(9))])]);
    await x.edit(x.b, { hope: 5 });
    await x.start();
    expect(await x.sheet(x.a)).toMatchObject({ hope: 3, stress: 0 });
    expect(await x.sheet(x.b)).toMatchObject({ hope: 6, stress: 0 });
    expect((await x.actions()).filter((r) => r.characterId === x.a)).toHaveLength(1);
  });

  it("undo restores every sheet and the Fear; a retry, a live session and a new session run it as they should", async () => {
    const x = await world();
    await x.luckbringer([atStart([calm("selfAndAllies"), { kind: "fear", to: "self", change: "gain", amount: n(2) }])]);
    const fear = () => x.t.run(async (ctx) => (await ctx.db.query("campaignState").withIndex("by_campaign", (q) => q.eq("campaignId", x.campaignId)).unique())!.fear);
    const [first, second] = [await x.sheet(x.a), await x.sheet(x.b)];
    const pool = await fear();
    const k = key();
    const started = await x.start(k);
    expect(await fear()).toBe(pool + 2);
    expect(await x.start(k)).toEqual(started);
    expect(await x.start()).toMatchObject({ alreadyStarted: true });
    expect((await x.sheet(x.a)).stress).toBe(2);
    expect(await fear()).toBe(pool + 2);

    const row = (await x.actions()).find((r) => r.summary === "Session started")!;
    await x.gm.mutation(api.actionLog.undo, { entryId: row._id, idempotencyKey: key() });
    expect([await x.sheet(x.a), await x.sheet(x.b)]).toEqual([first, second]);
    expect(await fear()).toBe(pool);

    // Starting the next session ends the live one first and runs the effect once more.
    const next = await x.gm.mutation(api.sessionRecords.create, { campaignId: x.campaignId, idempotencyKey: key() });
    const again = await x.gm.mutation(api.sessions.start, { campaignId: x.campaignId, sessionId: next.sessionId, idempotencyKey: key() });
    expect(again.ended).toBeDefined();
    expect((await x.sheet(x.a)).stress).toBe(2);
  });

  it("an unreadable, malformed or refused effect never blocks the start and is named", async () => {
    const x = await world();
    await x.edit(x.a, { ancestry: { kind: "single", id: "elf" }, hope: 1 });
    await x.given(x.a, "Torn", `{"uses":[{"activation":{"trigger":{"at":"sessionStart"}}`);
    await x.given(x.a, "Odd", [{ id: "main", name: "Odd", activation: AT_START, steps: [{ kind: "clear", to: "self", track: "stress", amount: { kind: "sum" } }] }]);
    await x.given(x.a, "Low", [atStart([calm("self")], { requires: [{ kind: "hopeAtMost", value: 0 }] })]);
    await x.given(x.a, "Fine", [atStart([calm("self")])]);
    await x.start();
    expect((await x.sheet(x.a)).stress).toBe(2);
    const lines = await x.log();
    expect(lines).toContain(`${x.names.a}'s Torn did not run: its effect could not be read.`);
    expect(lines).toContain(`${x.names.a}'s Odd did not run: its effect could not be run.`);
    expect(lines).toContain(`${x.names.a}'s Low did not run: its condition isn't met.`);
    expect(lines).toContain(`${x.names.a}'s Fine: ${x.names.a} clears 1 Stress.`);
  });

  it("a feature whose place a given one takes does not run", async () => {
    const x = await world();
    const old = await x.given(x.a, "Old", [atStart([calm("self")])]);
    const fresh = await x.given(x.a, "Fresh", [atStart([{ kind: "hope", to: "self", change: "gain", amount: n(2) }])]);
    await x.edit(x.a, { ancestry: { kind: "single", id: "elf" }, homebrewReplaces: [{ given: fresh, replaced: old }] });
    await x.start();
    expect(await x.sheet(x.a)).toMatchObject({ stress: 3, hope: 2 });
  });

  it("Manual changes no sheet, the built-in Hope included, and posts a GM-only note per effect", async () => {
    const x = await world();
    await x.given(x.b, "Embers", [atStart([calm("self")])]);
    const player = x.w.as("player");
    expect(await player.mutation(api.ruleSettings.set, { campaignId: x.campaignId, change: { key: "sessionStartEffects", value: "manual" } }).then(() => "ok", errorCode)).toBe("FORBIDDEN");
    expect((await x.gm.query(api.ruleSettings.get, { campaignId: x.campaignId })).modes.sessionStartEffects).toBe("book");
    await x.manual();
    await x.start();
    for (const id of [x.a, x.b]) expect(await x.sheet(id)).toMatchObject({ hope: 0, stress: 3 });
    const notes = (await x.actions()).filter((r) => r.kind === "rule");
    expect(notes.map((r) => [r.visibility, r.ruleId, r.characterId])).toEqual([
      ["gm", "sessionStartEffects", x.a],
      ["gm", "sessionStartEffects", x.b],
    ]);
    expect(notes[0]!.summary).toContain("Luckbringer: At the start of each session, everyone in your party gains a Hope.");
    expect(notes[1]!.summary).toBe(`Session start, ${x.names.b}'s Embers: Homebrew words.`);
    expect(await x.log()).toEqual(["Session started."]);
  });

  it("the shared log does not name the effect of a hand the players may not see; the GM's row does", async () => {
    const x = await world();
    await x.edit(x.a, { ancestry: { kind: "single", id: "elf" } });
    await x.given(x.a, "Secret", [atStart([calm("self")])]);
    await x.t.run((ctx) => ctx.db.patch("characters", x.a, { handHidden: true }));
    const started = await x.start();
    expect(await x.log()).toEqual(["Session started.", `${x.names.a}: a session-start effect ran.`]);
    expect(started.features).toEqual([`${x.names.a}'s Secret: ${x.names.a} clears 1 Stress`]);
    const named = (await x.actions()).filter((r) => r.summary.includes("Secret"));
    expect(named.map((r) => r.visibility)).toEqual(["gm"]);
  });
});
