// Plan homebrew LT2: loot and consumables in the inventory (convex/inventory.ts). Adding sends one intent (ref, count)
// and stacks on the entry's line; a character carries at most five of one consumable (CB p.132: "You can carry up to
// five of each consumable at a time"); Use removes one, posts the text to the feed and undo gives it back; the GM
// gives to any character of the campaign; the campaign's copies stand in for the book's entries. Role checks:
// tests/convex/authz/inventory-loot.entries.ts. docs/tasks/TASK-LT2.md.
//
// Expected values: Minor Health Potion (CB p.132): consumable, "Clear 1d4 HP." Premium Bedroll (CB p.129): item.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { readSheet } from "../../convex/lib/characterSheet";
import { allowWorldEmails, buildWorld, type World } from "./authz/world";
import { errorCode, key } from "./helpers";

const fail = (p: Promise<unknown>) => p.then(() => "ok", (e: unknown) => errorCode(e));

async function world() {
  const w = await buildWorld();
  const player = w.as("player");
  const gm = w.as("gm");
  const sheet = () => w.t.run(async (ctx) => readSheet((await ctx.db.get("characters", w.characterA))!.sheet));
  const add = (ref: string, count: number) => player.mutation(api.inventory.add, { characterId: w.characterA, ref, count, idempotencyKey: key() });
  const use = (itemId: string) => player.mutation(api.inventory.use, { characterId: w.characterA, itemId, idempotencyKey: key() });
  const feed = () => w.t.run((ctx) => ctx.db.query("actionLog").withIndex("by_campaign_at", (q) => q.eq("campaignId", w.campaignId)).order("desc").take(5));
  return { w, player, gm, sheet, add, use, feed };
}

async function switchOn(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
}

describe("inventory: loot and consumables", () => {
  allowWorldEmails();

  it("adds by ref and count, stacks on the line, and caps a consumable at five", async () => {
    const a = await world();
    const before = (await a.sheet()).inventory.length;
    const { itemId } = await a.add("minor-health-potion", 2);
    expect((await a.sheet()).inventory.find((l) => l.id === itemId)).toMatchObject({ name: "Minor Health Potion", ref: "minor-health-potion", count: 2 });
    expect((await a.add("minor-health-potion", 3)).itemId).toBe(itemId);
    expect((await a.sheet()).inventory.find((l) => l.id === itemId)?.count).toBe(5);
    expect(await fail(a.add("minor-health-potion", 1))).toBe("INVALID");
    expect(await fail(a.add("minor-health-potion", 0))).toBe("INVALID");
    expect(await fail(a.add("no-such-thing", 1))).toBe("INVALID");
    // A reusable item is not capped at five.
    await a.add("premium-bedroll", 6);
    expect((await a.sheet()).inventory.length).toBe(before + 2);
    // Plain-text lines work as before.
    await a.player.mutation(api.characters.addInventory, { characterId: a.w.characterA, name: "Lantern" });
    expect((await a.sheet()).inventory.at(-1)).toEqual({ id: expect.any(String), name: "Lantern" });
  });

  it("Use removes one, posts the text, and undo gives it back; the last one removes the line", async () => {
    const a = await world();
    const { itemId } = await a.add("minor-health-potion", 2);
    await a.use(itemId);
    expect((await a.sheet()).inventory.find((l) => l.id === itemId)?.count).toBe(1);
    const [row] = await a.feed();
    expect(row).toMatchObject({ kind: "feature", visibility: "public", summary: "Ash used Minor Health Potion: Clear 1d4 HP.", undoable: true });

    await a.player.mutation(api.actionLog.undo, { entryId: row!._id, idempotencyKey: key() });
    expect((await a.sheet()).inventory.find((l) => l.id === itemId)?.count).toBe(2);

    await a.use(itemId);
    await a.use(itemId);
    expect((await a.sheet()).inventory.some((l) => l.id === itemId)).toBe(false);
    expect(await fail(a.use(itemId))).toBe("NOT_FOUND");

    const bedroll = await a.add("premium-bedroll", 1);
    expect(await fail(a.use(bedroll.itemId))).toBe("INVALID");
  });

  it("the GM gives to a character of the campaign, posted and undoable; the five-cap holds", async () => {
    const a = await world();
    const give = (count: number) => a.gm.mutation(api.inventory.give, { campaignId: a.w.campaignId, characterId: a.w.characterA, ref: "minor-health-potion", count, idempotencyKey: key() });
    const { itemId } = await give(4);
    expect((await a.sheet()).inventory.find((l) => l.id === itemId)?.count).toBe(4);
    const [row] = await a.feed();
    expect(row).toMatchObject({ summary: "Ash received 4 × Minor Health Potion", undoable: true });
    expect(await fail(give(2))).toBe("INVALID");
    await a.gm.mutation(api.actionLog.undo, { entryId: row!._id, idempotencyKey: key() });
    expect((await a.sheet()).inventory.some((l) => l.id === itemId)).toBe(false);
  });

  it("the campaign's copies stand in for the book's entries; archived ones leave the list but stay usable", async () => {
    const a = await world();
    await switchOn(a.w);
    const copy = await a.gm.mutation(api.homebrewItems.create, { campaignId: a.w.campaignId, kind: "loot", basedOn: "minor-health-potion", mode: "replace", idempotencyKey: key() });
    await a.gm.mutation(api.homebrewItems.update, { campaignId: a.w.campaignId, entryId: copy.entryId, version: 1, change: { field: "name", value: "Red Tonic" } } as never);
    const { itemId } = await a.add("minor-health-potion", 1);
    expect((await a.sheet()).inventory.find((l) => l.id === itemId)).toMatchObject({ name: "Red Tonic", ref: "minor-health-potion" });

    const made = await a.gm.mutation(api.homebrewItems.createNew, {
      campaignId: a.w.campaignId,
      item: { kind: "loot", name: "Ember Draught", lootKind: "consumable", text: "Clear a Stress." },
      idempotencyKey: key(),
    } as never);
    const ember = `hb-${made.key}`;
    const held = await a.add(ember, 1);
    await a.gm.mutation(api.homebrewItems.archive, { campaignId: a.w.campaignId, entryId: made.entryId, version: 1 } as never);
    expect(await fail(a.add(ember, 1))).toBe("INVALID");
    await a.use(held.itemId);
    expect((await a.feed())[0]?.summary).toBe("Ash used Ember Draught: Clear a Stress.");
  });
});
