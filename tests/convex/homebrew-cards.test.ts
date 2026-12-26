// Plan homebrew HB3: the domain card slice. The GM copies an SRD card replacing the original, changes its text and one
// number of its effect; the player's content and Hand show the new version at once and a use from the Hand rolls the
// new dice; another campaign keeps the book version; versions, modes, archive and restore; FEATURE_OFF with the switch
// off; `homebrew.content` never sends an adversary. HB6: every printed field, cards from scratch, earlier versions,
// holders and the library. Role checks: tests/convex/authz/homebrew-cards.entries.ts. docs/tasks/TASK-HB3.md, TASK-HB6.md.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { contentOf } from "../../convex/lib/homebrew";
import { buildOverlay } from "../../src/lib/homebrew/overlay";
import { resolveCard } from "../../src/lib/homebrew/resolve/card";
import { resolveCardEffect } from "../../src/lib/homebrew/resolve/card-effect";
import { cardEffect } from "../../src/lib/srd/card-effects/index";
import { getDomainCard } from "../../src/lib/srd/index";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { errorCode, key, withoutCritical } from "./helpers";

const CARD = "cinder-grasp";
const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

/** Turns the `homebrew` switch on for everyone (it defaults to Only me, and the world's GM is not the app owner). */
async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

/** Cinder Grasp's effect with its damage die changed from d20 to d4 (the one number the slice edits). */
function d4Effects(): string {
  const effect = structuredClone(cardEffect(CARD)!);
  const damage = effect.uses[0]!.steps.find((s) => s.kind === "damage") as { roll: { dice: { sides: number } } };
  expect(damage.roll.dice.sides).toBe(20);
  damage.roll.dice.sides = 4;
  return JSON.stringify(effect);
}

async function world() {
  const w = await buildWorld();
  await switchOn(w);
  const gm = w.as("gm");
  const player = w.as("player");
  const { campaignId } = w;
  const copy = (mode: "replace" | "beside" = "replace") => gm.mutation(api.homebrewCards.create, { campaignId, basedOn: CARD, mode, idempotencyKey: key() });
  const row = (entryId: Id<"homebrewCards">) => w.t.run(async (ctx) => (await ctx.db.get("homebrewCards", entryId))!);
  return { w, gm, player, campaignId, copy, row };
}

