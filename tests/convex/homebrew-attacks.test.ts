// Plan homebrew HB7: weapon attacks, the riders a player adds, what a target's conditions add and ally picks use the
// campaign's cards, weapons and adversaries (docs/tasks/TASK-HB7.md). Rows are seeded straight into the homebrew tables
// (the editor is HB3 / HB6 / HB13's); a second campaign's rows show that an edit changes an attack in its own campaign
// only. A pending rider or ally pick whose use an edit removed refuses with HOMEBREW_CHANGED, can be dismissed and costs
// nothing.
//
// Expected values: Rage Up (CB p.330) "mark a Stress to gain a bonus to your damage roll equal to twice your Strength";
// the campaign's copy below costs 2 Stress and adds a flat 7 (the numbers the GM typed). Broadsword (CB p.122): Melee,
// physical; the campaign's copy reaches Far and deals magic damage.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { instanceAttackedRiders } from "../../convex/lib/combatActions";
import { openRiderPick } from "../../convex/lib/combatRequests";
import { contentOf } from "../../convex/lib/homebrew";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { errorCode, handingBack, key } from "./helpers";

const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));
const fixed = (value: number) => ({ kind: "fixed", value });

/** The campaign's Rage Up: 2 Stress, +7 damage, no times to pick. */
const RAGE_UP_EFFECTS = JSON.stringify({
  cardId: "rage-up",
  uses: [
    {
      id: "main",
      name: "Rage Up",
      activation: { kind: "rider", trigger: { kind: "beforeYouRoll", roll: "attack" } },
      costs: [{ kind: "stress", amount: fixed(2) }],
      steps: [{ kind: "modifyDamage", to: "targets", change: { kind: "add", amount: fixed(7) } }],
    },
  ],
});

/** A homebrew card whose tag "Exposed" gives every attack on its bearer +10 damage (an `attackedRider`). */
const EXPOSE_EFFECTS = JSON.stringify({
  cardId: "hb-expose",
  uses: [
    {
      id: "main",
      name: "Expose",
      activation: { kind: "action" },
      steps: [
        {
          kind: "condition",
          to: "targets",
          condition: { kind: "tag", tag: "Exposed" },
          duration: "scene",
          mods: [{ kind: "attackedRider", rider: { by: "anyone", onSuccess: true, damage: { kind: "add", amount: fixed(10) } } }],
        },
      ],
    },
  ],
});

/** Turns the `homebrew` switch on for everyone (it defaults to Only me). */
async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

const base = (campaignId: Id<"campaigns">, key: string, mode: "replace" | "beside", basedOn?: string) => {
  const now = Date.now();
  return { campaignId, key, mode, ...(basedOn ? { basedOn } : {}), schemaVersion: 1, version: 1, createdAt: now, updatedAt: now };
};

/** Ash (characterA) at (5, 10) on a live map with a running encounter; `enemy` adds a Bear instance and its token. */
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
    const token = { campaignId, mapId, size: 1, light: "none" as const, revealedTo: [] };
    const ash = await ctx.db.insert("combatTokens", { ...token, ref: { kind: "pc", characterId: w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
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
  const instance = (id: Id<"encounterAdversaries">) => t.run(async (ctx) => (await ctx.db.get("encounterAdversaries", id))!);
  /** Seeds a row in `table` of `campaign` and counts it (as `insertHomebrew` would). */
  const seed = (table: "homebrewCards" | "homebrewItems", row: Record<string, unknown>, campaign: Id<"campaigns"> = campaignId) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert(table, { ...row, campaignId: campaign } as never);
      const c = (await ctx.db.get("campaigns", campaign))!;
      const counts = c.homebrewCounts ?? { cards: 0, features: 0, items: 0, adversaries: 0 };
      await ctx.db.patch("campaigns", campaign, { homebrewCounts: { ...counts, ...(table === "homebrewCards" ? { cards: counts.cards + 1 } : { items: counts.items + 1 }) } });
      return id;
    });
  const rageUp = (campaign: Id<"campaigns">, effects = RAGE_UP_EFFECTS) =>
    seed("homebrewCards", { ...base(campaign, "rage-up", "replace", "rage-up"), name: "Rage Up", domain: "blade", level: 6, type: "ability", recallCost: 0, text: "Mark 2 Stress: +7 damage.", effects }, campaign);
  const attack = (targetTokenIds: Id<"combatTokens">[], extra: Record<string, unknown> = {}) =>
    player.mutation(api.combatActions.attack, {
      campaignId,
      characterId: w.characterA,
      mapId,
      targetTokenIds,
      slot: "primary",
      modifier: 0,
      experienceIds: [],
      advantage: 0,
      disadvantage: 0,
      help: 0,
      options: [],
      idempotencyKey: key(),
      ...extra,
    });
  return { w, t, campaignId, otherCampaign, mapId, gm, player, ...ids, enemy, sheet, edit, instance, seed, rageUp, attack };
}

