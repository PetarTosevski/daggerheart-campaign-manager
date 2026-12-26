// Plan homebrew HBW: the callers HB7 and HB8 left on the book pass the campaign's overlay (docs/tasks/TASK-HBW.md). One
// group per caller family: the Attack bar's reads, the GM's sanction, a withdrawal's feed line, a card roll's host,
// the map's areas (list, a token's move, a caster's event, a use's spent tokens), a PC as the card runner reads it (armor),
// condition markers written and ended on a roll, and an adversary block's riders on a PC. Each shows the campaign's
// version, and that a second campaign's copy changes nothing here.
//
// Expected values: Broadsword (CB p.122) Melee, physical; Chainmail Armor (CB p.127) Armor Score 4, thresholds 7 / 15;
// Cinder Grasp (CB p.302) is a card; Mysterious Mist (Book of Tyfar, CB p.304) ends on neither event below in the book.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { attackedRidersOn } from "../../convex/lib/adversaryFeatures";
import { endCasterAreas } from "../../convex/lib/cardRows";
import { endConditionsOnRoll, pcCombatant, writeSheetChanges } from "../../convex/lib/cardRunner";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { autoUsesOn, rollHost } from "../../convex/combatCards";
import { contentOf } from "../../convex/lib/homebrew";
import type { PlanStep } from "../../src/lib/domain/card-effects/run";
import type { CardUse } from "../../src/lib/domain/card-effects/types";
import { fromSrd, validateCustom } from "../../src/lib/adversaries/custom";
import { NO_HOMEBREW, type HomebrewOverlay } from "../../src/lib/homebrew/overlay";
import { ADVERSARIES } from "../../src/lib/srd/adversaries";
import { cardEffect } from "../../src/lib/srd/card-effects/index";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { handingBack, key } from "./helpers";

allowWorldEmails();

/** Turns the `homebrew` switch on for everyone (it defaults to Only me; the world's GM is not the app owner). */
async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

const rowBase = (campaignId: Id<"campaigns">, rowKey: string, mode: "replace" | "beside", basedOn?: string) => {
  const now = Date.now();
  return { campaignId, key: rowKey, mode, ...(basedOn ? { basedOn } : {}), schemaVersion: 1, version: 1, createdAt: now, updatedAt: now };
};

/** The campaign's Broadsword: still Melee, but magic damage (`range` to change its reach). */
const broadsword = (campaignId: Id<"campaigns">, range: "Melee" | "Far" = "Melee") => ({
  ...rowBase(campaignId, "broadsword", "replace", "broadsword"),
  kind: "weapon",
  name: "Starsword",
  slot: "primary",
  category: "magic",
  tier: 1,
  trait: "agility",
  range,
  damage: "d8 mag",
  damageType: "magic",
  burden: "one-handed",
  feature: null,
});

