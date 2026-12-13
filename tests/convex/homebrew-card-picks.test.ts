// Plan homebrew HB6: homebrew domain cards in the Domain Deck (characters.takeCard) and at level-up (levelUp.apply). The
// pickers' pure functions (deckCards, cardTakeProblem, validateLevelUp with the overlay) and the server decide alike: a
// beside or new card can be taken under its own id, a replacing card is listed once under its original's id, an
// archived card is out of the pickers, and a held card stays held whatever its level, domain or archive state.
// docs/tasks/TASK-HB6.md.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { cardTakeProblem, deckCards, validateLevelUp } from "../../src/lib/domain/level-up/index";
import { buildOverlay } from "../../src/lib/homebrew/overlay";
import { resolveCard } from "../../src/lib/homebrew/resolve/card";
import { DOMAIN_CARDS } from "../../src/lib/srd/domain-cards";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { errorCode, key } from "./helpers";

const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

/** A core blade card of `level` the warrior does not start with. */
const blade = (level: number, skip = 0) => DOMAIN_CARDS.filter((c) => c.domain === "blade" && c.level === level && c.source === "core")[skip]!;

const NEW_CARD = { name: "Storm Edge", domain: "blade" as const, level: 1, type: "ability" as const, recallCost: 1, text: "Your blade crackles with thunder." };

async function world() {
  const w = await buildWorld();
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
  const gm = w.as("gm");
  const player = w.as("player");
  const { campaignId } = w;
  const sheet = () => w.t.run(async (ctx) => readSheet((await ctx.db.get("characters", w.characterA))!.sheet));
  const setSheet = (change: (s: CharacterSheet) => Partial<CharacterSheet>) =>
    w.t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
      await saveSheet(ctx, w.characterA, { ...s, ...change(s) } as CharacterSheet);
    });
  const overlay = async () => buildOverlay(await player.query(api.homebrew.content, { campaignId }));
  return { w, gm, player, campaignId, sheet, setSheet, overlay };
}

/** A level-up choice to level 2 with `cardId` as the level's card. */
const choice = (cardId: string) => ({
  picks: [
    { option: "traits" as const, tier: 2, targets: ["agility", "instinct"] },
    { option: "hp" as const, tier: 2 },
  ],
  experienceName: "Storm Born",
  cardId,
});

async function cards(w: World) {
  const { gm, campaignId } = { gm: w.as("gm"), campaignId: w.campaignId };
  const replaced = blade(1, 1);
  const besideOf = blade(1, 2);
  const replacing = await gm.mutation(api.homebrewCards.create, { campaignId, basedOn: replaced.id, mode: "replace", idempotencyKey: key() });
  const beside = await gm.mutation(api.homebrewCards.create, { campaignId, basedOn: besideOf.id, mode: "beside", idempotencyKey: key() });
  const fresh = await gm.mutation(api.homebrewCards.createNew, { campaignId, ...NEW_CARD, idempotencyKey: key() });
  await gm.mutation(api.homebrewCards.update, { campaignId, entryId: replacing.entryId, version: 1, change: { field: "name", value: "Campaign Edge" } });
  return { replaced, besideOf, replacing, beside, fresh };
}

