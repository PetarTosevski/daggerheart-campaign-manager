// Plan homebrew HB8: incoming hits, the reaction window, areas on the map and adversary actions read the campaign's
// homebrew. An edited reaction card changes the hit it answers; a homebrew adversary's on-hit save and condition run and
// the condition's mods are read back from the PC's sheet; a homebrew card's area ends as its data says; a window opened
// before an edit refuses an answer whose use is gone (HOMEBREW_CHANGED) while the hit itself can still be taken.
// docs/tasks/TASK-HB8.md.
//
// Ash and Bryn wear Chainmail: thresholds 8 / 16 at level 1 (CB p.91: Minor 1 HP, Major 2 HP, Severe 3 HP).
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { pcMods } from "../../convex/lib/adversaryHits";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { endAreasOwnerLeft } from "../../convex/lib/combatAreas";
import { contentOf } from "../../convex/lib/homebrew";
import { bandsOnMap, openIncomingHit, partyMembers } from "../../convex/lib/incomingHits";
import { fromSrd, validateCustom } from "../../src/lib/adversaries/custom";
import { NO_HOMEBREW } from "../../src/lib/homebrew/overlay";
import { ADVERSARIES } from "../../src/lib/srd/adversaries";
import { cardEffect } from "../../src/lib/srd/card-effects/index";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { errorCode, key } from "./helpers";

allowWorldEmails();

const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

/** Turns the `homebrew` switch on for everyone (it defaults to Only me; the world's GM is not the app owner). */
async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

async function arena() {
  const w = await buildWorld();
  await switchOn(w);
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const player = w.as("player");
  const now = Date.now();
  const edit = (id: Id<"characters">, patch: (s: CharacterSheet) => Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", id))!.sheet);
      await saveSheet(ctx, id, { ...s, ...patch(s) });
    });
  for (const id of [w.characterA, w.characterB]) await edit(id, () => ({ armorId: "chainmail-armor", armorMarked: 0, hp: 0, stress: 0, hope: 3, effects: [], conditions: [], domainCards: { owned: [], loadout: [] } }));
  const encounterId = await t.run((ctx) => ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now }));
  const instance = (source: { kind: "srd"; adversaryId: string } | { kind: "custom"; customId: Id<"customAdversaries"> }, label: string) =>
    t.run((ctx) =>
      ctx.db.insert("encounterAdversaries", {
        campaignId,
        encounterId,
        source,
        label,
        order: 0,
        summoned: false,
        stats: { difficulty: 14, major: 9, severe: 17, hpMax: 7, stressMax: 2 },
        hp: 0,
        stress: 0,
        defeated: false,
        conditions: [],
        tags: [],
        spotlights: 0,
        spotlightTurn: 0,
        updatedAt: now,
      }),
    );
  const bear = await instance({ kind: "srd", adversaryId: "bear" }, "Bear");
  /** The Bear's hit of `amount` physical damage on Ash, its window opened on the server (no map). */
  const hit = (amount: number) =>
    t.run(async (ctx) =>
      openIncomingHit(ctx, {
        campaignId,
        encounterId,
        createdBy: w.users.gm,
        groupId: `g-${key()}`,
        attacker: { instanceId: bear, label: "Bear" },
        targetCharacterId: w.characterA,
        hit: { amount, type: "physical", direct: false, forcedArmor: 0, critical: false },
        party: await partyMembers(ctx, campaignId),
        bands: await bandsOnMap(ctx, undefined),
      }),
    );
  const sheet = (id: Id<"characters"> = w.characterA) => t.run(async (ctx) => readSheet((await ctx.db.get("characters", id))!.sheet));
  const respond = (requestId: Id<"combatRequests">, choice: Record<string, unknown>) =>
    player.mutation(api.adversaryActions.respond, { campaignId, requestId, characterId: w.characterA, choice: choice as never, idempotencyKey: key() });
  /** `pcMods` of Ash's sheet with the campaign's homebrew (read in a call: the overlay holds Maps). */
  const modsWithHomebrew = () =>
    t.run(async (ctx) => {
      const overlay = await contentOf(ctx, (await ctx.db.get("campaigns", campaignId))!);
      return pcMods(readSheet((await ctx.db.get("characters", w.characterA))!.sheet), true, overlay).map((m) => m.mod);
    });
  return { w, t, gm, campaignId, encounterId, edit, instance, hit, sheet, respond, modsWithHomebrew };
}

type Arena = Awaited<ReturnType<typeof arena>>;