/** Ash (characterA) at (5, 10) on a live map with a running encounter. */
async function arena() {
  const w = await buildWorld();
  await switchOn(w);
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const player = handingBack(w.as("player"), gm, campaignId);
  const { campaignId: otherCampaign } = await gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Elsewhere", idempotencyKey: key() });
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    await ctx.db.patch("combatMaps", mapId, { live: true });
    const ash = await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
    const encounterId = await ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
    return { ash, encounterId };
  });
  let order = 0;
  const enemy = (label: string, x: number, y: number, extra: Partial<Doc<"encounterAdversaries">> = {}) =>
    t.run(async (ctx) => {
      const instanceId = await ctx.db.insert("encounterAdversaries", {
        campaignId,
        encounterId: ids.encounterId,
        source: { kind: "srd", adversaryId: "bear" },
        label,
        order: order++,
        summoned: false,
        stats: { difficulty: 1, major: 100, severe: 200, hpMax: 10, stressMax: 4 },
        hp: 0,
        stress: 0,
        defeated: false,
        conditions: [],
        tags: [],
        spotlights: 0,
        spotlightTurn: 0,
        updatedAt: now,
        ...extra,
      });
      const tokenId = await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "adversary", adversaryId: instanceId }, side: "enemy", x, y, face: Math.PI });
      return { instanceId, tokenId };
    });
  const sheet = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", w.characterA))!.sheet));
  const edit = (patch: (s: CharacterSheet) => Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
      await saveSheet(ctx, w.characterA, { ...s, ...patch(s) });
    });
  /** Seeds a homebrew item row in `campaign` and counts it (as `insertHomebrew` would). */
  const seedItem = (row: Record<string, unknown>) =>
    t.run(async (ctx) => {
      const campaign = row.campaignId as Id<"campaigns">;
      await ctx.db.insert("homebrewItems", row as never);
      const c = (await ctx.db.get("campaigns", campaign))!;
      const counts = c.homebrewCounts ?? { cards: 0, features: 0, items: 0, adversaries: 0 };
      await ctx.db.patch("campaigns", campaign, { homebrewCounts: { ...counts, items: counts.items + 1 } });
    });
  /** A replacing copy of `cardId` in `campaign`, its effects (and name) changed by the GM's editor. */
  const copyCard = async (campaign: Id<"campaigns">, cardId: string, change: { effects?: unknown; name?: string }) => {
    const { entryId } = await gm.mutation(api.homebrewCards.create, { campaignId: campaign, basedOn: cardId, mode: "replace", idempotencyKey: key() });
    let version = 1;
    if (change.name !== undefined) ({ version } = await gm.mutation(api.homebrewCards.update, { campaignId: campaign, entryId, version, change: { field: "name", value: change.name } }));
    if (change.effects !== undefined) await gm.mutation(api.homebrewCards.update, { campaignId: campaign, entryId, version, change: { field: "effects", value: JSON.stringify(change.effects) } });
  };
  /** The campaign's overlay, as a function in it reads it. */
  // The overlay holds Maps, which `t.run` can't return: it is kept from inside the call (same process).
  const overlayOf = async (campaign: Id<"campaigns">): Promise<HomebrewOverlay> => {
    let overlay: HomebrewOverlay = NO_HOMEBREW;
    await t.run(async (ctx) => {
      overlay = await contentOf(ctx, (await ctx.db.get("campaigns", campaign))!);
      return null;
    });
    return overlay;
  };
  const feed = () =>
    t.run((ctx) =>
      ctx.db
        .query("actionLog")
        .withIndex("by_campaign_at", (q) => q.eq("campaignId", campaignId))
        .order("desc")
        .take(10),
    );
  return { w, t, campaignId, otherCampaign, mapId, gm, player, ...ids, enemy, sheet, edit, seedItem, copyCard, overlayOf, feed };
}

type Arena = Awaited<ReturnType<typeof arena>>;

