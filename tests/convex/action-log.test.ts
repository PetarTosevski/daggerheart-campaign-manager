import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { logAction } from "../../convex/lib/actionLog";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { campaignFearState, gainFear } from "../../convex/lib/fear";
import { ANCESTRIES, ARMOR, COMMUNITIES, cardsForDomains, getClass, subclassesForClass, WEAPONS } from "../../src/lib/srd/index";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { errorCode, key, useAllowlist } from "./helpers";
import { makeTest } from "./setup";

const EMAILS = "gm@example.com,p1@example.com,p2@example.com,out@example.com";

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

/** A campaign with a GM, two players who each own a character, and an outsider. */
async function setup() {
  const t = makeTest();
  const ids = await t.run(async (ctx) => ({
    gm: await ctx.db.insert("users", { email: "gm@example.com" }),
    p1: await ctx.db.insert("users", { email: "p1@example.com" }),
    p2: await ctx.db.insert("users", { email: "p2@example.com" }),
    out: await ctx.db.insert("users", { email: "out@example.com" }),
  }));
  const as = (id: string) => t.withIdentity({ subject: `${id}|s` });
  const [gm, p1, p2, out] = [as(ids.gm), as(ids.p1), as(ids.p2), as(ids.out)];
  const { campaignId } = await gm.mutation(api.campaigns.create, { frameId: "witherwild", name: "Party", idempotencyKey: key() });
  const code = await gm.mutation(api.members.rotateJoinCode, { campaignId });
  await p1.mutation(api.members.joinByCode, { code });
  await p2.mutation(api.members.joinByCode, { code });
  const a = (await p1.mutation(api.characters.create, { campaignId, draft: draft("Ash"), idempotencyKey: key() })).characterId;
  const b = (await p2.mutation(api.characters.create, { campaignId, draft: draft("Bryn"), idempotencyKey: key() })).characterId;

  /**
   * Stands in for a D5 action (no public function logs yet): changes each
   * character's sheet, gains Fear, and logs one row per character in a group.
   */
  const act = (
    actorId: Id<"users">,
    changes: { characterId: Id<"characters">; change: (s: CharacterSheet) => CharacterSheet }[],
    opts: { fear?: number; group?: boolean; undoable?: boolean; visibility?: "public" | "gm" } = {},
  ) =>
    t.run(async (ctx) => {
      const groupId = opts.group ? crypto.randomUUID() : undefined;
      const { gained } = opts.fear ? await gainFear(ctx, campaignId, opts.fear) : { gained: 0 };
      const rows: Id<"actionLog">[] = [];
      for (const [i, { characterId, change }] of changes.entries()) {
        const before = readSheet((await ctx.db.get("characters", characterId))!.sheet);
        await saveSheet(ctx, characterId, change(before));
        rows.push(
          await logAction(ctx, {
            campaignId,
            characterId,
            actorId,
            kind: "roll",
            visibility: opts.visibility ?? "public",
            summary: "rolled",
            groupId,
            before,
            ...(i === 0 && gained ? { fearDelta: gained } : {}),
            undoable: opts.undoable ?? true,
          }),
        );
      }
      return rows;
    });
  const hope = (s: CharacterSheet) => ({ ...s, hope: s.hope + 1 });
  const sheetOf = (id: Id<"characters">) => t.run(async (ctx) => readSheet((await ctx.db.get("characters", id))!.sheet));
  const fear = () => t.run(async (ctx) => (await campaignFearState(ctx, campaignId)).fear);
  const setFear = (value: number) => gm.mutation(api.fear.set, { campaignId, value, idempotencyKey: key() });
  const row = (id: Id<"actionLog">) => t.run((ctx) => ctx.db.get("actionLog", id));
  return { t, ids, gm, p1, p2, out, campaignId, a, b, act, hope, sheetOf, fear, setFear, row };
}

async function codeOf(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return errorCode(e);
  }
}

