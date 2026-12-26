// Plan homebrew HB20: the photo import on the server. `photoImport.read` matches the names Claude read to the campaign's
// homebrew; `create` saves a sheet with homebrew ids under the shared rules. fetch is stubbed: no test reaches the API.
// The matching rules: tests/unit/homebrew/import.test.ts. docs/tasks/TASK-HB20.md.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readSheet } from "../../convex/lib/characterSheet";
import { SHEET_READING_JSON_SCHEMA, type SheetWire } from "../../src/lib/import/sheet-photo";
import { messagesResponse, validDraft, warriorReading } from "../fixtures/photo-import";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { errorCode, imageBlob, key } from "./helpers";

const wire = {
  ...warriorReading,
  traits: { ...warriorReading.traits, instinct: 0 },
  experiences: [{ name: "Sellsword", value: 2 }],
  domainCards: ["Tempest Dance", "Reckless", "Vitality"],
  primaryWeapon: "Oathblade",
  armor: "",
  advancements: [],
  markedTraits: [],
  photos: [],
  unreadable: [],
  uncertain: [],
} as unknown as SheetWire;

async function world() {
  const w = await buildWorld();
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
  const gm = w.as("gm");
  const { campaignId, t } = w;
  const tempest = await gm.mutation(api.homebrewCards.create, { campaignId, basedOn: "whirlwind", mode: "replace", idempotencyKey: key() });
  await gm.mutation(api.homebrewCards.update, { campaignId, entryId: tempest.entryId, version: 1, change: { field: "name", value: "Tempest Dance" } });
  const reckless = await gm.mutation(api.homebrewCards.create, { campaignId, basedOn: "reckless", mode: "beside", idempotencyKey: key() });
  const gone = await gm.mutation(api.homebrewCards.create, { campaignId, basedOn: "vitality", mode: "beside", idempotencyKey: key() });
  await gm.mutation(api.homebrewCards.archive, { campaignId, entryId: gone.entryId, version: 1 });
  const blade = await gm.mutation(api.homebrewItems.create, { campaignId, kind: "weapon", basedOn: "advanced-broadsword", mode: "beside", idempotencyKey: key() });
  await gm.mutation(api.homebrewItems.update, { campaignId, entryId: blade.entryId, version: 1, change: { field: "name", value: "Oathblade" } });
  const photo = async () => {
    const storageId = await t.run(async (ctx) => {
      const id = await ctx.storage.store(imageBlob("image/jpeg", 64));
      await (ctx.db as unknown as { patch: (id: Id<"_storage">, value: { contentType: string }) => Promise<void> }).patch(id, { contentType: "image/jpeg" });
      return id;
    });
    expect(await gm.mutation(api.photoImport.claim, { campaignId, storageId })).toEqual({ ok: true });
  };
  return { w, t, gm, campaignId, tempest, reckless, gone, blade, photo };
}

describe("photo import with homebrew", () => {
  allowWorldEmails();
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "test-key";
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(messagesResponse(wire)), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
    vi.unstubAllGlobals();
  });

  it("read matches the campaign's entries with one call, whose request holds no homebrew", async () => {
    const a = await world();
    await a.photo();
    const result = await a.gm.action(api.photoImport.read, { campaignId: a.campaignId });
    expect(result.draft).toMatchObject({ domainCards: ["whirlwind", "reckless", "vitality"], primaryWeaponId: `hb-${a.blade.key}` });
    // Only Reckless has a live homebrew namesake: the archived Vitality copy raises no doubt.
    expect(result.uncertain).toEqual(["domainCards"]);
    expect(result.unmatched).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = String(fetchMock.mock.calls[0]![1]?.body);
    expect(sent).not.toMatch(/Tempest|Oathblade|homebrew/i);
    expect((JSON.parse(sent) as { output_config: { format: { schema: unknown } } }).output_config.format.schema).toEqual(SHEET_READING_JSON_SCHEMA);
  });

  it("the matching context holds live cards, weapons and armor without effects, and nothing with the switch off", async () => {
    const a = await world();
    const context = () => a.t.query(internal.photoImport.readContext, { userId: a.w.users.gm, campaignId: a.campaignId });
    const { homebrew } = await context();
    expect(homebrew.cards.map((c) => c.key).sort()).toEqual([a.reckless.key, a.tempest.key].sort());
    expect(homebrew.items.map((i) => i.key)).toEqual([a.blade.key]);
    expect(JSON.stringify(homebrew)).not.toContain('"effects"');
    await a.t.run(async (ctx) => {
      const row = (await ctx.db.query("featureSwitches").collect()).find((r) => r.key === "homebrew")!;
      await ctx.db.patch("featureSwitches", row._id, { mode: "off" });
    });
    expect((await context()).homebrew).toEqual({ cards: [], items: [] });
  });

  it("create saves homebrew ids; an archived card and a replacing copy's own id are refused", async () => {
    const a = await world();
    const draft = (card: string) => validDraft({ domainCards: ["get-back-up", "whirlwind", card, "scramble", "deadly-focus", "vitality"], primaryWeaponId: `hb-${a.blade.key}` });
    const create = (card: string) => a.gm.mutation(api.photoImport.create, { campaignId: a.campaignId, draft: draft(card), idempotencyKey: key() });
    const { characterId } = await create(`hb-${a.reckless.key}`);
    const sheet = await a.t.run(async (ctx) => readSheet((await ctx.db.get("characters", characterId))!.sheet));
    expect(sheet.primaryWeaponId).toBe(`hb-${a.blade.key}`);
    expect(sheet.domainCards.owned).toContain(`hb-${a.reckless.key}`);
    const refused = (card: string) => create(card).then(() => "ok", (e: unknown) => errorCode(e));
    expect(await refused(`hb-${a.gone.key}`)).toBe("PHOTO_IMPORT_RULE");
    expect(await refused(`hb-${a.tempest.key}`)).toBe("PHOTO_IMPORT_RULE");
  });
});