function resolved<T extends { status: string }>(r: T): Extract<T, { status: "resolved" }> {
  if (r.status !== "resolved") throw new Error(`expected a resolved attack, got ${r.status}`);
  return r as Extract<T, { status: "resolved" }>;
}

/** The damage modifier without a critical's added maximum. */
const flatOf = (r: { roll: { outcome: string }; damage: { modifier: number; dice: { sides: number }[] } | null }) =>
  r.damage!.modifier - (r.roll.outcome === "critical" ? r.damage!.dice.reduce((s, d) => s + d.sides, 0) : 0);

describe("homebrew attacks (plan homebrew HB7)", { timeout: 60_000 }, () => {
  allowWorldEmails();

  it("an edited rider's cost and damage change the attack in this campaign only", async () => {
    const a = await arena();
    await a.edit((s) => ({ level: 6, stress: 0, traits: { ...s.traits, strength: 2 }, domainCards: { owned: [...s.domainCards.owned, "rage-up"], loadout: [...s.domainCards.loadout, "rage-up"] } }));
    const bandit = await a.enemy("Bandit", 6, 10);
    const plain = flatOf(resolved(await a.attack([bandit.tokenId])));
    const rider = { riders: [{ source: "card", id: "rage-up", choices: [{ id: "n:times", value: 1 }] }] };

    // Another campaign's copy changes nothing here: the book's Rage Up (one Stress, twice Strength 2).
    await a.rageUp(a.otherCampaign);
    const book = resolved(await a.attack([bandit.tokenId], rider));
    expect(flatOf(book) - plain).toBe(4);
    expect((await a.sheet()).stress).toBe(book.roll.outcome === "critical" ? 0 : 1);

    // This campaign's copy: 2 Stress, +7.
    await a.edit(() => ({ stress: 0 }));
    await a.rageUp(a.campaignId);
    const mine = resolved(await a.attack([bandit.tokenId], { riders: [{ source: "card", id: "rage-up", choices: [] }] }));
    expect(flatOf(mine) - plain).toBe(7);
    expect((await a.sheet()).stress).toBe(mine.roll.outcome === "critical" ? 1 : 2);
  });

  it("an edited weapon's range and damage type change the attack in this campaign only", async () => {
    const a = await arena();
    await a.edit(() => ({ primaryWeaponId: "broadsword" }));
    // Far from Ash (5, 10), and immune to physical damage.
    const far = await a.enemy("Far bear", 15, 10, { resistance: { physical: "immune", magic: "none" } });
    const copy = { ...base(a.otherCampaign, "broadsword", "replace", "broadsword"), kind: "weapon", name: "Starsword", slot: "primary", category: "magic", tier: 1, trait: "agility", range: "Far", damage: "d8 mag", damageType: "magic", burden: "one-handed", feature: null };

    await a.seed("homebrewItems", copy, a.otherCampaign);
    // The book's Broadsword (Melee): the far bear is out of range, so the attack waits for the GM.
    expect((await a.attack([far.tokenId])).status).toBe("pending");

    await a.seed("homebrewItems", { ...copy, campaignId: a.campaignId });
    const r = resolved(await a.attack([far.tokenId]));
    expect(r.targets[0]).toMatchObject({ tokenId: far.tokenId, hit: true });
    // Magic damage: the bear's physical immunity doesn't stop it.
    expect((await a.instance(far.instanceId)).hp).toBeGreaterThan(0);
  });

  it("a homebrew condition with mods (tagRiderEntry) adds to an attack on its bearer in this campaign only", async () => {
    const a = await arena();
    const exposed = await a.enemy("Exposed bear", 6, 10, { tags: ["Exposed"] });
    const card = { ...base(a.otherCampaign, "expose", "beside"), name: "Expose", domain: "bone", level: 1, type: "ability", recallCost: 0, text: "The target is Exposed.", effects: EXPOSE_EFFECTS };
    await a.seed("homebrewCards", card, a.otherCampaign);
    const riders = (campaign: Id<"campaigns">) =>
      a.t.run(async (ctx) => {
        const overlay = await contentOf(ctx, (await ctx.db.get("campaigns", campaign))!);
        const sheet = readSheet((await ctx.db.get("characters", a.w.characterA))!.sheet);
        return instanceAttackedRiders((await ctx.db.get("encounterAdversaries", exposed.instanceId))!, sheet, undefined, overlay);
      });
    // No such tag in the books, nor in this campaign yet.
    expect(await riders(a.campaignId)).toEqual([]);
    expect((await riders(a.otherCampaign)).map((r) => r.label)).toEqual(["Exposed"]);

    await a.seed("homebrewCards", { ...card, campaignId: a.campaignId });
    expect((await riders(a.campaignId)).map((r) => r.label)).toEqual(["Exposed"]);
    const r = resolved(await a.attack([exposed.tokenId]));
    expect(r.targets[0]!.hit).toBe(true);
    const gmRow = await a.t.run(async (ctx) => (await ctx.db.query("actionLog").collect()).find((row) => row.kind === "combat" && row.visibility === "gm" && row.summary.includes("Exposed bear"))!);
    expect(gmRow.summary).toContain("Exposed +10");
  });

  it("a rider prompt whose use an edit removed refuses with HOMEBREW_CHANGED; Pass dismisses it and nothing is paid", async () => {
    const a = await arena();
    await a.edit((s) => ({ level: 6, stress: 0, domainCards: { owned: [...s.domainCards.owned, "rage-up"], loadout: [...s.domainCards.loadout, "rage-up"] } }));
    const bandit = await a.enemy("Bandit", 6, 10);
    resolved(await a.attack([bandit.tokenId]));
    const entry = await a.t.run(async (ctx) => (await ctx.db.query("actionLog").collect()).find((row) => row.kind === "combat" && row.visibility === "public")!);
    // A Use / Pass prompt for Rage Up's "main" use, then the GM's edit leaves the card without it.
    const requestId = await a.t.run((ctx) =>
      openRiderPick(ctx, {
        campaignId: a.campaignId,
        encounterId: a.encounterId,
        mapId: a.mapId,
        createdBy: a.w.users.player,
        payload: { schemaVersion: 1, kind: "riderPick", characterId: a.w.characterA, groupId: entry.groupId!, entryId: entry._id, rider: { source: "card", id: "rage-up", useId: "main", name: "Rage Up" }, candidates: [bandit.tokenId], hostRoll: { success: true, critical: false, withHope: true, withFear: false } },
      }),
    );
    const gone = JSON.parse(RAGE_UP_EFFECTS) as { uses: { id: string }[] };
    gone.uses[0]!.id = "renamed";
    await a.rageUp(a.campaignId, JSON.stringify(gone));
    const before = await a.sheet();
    const hp = (await a.instance(bandit.instanceId)).hp;
    const answer = (choice: Record<string, unknown>) => a.player.mutation(api.combatActions.riderPick, { campaignId: a.campaignId, requestId, choice: choice as never, idempotencyKey: key() });
    expect(await fail(answer({ kind: "use", tokenId: bandit.tokenId }))).toBe("HOMEBREW_CHANGED");
    expect((await a.sheet()).stress).toBe(before.stress);
    expect((await a.instance(bandit.instanceId)).hp).toBe(hp);
    expect((await answer({ kind: "pass" })).status).toBe("passed");
    expect((await a.sheet()).stress).toBe(before.stress);
    // A fresh attack naming the removed use is refused the same way (the Attack bar was stale).
    expect(await fail(a.attack([bandit.tokenId], { riders: [{ source: "card", id: "rage-up", useId: "main", choices: [] }] }))).toBe("HOMEBREW_CHANGED");
  });

  it("an ally pick whose rider use an edit removed refuses with HOMEBREW_CHANGED; send dismisses it", async () => {
    const a = await arena();
    const bandit = await a.enemy("Bandit", 6, 10);
    resolved(await a.attack([bandit.tokenId]));
    const entry = await a.t.run(async (ctx) => (await ctx.db.query("actionLog").collect()).find((row) => row.kind === "combat" && row.visibility === "public")!);
    const requestId = await a.t.run((ctx) =>
      ctx.db.insert("combatRequests", {
        campaignId: a.campaignId,
        encounterId: a.encounterId,
        mapId: a.mapId,
        kind: "allyPick",
        status: "open",
        createdBy: a.w.users.player,
        createdAt: Date.now(),
        responses: [],
        payload: {
          schemaVersion: 1,
          kind: "allyPick",
          name: "Rage Up",
          actorName: "Ash",
          groupId: entry.groupId!,
          source: { kind: "rider", characterId: a.w.characterA, rider: { source: "card", id: "rage-up", useId: "main", name: "Rage Up" }, choices: [], hostRoll: { success: true, critical: true, withHope: true, withFear: false }, entryId: entry._id },
          choosers: [{ stepId: "pick", chooserId: a.ash, characterId: a.w.characterA, name: "Ash", label: "Pick one", options: [{ id: "hp", label: "Clear a Hit Point" }] }],
          answers: [],
        },
      }),
    );
    const gone = JSON.parse(RAGE_UP_EFFECTS) as { uses: { id: string }[] };
    gone.uses[0]!.id = "renamed";
    await a.rageUp(a.campaignId, JSON.stringify(gone));
    const before = await a.sheet();
    expect(await fail(a.player.mutation(api.allyPicks.answer, { campaignId: a.campaignId, requestId, stepId: "pick", chooserId: a.ash, options: ["hp"], idempotencyKey: key() }))).toBe("HOMEBREW_CHANGED");
    expect((await a.player.mutation(api.allyPicks.send, { campaignId: a.campaignId, requestId, drop: [], idempotencyKey: key() })).status).toBe("declined");
    expect(await a.t.run(async (ctx) => (await ctx.db.get("combatRequests", requestId))!.status)).toBe("declined");
    expect(await a.sheet()).toEqual(before);
  });
});