describe("actionLog.undo", () => {
  useAllowlist(EMAILS);

  it("restores the sheet, takes back the Fear and marks the row undone", async () => {
    const { ids, p1, a, act, hope, sheetOf, fear, row, t } = await setup();
    const hopeBefore = (await sheetOf(a)).hope;
    const [entryId] = await act(ids.p1, [{ characterId: a, change: hope }], { fear: 1 });
    expect(await fear()).toBe(1);

    const result = await p1.mutation(api.actionLog.undo, { entryId, idempotencyKey: key() });

    expect(result).toEqual({ undone: [entryId], fearReverted: 1 });
    expect((await sheetOf(a)).hope).toBe(hopeBefore);
    expect(await fear()).toBe(0);
    expect((await row(entryId))?.undoneAt).toBeTypeOf("number");
    expect((await row(entryId))?.undoneBy).toBe(ids.p1);
    const history = await t.run((ctx) => ctx.db.query("history").collect());
    expect(history.map((h) => h.action)).toContain("undo");
  });

  it("refuses a row that is no longer the character's latest live row, and a second undo", async () => {
    const { ids, p1, a, act, hope } = await setup();
    const [older] = await act(ids.p1, [{ characterId: a, change: hope }]);
    const [newer] = await act(ids.p1, [{ characterId: a, change: hope }]);

    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: older, idempotencyKey: key() }))).toBe("UNDO_STALE");
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: newer, idempotencyKey: key() }))).toBe("ok");
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: newer, idempotencyKey: key() }))).toBe("UNDO_STALE");
    // With the newer row undone, the older one is the latest again.
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: older, idempotencyKey: key() }))).toBe("ok");
  });

  it("refuses a row marked not undoable", async () => {
    const { ids, gm, a, act, hope } = await setup();
    const [entryId] = await act(ids.p1, [{ characterId: a, change: hope }], { undoable: false });
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId, idempotencyKey: key() }))).toBe("UNDO_STALE");
  });

  it("keeps GM Fear at 0 or more when Fear was spent since", async () => {
    const { ids, gm, a, act, hope, fear, setFear } = await setup();
    const [entryId] = await act(ids.p1, [{ characterId: a, change: hope }], { fear: 3 });
    await setFear(1);

    const result = await gm.mutation(api.actionLog.undo, { entryId, idempotencyKey: key() });

    expect(result.fearReverted).toBe(1);
    expect(await fear()).toBe(0);
  });

  it("undoes a group across two characters together, and only while each is latest", async () => {
    const { ids, gm, p2, a, b, act, hope, sheetOf, fear } = await setup();
    const before = { a: (await sheetOf(a)).hope, b: (await sheetOf(b)).hope };
    const [rowA, rowB] = await act(ids.gm, [{ characterId: a, change: hope }, { characterId: b, change: hope }], { fear: 2, group: true });

    // A newer row on one character blocks the whole group.
    const [later] = await act(ids.p2, [{ characterId: b, change: hope }]);
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: rowA!, idempotencyKey: key() }))).toBe("UNDO_STALE");
    await p2.mutation(api.actionLog.undo, { entryId: later!, idempotencyKey: key() });

    const result = await gm.mutation(api.actionLog.undo, { entryId: rowB!, idempotencyKey: key() });

    expect([...result.undone].sort()).toEqual([rowA, rowB].sort());
    expect(result.fearReverted).toBe(2);
    expect({ a: (await sheetOf(a)).hope, b: (await sheetOf(b)).hope }).toEqual(before);
    expect(await fear()).toBe(0);
  });

  it("lets only the actor or the GM undo: a player can't undo another player's row or a GM row", async () => {
    const { ids, p1, p2, a, b, act, hope } = await setup();
    const [p1Row] = await act(ids.p1, [{ characterId: a, change: hope }]);
    const [gmRow] = await act(ids.gm, [{ characterId: b, change: hope }]);
    const [secret] = await act(ids.gm, [{ characterId: b, change: hope }], { visibility: "gm" });

    expect(await codeOf(p2.mutation(api.actionLog.undo, { entryId: p1Row!, idempotencyKey: key() }))).toBe("FORBIDDEN");
    expect(await codeOf(p2.mutation(api.actionLog.undo, { entryId: gmRow!, idempotencyKey: key() }))).toBe("FORBIDDEN");
    // A GM-only row is never revealed to a player.
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: secret!, idempotencyKey: key() }))).toBe("NOT_FOUND");
  });

  it("anonymous, outsider, player and GM", async () => {
    const { t, ids, gm, p1, out, a, act, hope } = await setup();
    const [own] = await act(ids.p1, [{ characterId: a, change: hope }]);

    expect(await codeOf(t.mutation(api.actionLog.undo, { entryId: own!, idempotencyKey: key() }))).toBe("UNAUTHENTICATED");
    expect(await codeOf(out.mutation(api.actionLog.undo, { entryId: own!, idempotencyKey: key() }))).toBe("NOT_FOUND");
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: own!, idempotencyKey: key() }))).toBe("ok");

    const [another] = await act(ids.p1, [{ characterId: a, change: hope }]);
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: another!, idempotencyKey: key() }))).toBe("ok");
  });

  it("refuses a rest row: rests.undo also reopens the rest (review L4)", async () => {
    const { t, ids, gm, campaignId } = await setup();
    const entryId = await t.run((ctx) => logAction(ctx, { campaignId, actorId: ids.gm, kind: "rest", visibility: "public", summary: "Short rest", undoable: true }));
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId, idempotencyKey: key() }))).toBe("UNDO_USE_REST");
  });

  it("a retry with the same key returns the first result", async () => {
    const { ids, p1, a, act, hope } = await setup();
    const [entryId] = await act(ids.p1, [{ characterId: a, change: hope }], { fear: 1 });
    const idempotencyKey = key();
    const first = await p1.mutation(api.actionLog.undo, { entryId: entryId!, idempotencyKey });
    expect(await p1.mutation(api.actionLog.undo, { entryId: entryId!, idempotencyKey })).toEqual(first);
  });
});