/** A replacing copy of Shrug It Off (CB p.342) whose use reduces the hit by two thresholds and never goes to the vault. */
async function strongerShrug(a: Arena, useId = "main") {
  const { entryId } = await a.gm.mutation(api.homebrewCards.create, { campaignId: a.campaignId, basedOn: "shrug-it-off", mode: "replace", idempotencyKey: key() });
  const original = cardEffect("shrug-it-off")!;
  const use = original.uses[0]!;
  const effects = { ...original, uses: [{ ...use, id: useId, steps: [{ kind: "reduceSeverity", to: "self", steps: 2 }] }] };
  await a.gm.mutation(api.homebrewCards.update, { campaignId: a.campaignId, entryId, version: 1, change: { field: "effects", value: JSON.stringify(effects) } });
  return entryId;
}

describe("HB8: an edited reaction card answers a hit with its new numbers", () => {
  it("Shrug It Off as the book prints it: Severe to Major (2 HP)", async () => {
    const a = await arena();
    await a.edit(a.w.characterA, () => ({ domainCards: { owned: ["shrug-it-off"], loadout: ["shrug-it-off"] } }));
    const { requestId } = await a.hit(20);
    await a.respond(requestId, { kind: "card", cardId: "shrug-it-off" });
    await a.respond(requestId, { kind: "noArmor" });
    expect((await a.sheet()).hp).toBe(2);
  });

  it("the campaign's copy reduces two thresholds: Severe to Minor (1 HP), its Stress paid", async () => {
    const a = await arena();
    await strongerShrug(a);
    await a.edit(a.w.characterA, () => ({ domainCards: { owned: ["shrug-it-off"], loadout: ["shrug-it-off"] } }));
    const { requestId } = await a.hit(20);
    expect((await a.respond(requestId, { kind: "card", cardId: "shrug-it-off" })).status).toBe("open");
    expect((await a.sheet()).stress).toBe(1);
    await a.respond(requestId, { kind: "noArmor" });
    expect((await a.sheet()).hp).toBe(1);
  });

  it("a window opened before an edit that removed the use asked for refuses with HOMEBREW_CHANGED; the hit is still taken", async () => {
    const a = await arena();
    const entryId = await strongerShrug(a);
    await a.edit(a.w.characterA, () => ({ domainCards: { owned: ["shrug-it-off"], loadout: ["shrug-it-off"] } }));
    const { requestId } = await a.hit(20);
    // The GM renames the use while the window is open (Q3 a: edits apply at once).
    const renamed = { ...cardEffect("shrug-it-off")!, uses: [{ ...cardEffect("shrug-it-off")!.uses[0]!, id: "renamed", steps: [{ kind: "reduceSeverity", to: "self", steps: 2 }] }] };
    await a.gm.mutation(api.homebrewCards.update, { campaignId: a.campaignId, entryId, version: 2, change: { field: "effects", value: JSON.stringify(renamed) } });
    expect(await fail(a.respond(requestId, { kind: "card", cardId: "shrug-it-off", useId: "main" }))).toBe("HOMEBREW_CHANGED");
    expect((await a.sheet()).stress).toBe(0);
    // The hit itself: no armor, then Done (the renamed use still fits, so the window waits for it, A1).
    if ((await a.respond(requestId, { kind: "noArmor" })).status === "open") expect((await a.respond(requestId, { kind: "pass" })).status).toBe("resolved");
    expect((await a.sheet()).hp).toBe(3);
  });
});