describe("homebrew cards in the pickers", () => {
  allowWorldEmails();

  it("the deck lists a replacing card once under its original's id, beside and new cards under their own, no archived card", async () => {
    const { w, gm, campaignId, overlay } = await world();
    const { replaced, besideOf, replacing, beside, fresh } = await cards(w);
    await gm.mutation(api.homebrewCards.archive, { campaignId, entryId: beside.entryId, version: 1 });
    const deck = deckCards(await overlay());
    const ids = deck.map((c) => c.id);
    expect(ids.filter((id) => id === replaced.id)).toHaveLength(1);
    expect(deck.find((c) => c.id === replaced.id)).toMatchObject({ name: "Campaign Edge", homebrew: { key: replacing.key, mode: "replace" } });
    expect(ids).not.toContain(`hb-${replacing.key}`);
    expect(ids).toContain(`hb-${fresh.key}`);
    expect(ids).not.toContain(`hb-${beside.key}`);
    expect(ids).toContain(besideOf.id);
    expect(deck).toHaveLength(DOMAIN_CARDS.length + 1);
  });

  it("takeCard: a new card and a beside copy can be taken; a replacing copy's own id, an archived card and one out of reach cannot", async () => {
    const { w, gm, player, campaignId, sheet, setSheet, overlay } = await world();
    const { replacing, beside, fresh } = await cards(w);
    await setSheet(() => ({ level: 3 }));
    const take = (cardId: string) => fail(player.mutation(api.characters.takeCard, { characterId: w.characterA, cardId }));

    expect(await take(`hb-${replacing.key}`)).toBe("INVALID");
    expect(await take(`hb-${fresh.key}`)).toBe("ok");
    const arcana = await gm.mutation(api.homebrewCards.createNew, { campaignId, ...NEW_CARD, name: "Wrong Domain", domain: "arcana", idempotencyKey: key() });
    expect(await take(`hb-${arcana.key}`)).toBe("INVALID");
    const high = await gm.mutation(api.homebrewCards.createNew, { campaignId, ...NEW_CARD, name: "Too High", level: 6, idempotencyKey: key() });
    expect(await take(`hb-${high.key}`)).toBe("INVALID");
    await gm.mutation(api.homebrewCards.archive, { campaignId, entryId: beside.entryId, version: 1 });
    expect(await take(`hb-${beside.key}`)).toBe("INVALID");
    await gm.mutation(api.homebrewCards.restore, { campaignId, entryId: beside.entryId, version: 2 });
    expect(await take(`hb-${beside.key}`)).toBe("ok");
    expect((await sheet()).domainCards.owned).toEqual(expect.arrayContaining([`hb-${fresh.key}`, `hb-${beside.key}`]));

    // The sheet's deck decides the same with the same overlay.
    const s = await sheet();
    const o = await overlay();
    expect(cardTakeProblem(s, `hb-${replacing.key}`, ["core"], "book", o)?.reason).toBe("unknown");
    expect(cardTakeProblem(s, `hb-${arcana.key}`, ["core"], "book", o)?.reason).toBe("locked");
    expect(cardTakeProblem(s, `hb-${high.key}`, ["core"], "book", o)?.reason).toBe("locked");
    expect(cardTakeProblem(s, `hb-${fresh.key}`, ["core"], "book", o)?.reason).toBe("owned");
  });

  it("levelUp.apply takes a new card as the level's card, and refuses an archived one as the client's check does", async () => {
    const { w, gm, campaignId, sheet, overlay } = await world();
    const { beside, fresh } = await cards(w);
    await gm.mutation(api.homebrewCards.archive, { campaignId, entryId: beside.entryId, version: 1 });
    const s = await sheet();
    const o = await overlay();
    expect(validateLevelUp(s, choice(`hb-${beside.key}`), { allowExpansion: false, overlay: o })).toContain("Unknown domain card.");
    expect(validateLevelUp(s, choice(`hb-${fresh.key}`), { allowExpansion: false, overlay: o })).toEqual([]);
    expect(await fail(gm.mutation(api.levelUp.apply, { characterId: w.characterA, choice: choice(`hb-${beside.key}`), idempotencyKey: key() }))).toBe("LEVEL_UP_RULE");
    expect(await gm.mutation(api.levelUp.apply, { characterId: w.characterA, choice: choice(`hb-${fresh.key}`), idempotencyKey: key() })).toEqual({ level: 2 });
    expect((await sheet()).domainCards.owned).toContain(`hb-${fresh.key}`);
  });

  it("a held card stays held when its level or domain changes or it is archived; holders name the character", async () => {
    const { w, gm, player, campaignId, sheet, setSheet, overlay } = await world();
    const { fresh, replaced, replacing } = await cards(w);
    await setSheet((s) => ({ level: 3, domainCards: { owned: [...s.domainCards.owned, replaced.id], loadout: [...s.domainCards.loadout, replaced.id] } }));
    await player.mutation(api.characters.takeCard, { characterId: w.characterA, cardId: `hb-${fresh.key}` });
    const id = `hb-${fresh.key}`;
    await gm.mutation(api.homebrewCards.update, { campaignId, entryId: fresh.entryId, version: 1, change: { field: "level", value: 9 } });
    await gm.mutation(api.homebrewCards.update, { campaignId, entryId: fresh.entryId, version: 2, change: { field: "domain", value: "arcana" } });
    await gm.mutation(api.homebrewCards.archive, { campaignId, entryId: fresh.entryId, version: 3 });
    expect((await sheet()).domainCards.owned).toContain(id);
    expect(resolveCard(await overlay(), id)).toMatchObject({ name: NEW_CARD.name, level: 9, domain: "arcana", homebrew: { archived: true } });

    expect(await gm.query(api.homebrewCards.holders, { campaignId, entryId: fresh.entryId })).toEqual([{ characterId: w.characterA, name: "Ash" }]);
    // A replacing copy's holders hold the original's id.
    expect((await gm.query(api.homebrewCards.holders, { campaignId, entryId: replacing.entryId })).map((h) => h.name)).toEqual(["Ash"]);
  });
});