// ---------------------------------------------------------------- D5 review fixes (R1)

const agility = { kind: "action" as const, trait: "agility" as const, modifier: 0, experienceIds: [], advantage: 0, disadvantage: 0, help: 0, attack: false, options: [] };
const ROLL = {
  kind: "action" as const,
  dice: [
    { sides: 12, value: 8, role: "hope" as const },
    { sides: 12, value: 3, role: "fear" as const },
  ],
  modifier: 0,
  total: 11,
  outcome: "successHope" as const,
  manual: false,
};

describe("actionLog.undo: nothing newer is lost (review H1, H2, M2)", () => {
  useAllowlist(EMAILS);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const hopeRoll = (who: { mutation: ReturnType<typeof makeTest>["mutation"] }, characterId: Id<"characters">) =>
    who.mutation(api.rolls.manualRoll, { characterId, values: [8, 3], roll: agility, idempotencyKey: key() });

  it("H1: a roll can't be undone after an unlogged change (applyDamage); the damage stays", async () => {
    const { gm, p1, a, sheetOf } = await setup();
    const roll = await hopeRoll(p1, a);
    later(1000);
    await gm.mutation(api.characters.applyDamage, { characterId: a, damage: 3, useArmorSlot: false, idempotencyKey: key() });
    const damaged = await sheetOf(a);

    // A roll is the GM's to undo (the player-undo rule); the unlogged change makes it stale.
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: roll.entryId, idempotencyKey: key() }))).toBe("UNDO_STALE");
    expect(await sheetOf(a)).toEqual(damaged);
  });

  it("H1: undoing newer rows one by one still works (undo's own write is not a newer change)", async () => {
    const { gm, p1, a, sheetOf } = await setup();
    const hopeBefore = (await sheetOf(a)).hope;
    const first = await hopeRoll(p1, a);
    later(1000);
    const second = await hopeRoll(p1, a);
    later(1000);
    await gm.mutation(api.actionLog.undo, { entryId: second.entryId, idempotencyKey: key() });
    later(1000);
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: first.entryId, idempotencyKey: key() }))).toBe("ok");
    expect((await sheetOf(a)).hope).toBe(hopeBefore);
  });

  it("dcm-bxp.31: an unlogged change between two logged rows makes undoing past it UNDO_STALE; the change stays", async () => {
    const { gm, p1, a, sheetOf } = await setup();
    const first = await hopeRoll(p1, a);
    later(1000);
    await gm.mutation(api.characters.applyDamage, { characterId: a, damage: 3, useArmorSlot: false, idempotencyKey: key() });
    later(1000);
    const second = await hopeRoll(p1, a);
    later(1000);
    // The newest row undoes: nothing changed after it.
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: second.entryId, idempotencyKey: key() }))).toBe("ok");
    const damaged = await sheetOf(a);
    later(1000);
    // Undoing the first would wipe the damage logged by no row: the sheet after it differs from the second's before.
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: first.entryId, idempotencyKey: key() }))).toBe("UNDO_STALE");
    expect(await sheetOf(a)).toEqual(damaged);
  });

  it("dcm-bxp.31: logged-only sequences undo one by one, and every row carries its sheet fingerprint", async () => {
    const { ids, gm, a, act, hope, sheetOf, row } = await setup();
    const hopeBefore = (await sheetOf(a)).hope;
    const [first] = await act(ids.gm, [{ characterId: a, change: hope }]);
    later(1000);
    const [second] = await act(ids.gm, [{ characterId: a, change: hope }]);
    later(1000);
    const [third] = await act(ids.gm, [{ characterId: a, change: hope }]);
    for (const id of [first, second, third]) expect((await row(id))?.sheetAfter).toBeTypeOf("string");
    for (const id of [third, second, first]) {
      later(1000);
      expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: id, idempotencyKey: key() }))).toBe("ok");
    }
    expect((await sheetOf(a)).hope).toBe(hopeBefore);
  });

  it("dcm-bxp.31: a save after the row in the same mutation moves the row's fingerprint along", async () => {
    const { t, ids, gm, campaignId, a, sheetOf } = await setup();
    const hopeBefore = (await sheetOf(a)).hope;
    const entryId = await t.run(async (ctx) => {
      const before = readSheet((await ctx.db.get("characters", a))!.sheet);
      await saveSheet(ctx, a, { ...before, hope: before.hope + 1 });
      const id = await logAction(ctx, { campaignId, characterId: a, actorId: ids.gm, kind: "roll", visibility: "public", summary: "two saves", before, undoable: true });
      await saveSheet(ctx, a, { ...before, hope: before.hope + 2 });
      return id;
    });
    later(1000);
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId, idempotencyKey: key() }))).toBe("ok");
    expect((await sheetOf(a)).hope).toBe(hopeBefore);
  });

  it("dcm-bxp.31: rows written before the fingerprint (no sheetAfter) still undo past an unlogged change, as before", async () => {
    const { t, gm, p1, a } = await setup();
    const first = await hopeRoll(p1, a);
    later(1000);
    await gm.mutation(api.characters.applyDamage, { characterId: a, damage: 3, useArmorSlot: false, idempotencyKey: key() });
    later(1000);
    const second = await hopeRoll(p1, a);
    await t.run(async (ctx) => {
      for (const id of [first.entryId, second.entryId]) await ctx.db.patch("actionLog", id, { sheetAfter: undefined });
    });
    later(1000);
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: second.entryId, idempotencyKey: key() }))).toBe("ok");
    later(1000);
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: first.entryId, idempotencyKey: key() }))).toBe("ok");
  });

  it("H2: a group is refused while a live row of its character sits between its rows", async () => {
    const { t, ids, gm, campaignId, a, b, act, hope, sheetOf } = await setup();
    /** One row of a two-step action (like a Tag Team roll, then its apply). */
    const groupRow = (characterId: Id<"characters">, groupId: string) =>
      t.run(async (ctx) => {
        const before = readSheet((await ctx.db.get("characters", characterId))!.sheet);
        await saveSheet(ctx, characterId, hope(before));
        return logAction(ctx, { campaignId, characterId, actorId: ids.gm, kind: "roll", visibility: "public", summary: "two steps", groupId, before, undoable: true });
      });
    const split = crypto.randomUUID();
    await groupRow(a, split);
    later(1000);
    await act(ids.gm, [{ characterId: a, change: hope }]);
    later(1000);
    const last = await groupRow(a, split);
    // The newest row is in the group, but undoing it would wipe the roll in between.
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: last, idempotencyKey: key() }))).toBe("UNDO_STALE");

    // Nothing in between: the two steps undo together.
    const hopeBefore = (await sheetOf(b)).hope;
    const whole = crypto.randomUUID();
    await groupRow(b, whole);
    later(1000);
    const end = await groupRow(b, whole);
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: end, idempotencyKey: key() }))).toBe("ok");
    expect((await sheetOf(b)).hope).toBe(hopeBefore);
  });

  it("the player-undo rule (user 2026-11-02): a player never undoes their roll, even at once; the GM any time", async () => {
    const { ids, gm, p1, a, act, hope } = await setup();
    const fresh = await hopeRoll(p1, a);
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: fresh.entryId, idempotencyKey: key() }))).toBe("UNDO_EXPIRED");
    later(10 * 60_000);
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: fresh.entryId, idempotencyKey: key() }))).toBe("ok");

    // A row that rolled nothing stays the player's to undo, at any age.
    const [noDice] = await act(ids.p1, [{ characterId: a, change: hope }]);
    later(10 * 60_000);
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: noDice!, idempotencyKey: key() }))).toBe("ok");
  });

  it("the rule covers death-move rows that carry dice, and a group where any row rolled", async () => {
    const { t, ids, p1, campaignId, a } = await setup();
    const entryId = await t.run((ctx) =>
      logAction(ctx, { campaignId, characterId: a, actorId: ids.p1, kind: "death", visibility: "public", summary: "Risk It All", roll: ROLL, undoable: true }),
    );
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId, idempotencyKey: key() }))).toBe("UNDO_EXPIRED");

    // A feature row without dice whose action also rolled (one group): the GM's alone.
    const groupId = crypto.randomUUID();
    const plain = await t.run(async (ctx) => {
      await logAction(ctx, { campaignId, actorId: ids.p1, kind: "roll", visibility: "public", summary: "rolled", roll: ROLL, groupId, undoable: true });
      return logAction(ctx, { campaignId, actorId: ids.p1, kind: "feature", visibility: "public", summary: "used", groupId, undoable: true });
    });
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: plain, idempotencyKey: key() }))).toBe("UNDO_EXPIRED");
  });

  it("death moves (user 2026-11-03): a player's death row without dice is the GM's alone; a waiting request stays theirs", async () => {
    const { t, ids, gm, p1, campaignId, a, row } = await setup();
    const sheet = await t.run(async (ctx) => readSheet((await ctx.db.get("characters", a))!.sheet));
    // Risk It All's split (no dice, the player's own row, a `before`).
    const split = await t.run((ctx) =>
      logAction(ctx, { campaignId, characterId: a, actorId: ids.p1, kind: "death", visibility: "public", summary: "split", before: sheet, undoable: true }),
    );
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: split, idempotencyKey: key() }))).toBe("UNDO_EXPIRED");
    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: split, idempotencyKey: key() }))).toBe("ok");

    // HD4's request row (no dice, no `before`, a death-request group): "Take it back" stays the player's.
    const request = await t.run((ctx) =>
      logAction(ctx, {
        campaignId,
        characterId: a,
        actorId: ids.p1,
        kind: "death",
        visibility: "public",
        summary: "chooses",
        groupId: `death-request:${a}:1`,
        undoable: true,
      }),
    );
    expect(await codeOf(p1.mutation(api.actionLog.undo, { entryId: request, idempotencyKey: key() }))).toBe("ok");
    expect((await row(request))?.undoneAt).toBeDefined();
  });
});