describe("homebrewCards: copy, edit, use", () => {
  allowWorldEmails();

  it("a replacing copy changes the player's card at once and a use from the Hand rolls the new dice", async () => {
    const { w, gm, player, campaignId, copy, row } = await world();
    const { entryId, key: cardKey } = await copy();
    expect(cardKey).toBe(CARD);
    const copied = await row(entryId);
    expect(copied).toMatchObject({ mode: "replace", basedOn: CARD, version: 1, name: getDomainCard(CARD)!.name, text: getDomainCard(CARD)!.text });

    await gm.mutation(api.homebrewCards.update, { campaignId, entryId, version: 1, change: { field: "text", value: "Homebrew text: a d4 of fire." } });
    await gm.mutation(api.homebrewCards.update, { campaignId, entryId, version: 2, change: { field: "effects", value: d4Effects() } });
    expect((await row(entryId)).version).toBe(3);
    expect(await w.t.run((ctx) => ctx.db.query("homebrewRevisions").collect())).toHaveLength(2);

    // The player's client content: the campaign's version, which the overlay answers under the original's id.
    const content = await player.query(api.homebrew.content, { campaignId });
    expect(content.cards).toHaveLength(1);
    expect(content.cards[0]).not.toHaveProperty("campaignId");
    const overlay = buildOverlay(content);
    expect(resolveCard(overlay, CARD)).toMatchObject({ text: "Homebrew text: a d4 of fire.", homebrew: { key: CARD, mode: "replace", version: 3 } });

    // Ash holds the card; the Hand and the use read the campaign's version.
    const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
    const now = Date.now();
    const bandit = await w.t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
      await saveSheet(ctx, w.characterA, { ...s, domainCards: { owned: [CARD], loadout: [CARD] }, hope: 4 } as CharacterSheet);
      const token = { campaignId, mapId, size: 1, light: "none" as const, revealedTo: [] };
      await ctx.db.insert("combatTokens", { ...token, ref: { kind: "pc", characterId: w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
      const encounterId = await ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
      const instanceId = await ctx.db.insert("encounterAdversaries", {
        campaignId,
        encounterId,
        source: { kind: "srd", adversaryId: "bear" },
        label: "Bandit",
        order: 0,
        summoned: false,
        stats: { difficulty: 1, major: 100, severe: 200, hpMax: 5, stressMax: 3 },
        hp: 0,
        stress: 0,
        defeated: false,
        conditions: [],
        tags: [],
        spotlights: 0,
        spotlightTurn: 0,
        updatedAt: now,
      });
      return ctx.db.insert("combatTokens", { ...token, ref: { kind: "adversary", adversaryId: instanceId }, side: "enemy", x: 6, y: 10, face: Math.PI });
    });
    const hand = await player.query(api.combatCardsReads.hand, { campaignId, characterId: w.characterA });
    expect(hand.loadout.map((c) => c.cardId)).toEqual([CARD]);

    await gm.mutation(api.combatSpotlight.handToParty, { campaignId, idempotencyKey: key() });
    const used = await withoutCritical(() =>
      player.mutation(api.combatCards.useCard, { campaignId, characterId: w.characterA, mapId, cardId: CARD, targetTokenIds: [bandit], choices: [], idempotencyKey: key() }),
    );
    if (used.status !== "resolved") throw new Error(`expected a resolved use, got ${used.status}`);
    // Difficulty 1: always a hit; the damage is the campaign's 1d4+3, never the book's d20.
    expect(used.damage).toHaveLength(1);
    expect(used.damage[0]!.dice.map((d) => d.sides)).toEqual([4]);
    expect(used.damage[0]!.total).toBeLessThanOrEqual(7);
  });

  it("a second campaign with the same card keeps the book version", async () => {
    const { w, gm, campaignId, copy } = await world();
    const { entryId } = await copy();
    await gm.mutation(api.homebrewCards.update, { campaignId, entryId, version: 1, change: { field: "effects", value: d4Effects() } });
    const other = (await gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Other", idempotencyKey: key() })).campaignId;
    expect((await gm.query(api.homebrew.content, { campaignId: other })).cards).toEqual([]);
    await w.t.run(async (ctx) => {
      const mine = await contentOf(ctx, (await ctx.db.get("campaigns", campaignId))!);
      const theirs = await contentOf(ctx, (await ctx.db.get("campaigns", other))!);
      expect(JSON.stringify(resolveCardEffect(mine, CARD))).toContain('"sides":4');
      expect(resolveCardEffect(theirs, CARD)).toEqual(cardEffect(CARD));
      expect(resolveCard(theirs, CARD)).toEqual(getDomainCard(CARD));
    });
  });

  it("refuses a stale version, a bad effect, an unknown card and a second live replacing copy", async () => {
    const { gm, campaignId, copy } = await world();
    const { entryId } = await copy();
    const update = (version: number, change: { field: "text" | "effects"; value: string }) => fail(gm.mutation(api.homebrewCards.update, { campaignId, entryId, version, change }));
    expect(await update(2, { field: "text", value: "Stale." })).toBe("HOMEBREW_CHANGED");
    expect(await update(1, { field: "effects", value: "{not json" })).toBe("INVALID");
    expect(await update(1, { field: "effects", value: JSON.stringify({ cardId: CARD, uses: [{ id: "main", kind: "bogus" }] }) })).toBe("INVALID");
    expect(await update(1, { field: "text", value: "" })).toBe("INVALID");
    expect(await fail(gm.mutation(api.homebrewCards.create, { campaignId, basedOn: "no-such-card", mode: "replace", idempotencyKey: key() }))).toBe("HOMEBREW_UNKNOWN");
    expect(await fail(copy("replace"))).toBe("HOMEBREW_REPLACED");
    // A beside copy is fine, and gets its own key.
    const beside = await copy("beside");
    expect(beside.key).toBe(`${CARD}-2`);
  });

  it("setMode, archive and restore: an archived replacing copy gives the original back; one live replacing copy at most", async () => {
    const { gm, player, campaignId, copy } = await world();
    const first = await copy("replace");
    const second = await copy("beside");
    const resolved = async () => resolveCard(buildOverlay(await player.query(api.homebrew.content, { campaignId })), CARD);
    await gm.mutation(api.homebrewCards.update, { campaignId, entryId: first.entryId, version: 1, change: { field: "text", value: "First." } });
    expect((await resolved())?.text).toBe("First.");

    expect(await fail(gm.mutation(api.homebrewCards.setMode, { campaignId, entryId: second.entryId, version: 1, mode: "replace" }))).toBe("HOMEBREW_REPLACED");
    await gm.mutation(api.homebrewCards.archive, { campaignId, entryId: first.entryId, version: 2 });
    expect((await resolved())?.text).toBe(getDomainCard(CARD)!.text);
    expect((await resolved())?.homebrew).toBeUndefined();

    await gm.mutation(api.homebrewCards.setMode, { campaignId, entryId: second.entryId, version: 1, mode: "replace" });
    expect((await resolved())?.homebrew?.key).toBe(`${CARD}-2`);
    expect(await fail(gm.mutation(api.homebrewCards.restore, { campaignId, entryId: first.entryId, version: 3 }))).toBe("HOMEBREW_REPLACED");
    await gm.mutation(api.homebrewCards.setMode, { campaignId, entryId: second.entryId, version: 2, mode: "beside" });
    await gm.mutation(api.homebrewCards.restore, { campaignId, entryId: first.entryId, version: 3 });
    expect((await resolved())?.text).toBe("First.");

    const list = await gm.query(api.homebrewCards.list, { campaignId });
    expect(list.enabled).toBe(true);
    expect(list.cards.map((c) => [c.key, c.mode, c.version, c.archivedAt === undefined])).toEqual([
      [CARD, "replace", 4, true],
      [`${CARD}-2`, "beside", 3, true],
    ]);
  });

  it("FEATURE_OFF while the switch is off for the GM; the list says so and the content is empty", async () => {
    const { w, gm, player, campaignId, copy } = await world();
    const { entryId } = await copy();
    await w.t.run(async (ctx) => {
      for (const row of await ctx.db.query("featureSwitches").collect()) await ctx.db.delete("featureSwitches", row._id);
    });
    expect(await fail(copy("beside"))).toBe("FEATURE_OFF");
    expect(await fail(gm.mutation(api.homebrewCards.archive, { campaignId, entryId, version: 1 }))).toBe("FEATURE_OFF");
    expect(await gm.query(api.homebrewCards.list, { campaignId })).toEqual({ enabled: false, cards: [] });
    expect(await player.query(api.homebrew.content, { campaignId })).toEqual({ cards: [], features: [], items: [] });
  });

  it("homebrew.content never sends an adversary", async () => {
    const { w, player, campaignId, copy } = await world();
    await copy();
    await w.t.run(async (ctx) => {
      const c = (await ctx.db.get("campaigns", campaignId))!;
      const counts = c.homebrewCounts!;
      await ctx.db.patch("campaigns", campaignId, { homebrewCounts: { ...counts, adversaries: 1 } });
      await ctx.db.insert("customAdversaries", {
        campaignId,
        key: "secret-boss",
        mode: "beside",
        schemaVersion: 1,
        version: 1,
        name: "Secret Boss",
        tier: 1,
        type: "Solo",
        description: "",
        motives: "",
        difficulty: 12,
        thresholds: { major: 7, severe: 12 },
        hp: 6,
        stress: 3,
        attack: { modifier: 1, name: "Claw", range: "Melee", damage: "1d8" },
        experiences: [],
        features: [],
        createdAt: 1,
        updatedAt: 1,
      } as never);
    });
    const content = await player.query(api.homebrew.content, { campaignId });
    expect(Object.keys(content).sort()).toEqual(["cards", "features", "items"]);
    expect(JSON.stringify(content)).not.toContain("Secret Boss");
  });

  it("HB6: update changes every printed field, one at a time, and refuses values out of range", async () => {
    const { gm, campaignId, copy, row } = await world();
    const { entryId } = await copy();
    const update = (version: number, change: Parameters<typeof gm.mutation<typeof api.homebrewCards.update>>[1]["change"]) =>
      gm.mutation(api.homebrewCards.update, { campaignId, entryId, version, change });
    await update(1, { field: "name", value: "  Ember Grip  " });
    await update(2, { field: "domain", value: "blade" });
    await update(3, { field: "level", value: 4 });
    await update(4, { field: "type", value: "ability" });
    await update(5, { field: "recallCost", value: 3 });
    expect(await row(entryId)).toMatchObject({ name: "Ember Grip", domain: "blade", level: 4, type: "ability", recallCost: 3, version: 6 });
    for (const change of [
      { field: "name", value: " " },
      { field: "name", value: "x".repeat(61) },
      { field: "level", value: 0 },
      { field: "level", value: 11 },
      { field: "level", value: 2.5 },
      { field: "recallCost", value: -1 },
      { field: "recallCost", value: 11 },
    ] as const) {
      expect(await fail(update(6, change))).toBe("INVALID");
    }
  });

  it("HB6: createNew needs every printed field and makes a beside card with no effects, out of combat", async () => {
    const { gm, campaignId, row } = await world();
    const card = { name: "Storm Edge", domain: "blade" as const, level: 2, type: "spell" as const, recallCost: 1, text: "Thunder rolls." };
    const made = await gm.mutation(api.homebrewCards.createNew, { campaignId, ...card, idempotencyKey: key() });
    expect(made.key).toBe("storm-edge");
    const stored = await row(made.entryId);
    expect(stored).toMatchObject({ ...card, mode: "beside", version: 1 });
    expect(stored.basedOn).toBeUndefined();
    expect(stored.effects).toBeUndefined();
    expect(await fail(gm.mutation(api.homebrewCards.createNew, { campaignId, ...card, name: "", idempotencyKey: key() }))).toBe("INVALID");
    expect(await fail(gm.mutation(api.homebrewCards.createNew, { campaignId, ...card, text: "", idempotencyKey: key() }))).toBe("INVALID");
    expect(await fail(gm.mutation(api.homebrewCards.createNew, { campaignId, ...card, level: 0, idempotencyKey: key() }))).toBe("INVALID");
    // A card from scratch has no original to replace.
    expect(await fail(gm.mutation(api.homebrewCards.setMode, { campaignId, entryId: made.entryId, version: 1, mode: "replace" }))).toBe("INVALID");
    const library = await gm.query(api.homebrew.library, { campaignId });
    expect(library.entries).toEqual([expect.objectContaining({ type: "card", entryId: made.entryId, name: "Storm Edge", detail: "Level 2 Blade spell", mode: "beside", archived: false })]);
  });

  it("HB6: restoreVersion brings an older version back as a new version; the last 10 are kept", async () => {
    const { gm, campaignId, copy, row } = await world();
    const { entryId } = await copy();
    await gm.mutation(api.homebrewCards.update, { campaignId, entryId, version: 1, change: { field: "effects", value: d4Effects() } });
    for (let v = 2; v <= 12; v++) await gm.mutation(api.homebrewCards.update, { campaignId, entryId, version: v, change: { field: "text", value: `Text ${v}.` } });
    const revisions = await gm.query(api.homebrewCards.revisions, { campaignId, entryId });
    expect(revisions.map((r) => r.version)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    expect(revisions[0]).toMatchObject({ text: "Text 11.", hasEffects: true });

    expect(await fail(gm.mutation(api.homebrewCards.restoreVersion, { campaignId, entryId, version: 12, revision: 5 }))).toBe("HOMEBREW_CHANGED");
    expect(await fail(gm.mutation(api.homebrewCards.restoreVersion, { campaignId, entryId, version: 13, revision: 1 }))).toBe("HOMEBREW_UNKNOWN");
    expect(await gm.mutation(api.homebrewCards.restoreVersion, { campaignId, entryId, version: 13, revision: 5 })).toEqual({ version: 14 });
    const restored = await row(entryId);
    expect(restored).toMatchObject({ text: "Text 4.", version: 14, mode: "replace" });
    expect(restored.effects).toContain('"sides":4');
    // The version it replaced is kept, so the restore can be taken back.
    expect((await gm.query(api.homebrewCards.revisions, { campaignId, entryId }))[0]).toMatchObject({ version: 13, text: "Text 12." });
  });
});