describe("homebrew wiring (plan homebrew HBW)", { timeout: 60_000 }, () => {
  it("the Attack bar's reads: a target's range and the riders read the campaign's weapon", async () => {
    const a = await arena();
    await a.edit((s) => ({ primaryWeaponId: "broadsword", level: 6, domainCards: { owned: [...s.domainCards.owned, "rage-up"], loadout: [...s.domainCards.loadout, "rage-up"] } }));
    const far = await a.enemy("Far bear", 15, 10);
    const targets = () => a.player.query(api.combatActionsReads.targets, { campaignId: a.campaignId, characterId: a.w.characterA, mapId: a.mapId });
    const riders = () => a.player.query(api.combatRidersReads.riders, { campaignId: a.campaignId, characterId: a.w.characterA });

    // Another campaign's copies change nothing here: the book's Broadsword is Melee; an unknown weapon has no riders.
    await a.seedItem(broadsword(a.otherCampaign, "Far"));
    await a.seedItem({ ...broadsword(a.otherCampaign), key: "starsword", mode: "beside", basedOn: undefined });
    expect((await targets()).find((h) => h.tokenId === far.tokenId)?.inRange).toBe(false);
    await a.edit(() => ({ primaryWeaponId: "hb-starsword" }));
    expect(await riders()).toEqual([]);

    // This campaign's copies: the beside weapon carries the riders, the replacing one reaches Far.
    await a.seedItem({ ...broadsword(a.campaignId), key: "starsword", mode: "beside", basedOn: undefined });
    expect((await riders()).map((r) => r.id)).toContain("rage-up");
    await a.edit(() => ({ primaryWeaponId: "broadsword" }));
    await a.seedItem(broadsword(a.campaignId, "Far"));
    expect((await targets()).find((h) => h.tokenId === far.tokenId)?.inRange).toBe(true);
  });

  it("the GM's sanction resolves the waiting attack with the campaign's weapon", async () => {
    const a = await arena();
    await a.edit(() => ({ primaryWeaponId: "broadsword" }));
    const immune = { resistance: { physical: "immune" as const, magic: "none" as const } };
    const attackAndApprove = async (tokenId: Id<"combatTokens">) => {
      const pending = await a.player.mutation(api.combatActions.attack, {
        campaignId: a.campaignId,
        characterId: a.w.characterA,
        mapId: a.mapId,
        targetTokenIds: [tokenId],
        slot: "primary",
        modifier: 0,
        experienceIds: [],
        advantage: 0,
        disadvantage: 0,
        help: 0,
        options: [],
        idempotencyKey: key(),
      });
      if (pending.status !== "pending") throw new Error(`expected a pending attack, got ${pending.status}`);
      return a.gm.mutation(api.combatRequests.sanction, { campaignId: a.campaignId, requestId: pending.requestId, approve: true, idempotencyKey: key() });
    };
    const hpOf = (id: Id<"encounterAdversaries">) => a.t.run(async (ctx) => (await ctx.db.get("encounterAdversaries", id))!.hp);

    // The other campaign's magic Broadsword: the book's physical blade does nothing to the immune bear.
    await a.seedItem(broadsword(a.otherCampaign));
    const first = await a.enemy("Far bear", 15, 10, immune);
    expect((await attackAndApprove(first.tokenId)).status).toBe("resolved");
    expect(await hpOf(first.instanceId)).toBe(0);

    // This campaign's magic Broadsword (still Melee, so the GM approves it): its damage lands.
    await a.seedItem(broadsword(a.campaignId));
    const second = await a.enemy("Far bear 2", 15, 12, immune);
    expect((await attackAndApprove(second.tokenId)).status).toBe("resolved");
    expect(await hpOf(second.instanceId)).toBeGreaterThan(0);
  });

  it("a withdrawal's feed line names the campaign's card", async () => {
    const a = await arena();
    const sanction = () =>
      a.t.run((ctx) =>
        ctx.db.insert("combatRequests", {
          campaignId: a.campaignId,
          kind: "sanction",
          status: "open",
          createdBy: a.w.users.player,
          createdAt: Date.now(),
          responses: [],
          payload: { schemaVersion: 1, kind: "sanction", characterId: a.w.characterA, action: { kind: "card", cardId: "cinder-grasp", useId: "main", targetTokenIds: [], choices: [] }, outOfRange: [] },
        }),
      );
    const withdraw = async () => {
      await a.player.mutation(api.combatWithdraw.withdraw, { campaignId: a.campaignId, requestId: await sanction(), idempotencyKey: key() });
      return (await a.feed())[0]!.summary;
    };
    await a.copyCard(a.otherCampaign, "cinder-grasp", { name: "Ember Grasp" });
    expect(await withdraw()).toContain("withdrew Cinder Grasp");
    await a.copyCard(a.campaignId, "cinder-grasp", { name: "Ember Grasp" });
    expect(await withdraw()).toContain("withdrew Ember Grasp");
  });

  it("a card roll's host and its automatic riders read the campaign's weapon", async () => {
    const a = await arena();
    await a.edit(() => ({ primaryWeaponId: "hb-starsword" }));
    await a.seedItem({ ...broadsword(a.otherCampaign, "Far"), key: "starsword", mode: "beside", basedOn: undefined });
    await a.seedItem({ ...broadsword(a.campaignId, "Far"), key: "starsword", mode: "beside", basedOn: undefined });
    const use: CardUse = { id: "main", name: "Strike", activation: { kind: "action" }, roll: { kind: "attack", weapon: "primary", difficulty: { kind: "target" } }, steps: [] } as CardUse;
    const hostWith = async (overlay: HomebrewOverlay) => rollHost(await a.sheet(), use, {}, "primary", { id: "x", useId: "main" }, undefined, overlay);
    expect((await hostWith(NO_HOMEBREW))?.weaponRange).toBeNull();
    expect((await hostWith(await a.overlayOf(a.campaignId)))?.weaponRange).toBe("far");
    expect((await hostWith(await a.overlayOf(a.otherCampaign)))?.weaponRange).toBe("far");
    // Ash holds no homebrew card or feature: the campaign's automatic riders on that roll are the book's.
    const campaign = await a.t.run(async (ctx) => (await ctx.db.get("campaigns", a.campaignId))!);
    const host = (await hostWith(await a.overlayOf(a.campaignId)))!;
    expect(autoUsesOn(await a.sheet(), campaign, host, await a.overlayOf(a.campaignId))).toEqual(autoUsesOn(await a.sheet(), campaign, host, NO_HOMEBREW));
  });

  describe("areas read the campaign's card", () => {
    /** Mysterious Mist around (5, 10), drawn by Ash. */
    const mist = (a: Arena) =>
      a.t.run((ctx) =>
        ctx.db.insert("combatAreas", {
          campaignId: a.campaignId,
          mapId: a.mapId,
          featureId: "book-of-tyfar",
          useId: "mysterious-mist",
          characterId: a.w.characterA,
          label: "Mysterious Mist",
          shape: "circle",
          centre: { kind: "square", x: 5, y: 10 },
          radius: "veryClose",
          blocksSight: true,
          expires: "scene",
          status: "active",
          createdAt: 0,
        }),
      );
    /** Book of Tyfar with Mysterious Mist's area changed by `area`. */
    const tyfar = (area: Record<string, unknown>) => {
      const original = cardEffect("book-of-tyfar")!;
      return { ...original, uses: original.uses.map((u) => (u.id !== "mysterious-mist" ? u : { ...u, steps: u.steps.map((s) => (s.kind === "area" ? { ...s, area: { ...s.area, ...area } } : s)) })) };
    };
    const status = (a: Arena, id: Id<"combatAreas">) => a.t.run(async (ctx) => (await ctx.db.get("combatAreas", id))!.status);
    const listed = (a: Arena) => a.gm.query(api.combatAreas.list, { campaignId: a.campaignId, mapId: a.mapId }).then((r) => r.map((x) => x.label));

    it("the list hides an area whose copy ends when its tokens are gone", async () => {
      const a = await arena();
      await mist(a);
      await a.copyCard(a.otherCampaign, "book-of-tyfar", { effects: tyfar({ endsOn: ["tokensGone"] }) });
      expect(await listed(a)).toEqual(["Mysterious Mist"]);
      await a.copyCard(a.campaignId, "book-of-tyfar", { effects: tyfar({ endsOn: ["tokensGone"] }) });
      expect(await listed(a)).toEqual([]);
    });

    it("a token's move ends an area whose copy ends when its caster leaves it", async () => {
      const a = await arena();
      const move = (x: number) => a.gm.mutation(api.combatTokens.move, { campaignId: a.campaignId, tokenId: a.ash, x, y: 10 });
      const book = await mist(a);
      await a.copyCard(a.otherCampaign, "book-of-tyfar", { effects: tyfar({ endsOn: ["ownerLeavesArea"] }) });
      await move(20);
      expect(await status(a, book)).toBe("active");
      await move(5);
      await a.copyCard(a.campaignId, "book-of-tyfar", { effects: tyfar({ endsOn: ["ownerLeavesArea"] }) });
      await move(20);
      expect(await status(a, book)).toBe("ended");
    });

    it("a caster's event ends an area whose copy says so (endCasterAreas)", async () => {
      const a = await arena();
      const cast = () => a.t.run((ctx) => endCasterAreas(ctx, a.campaignId, a.w.characterA, { kind: "event", event: "castsSpell" }));
      const area = await mist(a);
      await a.copyCard(a.otherCampaign, "book-of-tyfar", { effects: tyfar({ endsOnCaster: ["castsSpell"] }) });
      expect(await cast()).toEqual([]);
      await a.copyCard(a.campaignId, "book-of-tyfar", { effects: tyfar({ endsOnCaster: ["castsSpell"] }) });
      expect(await cast()).toEqual(["Mysterious Mist"]);
      expect(await status(a, area)).toBe("ended");
    });
  });

  it("a PC as the card runner reads it wears the campaign's armor", async () => {
    const a = await arena();
    await a.edit(() => ({ armorId: "chainmail-armor", armorMarked: 0 }));
    const armor = (campaignId: Id<"campaigns">) => ({ ...rowBase(campaignId, "chainmail-armor", "replace", "chainmail-armor"), kind: "armor", name: "Mithril Mail", tier: 1, baseThresholds: { major: 20, severe: 40 }, baseScore: 9, feature: null });
    await a.seedItem(armor(a.otherCampaign));
    const book = pcCombatant("ash", await a.sheet(), await a.overlayOf(a.campaignId));
    expect(book).toEqual(pcCombatant("ash", await a.sheet(), NO_HOMEBREW));
    expect(book.armorMax).toBe(4);
    await a.seedItem(armor(a.campaignId));
    const mine = pcCombatant("ash", await a.sheet(), await a.overlayOf(a.campaignId));
    expect(mine.armorMax).toBe(9);
    expect(mine.thresholds.major! - book.thresholds.major!).toBe(13);
    expect(mine.thresholds.severe! - book.thresholds.severe!).toBe(25);
  });

  it("a homebrew card's condition writes its marker and ends on the roll its copy names", async () => {
    const a = await arena();
    const effects = {
      cardId: "cinder-grasp",
      uses: [{ id: "main", name: "Smoke Veil", activation: { kind: "action" }, steps: [{ kind: "condition", to: "self", condition: { kind: "standard", condition: "cloaked" }, duration: "rest", endsOn: ["rollWithFear"] }] }],
    };
    await a.copyCard(a.otherCampaign, "cinder-grasp", { effects });
    const step: PlanStep = { kind: "condition", targetId: "self", condition: { kind: "standard", condition: "cloaked" }, duration: "rest", endsOn: ["rollWithFear"] } as PlanStep;
    const write = async (overlay: HomebrewOverlay) => writeSheetChanges({ ...(await a.sheet()), conditions: [], effects: [] }, [step], "self", "cinder-grasp", "Smoke Veil", false, true, overlay);
    const fear = { kind: "action" as const, outcome: "successFear" as const };

    // The book's Cinder Grasp names no such step: a bare condition, which a roll never ends.
    const book = await write(await a.overlayOf(a.campaignId));
    expect(book.effects).toEqual([]);

    await a.copyCard(a.campaignId, "cinder-grasp", { effects });
    const overlay = await a.overlayOf(a.campaignId);
    const marked = await write(overlay);
    expect(marked.conditions).toEqual(["cloaked"]);
    expect(marked.effects).toHaveLength(1);
    expect(endConditionsOnRoll(marked, fear, undefined, overlay).sheet.conditions).toEqual([]);
    expect(endConditionsOnRoll(marked, fear, undefined, NO_HOMEBREW).sheet.conditions).toEqual(["cloaked"]);
  });

  it("a homebrew block's rider on a PC folds into attacks against them (attackedRidersOn)", async () => {
    const a = await arena();
    const bear = ADVERSARIES.find((x) => x.id === "bear")!;
    const rider = { by: "anyone", onSuccess: true, damage: { kind: "add", amount: { kind: "fixed", value: 10 } } };
    const effects = [
      {
        adversaryId: "hb-marker",
        feature: "Mark Prey",
        uses: [
          {
            id: "main",
            activation: { kind: "action" },
            needsSpotlight: true,
            targets: { side: "pcs", who: "one" },
            steps: [{ kind: "condition", to: "targets", condition: { kind: "tag", tag: "Marked" }, duration: "scene", mods: [{ kind: "attackedRider", rider }] }],
          },
        ],
      },
    ];
    const now = Date.now();
    await a.t.run(async (ctx) => {
      await ctx.db.insert("customAdversaries", {
        ...validateCustom({ ...fromSrd(bear), name: "Marker", effects: undefined, resistance: undefined }),
        features: [{ name: "Mark Prey", kind: "action", text: "Mark a PC: attacks on them deal +10 damage." }],
        campaignId: a.campaignId,
        key: "marker",
        mode: "beside",
        schemaVersion: 1,
        effects: JSON.stringify(effects),
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch("campaigns", a.campaignId, { homebrewCounts: { cards: 0, features: 0, items: 0, adversaries: 1 } });
    });
    const sheet = { effects: [{ id: "card:hb-marker/Mark Prey:1", source: "Marker", text: "Marked", until: "manual" as const }] };
    expect(attackedRidersOn(sheet, "hb-marker", await a.overlayOf(a.campaignId))).toEqual([rider]);
    expect(attackedRidersOn(sheet, "hb-marker", await a.overlayOf(a.otherCampaign))).toEqual([]);
    expect(attackedRidersOn(sheet, "hb-marker", NO_HOMEBREW)).toEqual([]);
  });
});
