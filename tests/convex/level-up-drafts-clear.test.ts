import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { ANCESTRIES, ARMOR, COMMUNITIES, cardsForDomains, getClass, subclassesForClass, WEAPONS } from "../../src/lib/srd/index";
import { errorCode, key, useAllowlist } from "./helpers";
import { makeTest } from "./setup";

/** dcm-gv3k: applying a level-up or deleting the character clears every user's level-up draft for it. */

const EMAILS = "gm@example.com,p1@example.com,p2@example.com";

function draft(name: string) {
  const cls = getClass("warrior")!;
  return {
    classId: cls.id,
    subclassId: subclassesForClass("warrior")[0].id,
    ancestry: { kind: "single", id: ANCESTRIES.find((a) => a.source === "core")!.id },
    communityId: COMMUNITIES.find((c) => c.source === "core")!.id,
    traits: { agility: 2, strength: 1, finesse: 1, instinct: 0, presence: 0, knowledge: -1 },
    name,
    pronouns: "",
    description: "",
    primaryWeaponId: WEAPONS.find((w) => w.slot === "primary" && w.tier === 1 && w.source === "core" && w.category === "physical" && !w.classId)!.id,
    armorId: ARMOR.find((a) => a.source === "core" && a.tier === 1)!.id,
    potion: "Minor Health Potion",
    classItem: "",
    background: [],
    experiences: ["Sellsword", "Lockpick"],
    domainCards: cardsForDomains(cls.domains, 1).filter((c) => c.level === 1).slice(0, 2).map((c) => c.id),
    connections: [],
  };
}

const CHOICE = {
  picks: [
    { option: "traits" as const, tier: 2, targets: ["agility", "instinct"] },
    { option: "hp" as const, tier: 2 },
  ],
  experienceName: "Always Land on My Feet",
  cardId: cardsForDomains(["blade"], 2).find((c) => c.level === 2)!.id,
};

type Row = { userId: Id<"users">; kind: string; characterId: Id<"characters"> | undefined };
const order = (rows: Row[]) => rows.sort((x, y) => `${x.kind}${x.userId}${x.characterId}`.localeCompare(`${y.kind}${y.userId}${y.characterId}`));

async function setup() {
  const t = makeTest();
  const ids = await t.run(async (ctx) => ({
    gm: await ctx.db.insert("users", { email: "gm@example.com" }),
    p1: await ctx.db.insert("users", { email: "p1@example.com" }),
    p2: await ctx.db.insert("users", { email: "p2@example.com" }),
  }));
  const as = (id: string) => t.withIdentity({ subject: `${id}|s` });
  const [gm, p1, p2] = [as(ids.gm), as(ids.p1), as(ids.p2)];
  const { campaignId } = await gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Party", idempotencyKey: key() });
  const code = await gm.mutation(api.members.rotateJoinCode, { campaignId });
  await p1.mutation(api.members.joinByCode, { code });
  await p2.mutation(api.members.joinByCode, { code });
  const a = (await p1.mutation(api.characters.create, { campaignId, draft: draft("Ash"), idempotencyKey: key() })).characterId;
  const b = (await p2.mutation(api.characters.create, { campaignId, draft: draft("Bryn"), idempotencyKey: key() })).characterId;

  const levelUp = (characterId: Id<"characters">, data: string) => ({ kind: "levelUp", characterId, schemaVersion: 1, data }) as const;
  // The owner's and the GM's drafts for Ash, Bryn's owner's and the GM's for Bryn, and a wizard draft (another kind).
  await p1.mutation(api.drafts.save, levelUp(a, '{"who":"p1"}'));
  await gm.mutation(api.drafts.save, levelUp(a, '{"who":"gm"}'));
  await p2.mutation(api.drafts.save, levelUp(b, '{"who":"p2"}'));
  await gm.mutation(api.drafts.save, levelUp(b, '{"who":"gm-b"}'));
  await p1.mutation(api.drafts.save, { kind: "characterWizard", campaignId, schemaVersion: 1, data: '{"step":1}' });

  const drafts = () =>
    t.run(async (ctx) => order((await ctx.db.query("userDrafts").collect()).map((r) => ({ userId: r.userId, kind: r.kind, characterId: r.characterId }))));
  const survivors = order([
    { userId: ids.p1, kind: "characterWizard", characterId: undefined },
    { userId: ids.gm, kind: "levelUp", characterId: b },
    { userId: ids.p2, kind: "levelUp", characterId: b },
  ]);
  return { gm, p1, a, drafts, survivors };
}

describe("level-up drafts clear for every user", () => {
  useAllowlist(EMAILS);

  it("apply removes the player's and the GM's drafts for the character; other characters and kinds stay", async () => {
    const { gm, p1, a, drafts, survivors } = await setup();
    expect(await drafts()).toHaveLength(5);
    expect(await gm.mutation(api.levelUp.apply, { characterId: a, choice: CHOICE, idempotencyKey: key() })).toEqual({ level: 2 });
    expect(await drafts()).toEqual(survivors);
    expect(await p1.query(api.drafts.get, { kind: "levelUp", characterId: a })).toBeNull();
    expect(await gm.query(api.drafts.get, { kind: "levelUp", characterId: a })).toBeNull();
  });

  it("a refused apply clears nothing", async () => {
    const { p1, a, drafts } = await setup();
    let code: unknown = null;
    try {
      await p1.mutation(api.levelUp.apply, { characterId: a, choice: CHOICE, idempotencyKey: key() });
    } catch (e) {
      code = errorCode(e);
    }
    expect(code).toBe("LEVEL_UP_RULE");
    expect(await drafts()).toHaveLength(5);
  });

  it("deleting the character removes every user's draft for it; other characters and kinds stay", async () => {
    const { gm, a, drafts, survivors } = await setup();
    await gm.mutation(api.characters.remove, { characterId: a });
    expect(await drafts()).toEqual(survivors);
  });
});