describe("HB8: a homebrew adversary's on-hit save and condition", () => {
  /** A homebrew block "Hexer": its standard attack's hit asks a save; a Restrained target fails and is Hexed. */
  async function hexer(a: Arena) {
    const bear = ADVERSARIES.find((x) => x.id === "bear")!;
    const effects = [
      {
        adversaryId: "hb-hexer",
        feature: "Hex Bite",
        uses: [
          {
            id: "main",
            activation: { kind: "auto", trigger: { kind: "onHit", attack: "standard" } },
            needsSpotlight: false,
            targets: { side: "trigger", who: "subject" },
            steps: [
              {
                kind: "save",
                to: "targets",
                trait: "strength",
                difficulty: { kind: "fixed", value: 12 },
                autoFail: [{ kind: "standard", condition: "restrained" }],
                onFail: [{ kind: "condition", to: "targets", condition: { kind: "tag", tag: "Hexed" }, duration: "temporary", mods: [{ kind: "flag", flag: "cannotSpendHope" }] }],
                onSuccess: [],
              },
            ],
          },
        ],
      },
    ];
    const now = Date.now();
    const customId = await a.t.run(async (ctx) => {
      const id = await ctx.db.insert("customAdversaries", {
        ...validateCustom({ ...fromSrd(bear), name: "Hexer", effects: undefined, resistance: undefined }),
        features: [{ name: "Hex Bite", kind: "passive", text: "When the Hexer hits, the target makes a Strength Reaction Roll (12) or is Hexed." }],
        campaignId: a.campaignId,
        key: "hexer",
        mode: "beside",
        schemaVersion: 1,
        effects: JSON.stringify(effects),
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.patch("campaigns", a.campaignId, { homebrewCounts: { cards: 0, features: 0, items: 0, adversaries: 1 } });
      return id;
    });
    return a.instance({ kind: "custom", customId }, "Hexer");
  }

  it("the hit runs the save; the condition lands on the PC and its mods read back through the overlay", async () => {
    const a = await arena();
    const hexerId = await hexer(a);
    // Evasion -10: every attack hits; Restrained: the save fails without a roll.
    await a.edit(a.w.characterA, () => ({ conditions: ["restrained"], effects: [{ id: "test:easy", source: "Test", text: "Easy to hit", until: "manual", mods: { evasion: -10 } }] }));
    const r = await a.gm.mutation(api.adversaryActions.attack, { campaignId: a.campaignId, instanceId: hexerId, targets: [a.w.characterA], idempotencyKey: key() });
    if (r.status !== "resolved") throw new Error(`expected resolved, got ${r.status}`);
    const requestId = r.targets[0]!.requestId!;
    await a.gm.mutation(api.adversaryActions.resolve, { campaignId: a.campaignId, requestId, idempotencyKey: key() });
    const after = await a.sheet();
    const hexed = after.effects.find((e) => e.text.startsWith("Hexed"));
    expect(hexed?.id).toMatch(/^card:hb-hexer\/Hex Bite:/);
    expect(await a.modsWithHomebrew()).toContainEqual({ kind: "flag", flag: "cannotSpendHope" });
    // Without the campaign's homebrew the effect names no entry, so it carries no mods.
    expect(pcMods(after, true, NO_HOMEBREW).map((m) => m.mod)).not.toContainEqual({ kind: "flag", flag: "cannotSpendHope" });
  });
});

describe("HB8: an area made by a homebrew card ends as its data says", () => {
  it("Mysterious Mist ends when its caster leaves it only in the campaign whose copy says so", async () => {
    const a = await arena();
    const { mapId } = await a.gm.mutation(api.combatMaps.create, { campaignId: a.campaignId, size: "medium", idempotencyKey: key() });
    const mist = () =>
      a.t.run((ctx) =>
        ctx.db.insert("combatAreas", {
          campaignId: a.campaignId,
          mapId,
          featureId: "book-of-tyfar",
          useId: "mysterious-mist",
          characterId: a.w.characterA,
          label: "Mysterious Mist",
          shape: "circle",
          centre: { kind: "square", x: 1, y: 1 },
          radius: "veryClose",
          blocksSight: true,
          expires: "scene",
          status: "active",
          createdAt: 0,
        }),
      );
    const leave = () => a.t.run((ctx) => endAreasOwnerLeft(ctx, { campaignId: a.campaignId, mapId, actorId: a.w.users.gm }));
    const status = (id: Id<"combatAreas">) => a.t.run(async (ctx) => (await ctx.db.get("combatAreas", id))!.status);

    // The book's mist does not end on its caster leaving (its caster has no token on the map).
    const before = await mist();
    expect(await leave()).toEqual([]);
    expect(await status(before)).toBe("active");

    const { entryId } = await a.gm.mutation(api.homebrewCards.create, { campaignId: a.campaignId, basedOn: "book-of-tyfar", mode: "replace", idempotencyKey: key() });
    const original = cardEffect("book-of-tyfar")!;
    const edited = {
      ...original,
      uses: original.uses.map((u) =>
        u.id !== "mysterious-mist" ? u : { ...u, steps: u.steps.map((s) => (s.kind === "area" ? { ...s, area: { ...s.area, endsOn: ["ownerLeavesArea"] } } : s)) },
      ),
    };
    await a.gm.mutation(api.homebrewCards.update, { campaignId: a.campaignId, entryId, version: 1, change: { field: "effects", value: JSON.stringify(edited) } });
    expect(await leave()).toEqual(["Mysterious Mist"]);
    expect(await status(before)).toBe("ended");
  });
});