describe("dcm-bxp.31 part 3: before snapshots in their own table (review L8)", () => {
  useAllowlist(EMAILS);
  type T = Awaited<ReturnType<typeof setup>>["t"];

  /** The row's snapshot row, or null. */
  const snapshotOf = (t: T, id: Id<"actionLog">) => t.run((ctx) => ctx.db.query("actionLogSnapshots").withIndex("by_action", (q) => q.eq("actionLogId", id)).unique());

  /** Turns a row into the shape written before the move: the sheet JSON on the row, no marker, no snapshot row. */
  const unmigrate = (t: T, id: Id<"actionLog">) =>
    t.run(async (ctx) => {
      const snapshot = (await ctx.db
        .query("actionLogSnapshots")
        .withIndex("by_action", (q) => q.eq("actionLogId", id))
        .unique())!;
      await ctx.db.delete("actionLogSnapshots", snapshot._id);
      await ctx.db.patch("actionLog", id, { before: snapshot.before, hasBefore: undefined });
    });

  it("logAction writes the sheet to actionLogSnapshots, the row carries only hasBefore, and undo restores it from there", async () => {
    const { t, ids, gm, campaignId, a, act, hope, sheetOf, row } = await setup();
    const sheetBefore = await sheetOf(a);
    const [entryId] = await act(ids.p1, [{ characterId: a, change: hope }]);
    const logged = (await row(entryId))!;
    expect(logged.hasBefore).toBe(true);
    expect(logged).not.toHaveProperty("before");
    const snapshot = (await snapshotOf(t, entryId))!;
    expect(snapshot).toMatchObject({ campaignId, actionLogId: entryId, at: logged.at });
    expect(readSheet(JSON.parse(snapshot.before))).toEqual(sheetBefore);

    // The feed lists the row from the marker alone (Undo shown), never the snapshot.
    const page = await gm.query(api.feed.list, { campaignId, paginationOpts: { numItems: 10, cursor: null } });
    const listed = page.page.find((r) => r._id === entryId)!;
    expect(listed.canUndo).toBe(true);
    expect(listed).not.toHaveProperty("before");

    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId, idempotencyKey: key() }))).toBe("ok");
    expect(await sheetOf(a)).toEqual(sheetBefore);
  });

  it("a row not migrated yet (legacy `before` on the row) still undoes, through the fallback", async () => {
    const { t, ids, gm, a, act, hope, sheetOf } = await setup();
    const sheetBefore = await sheetOf(a);
    const [entryId] = await act(ids.p1, [{ characterId: a, change: hope }]);
    await unmigrate(t, entryId);
    expect(await snapshotOf(t, entryId)).toBeNull();

    expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId, idempotencyKey: key() }))).toBe("ok");
    expect(await sheetOf(a)).toEqual(sheetBefore);
  });

  it("the unlogged-gap check (part 1) reads an unmigrated next row's legacy `before` too", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    try {
      const { t, ids, gm, a, act, hope, sheetOf } = await setup();
      const [first] = await act(ids.gm, [{ characterId: a, change: hope }]);
      vi.setSystemTime(Date.now() + 1000);
      await gm.mutation(api.characters.applyDamage, { characterId: a, damage: 3, useArmorSlot: false, idempotencyKey: key() });
      vi.setSystemTime(Date.now() + 1000);
      const [second] = await act(ids.gm, [{ characterId: a, change: hope }]);
      await unmigrate(t, second);
      vi.setSystemTime(Date.now() + 1000);
      expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: second, idempotencyKey: key() }))).toBe("ok");
      const damaged = await sheetOf(a);
      vi.setSystemTime(Date.now() + 1000);
      expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: first, idempotencyKey: key() }))).toBe("UNDO_STALE");
      expect(await sheetOf(a)).toEqual(damaged);
    } finally {
      vi.useRealTimers();
    }
  });

  it("migrations/actionLogSnapshots:moveBefore moves legacy snapshots and unsets the field; a dry run commits nothing; a rerun changes nothing", async () => {
    vi.useFakeTimers();
    try {
      const { t, ids, gm, a, b, act, hope, sheetOf, row } = await setup();
      const sheetA = await sheetOf(a);
      const sheetB = await sheetOf(b);
      const group = await act(
        ids.gm,
        [
          { characterId: a, change: hope },
          { characterId: b, change: hope },
        ],
        { group: true },
      );
      const legacyJson = (await snapshotOf(t, group[0]!))!.before;
      for (const id of group) await unmigrate(t, id);
      const run = async (dryRun?: true) => {
        await t.mutation(internal.migrations.run.run, { fn: "migrations/actionLogSnapshots:moveBefore", reset: true, ...(dryRun ? { dryRun } : {}) });
        await t.finishAllScheduledFunctions(vi.runAllTimers);
      };
      const count = () => t.run(async (ctx) => (await ctx.db.query("actionLogSnapshots").collect()).length);

      await run(true);
      expect((await row(group[0]!))?.before).toBe(legacyJson);
      expect(await count()).toBe(0);

      await run();
      for (const id of group) {
        const moved = (await row(id))!;
        expect(moved).not.toHaveProperty("before");
        expect(moved.hasBefore).toBe(true);
      }
      expect((await snapshotOf(t, group[0]!))!.before).toBe(legacyJson);
      expect(await count()).toBe(2);
      await run();
      expect(await count()).toBe(2);

      expect(await codeOf(gm.mutation(api.actionLog.undo, { entryId: group[0]!, idempotencyKey: key() }))).toBe("ok");
      expect(await sheetOf(a)).toEqual(sheetA);
      expect(await sheetOf(b)).toEqual(sheetB);
    } finally {
      vi.useRealTimers();
    }
  });
});
