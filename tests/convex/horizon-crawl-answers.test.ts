// The user's 2026-10-30 answers on the Horizon hex crawl (dcm-bxp.17; docs/tasks/TASK-RB4-HEX-CRAWL.md): overtaken
// regions, the GM's pick between tied sanctuaries, collecting outside the sanctuary's hex, and region shapes.
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import { hexToPixel, type Hex } from "../../src/lib/world/hex";
import { regionKey } from "../../src/lib/world/hex-crawl";
import { initialHexCrawl, WORLD_MAPS } from "../../src/lib/world/map-state";
import { errorCode, key, useAllowlist } from "./helpers";
import { makeTest } from "./setup";

const GM = "gm@example.com";

describe("Horizon hex crawl: the 2026-10-30 answers (dcm-bxp.17)", () => {
  useAllowlist(GM);

  async function setup() {
    const t = makeTest();
    const gmId = await t.run((ctx) => ctx.db.insert("users", { email: GM, emailVerificationTime: 1 }));
    const gm = t.withIdentity({ subject: `${gmId}|s` });
    const { campaignId } = await gm.mutation(api.campaigns.create, { frameId: "journey-to-horizon", name: "Valloren", idempotencyKey: key() });
    const { width, height } = WORLD_MAPS["journey-to-horizon"];
    const sanctuaryAt = async (h: Hex) => {
      const p = hexToPixel(h, initialHexCrawl().grid);
      const { id } = await gm.mutation(api.maps.addToken, { campaignId, type: "sanctuary", x: (p.x / width) * 100, y: (p.y / height) * 100, idempotencyKey: key() });
      await gm.mutation(api.trackers.horizon.setEcho, { campaignId, tokenId: id, hasEcho: true, idempotencyKey: key() });
      return id;
    };
    const place = (h: Hex) => gm.mutation(api.maps.placePartyHex, { campaignId, ...h });
    const paint = (h: Hex, region: string | null) => gm.mutation(api.maps.updateHex, { campaignId, ...h, patch: { region } });
    const crawl = async () => {
      const view = await gm.query(api.trackers.horizon.crawl, { campaignId });
      if (view.role !== "gm") throw new Error("expected the GM view");
      return view;
    };
    return { t, gm, campaignId, sanctuaryAt, place, paint, crawl };
  }

  it("moving into an overtaken region is refused until the GM overrides", async () => {
    const { t, gm, campaignId, place, paint } = await setup();
    const region = await gm.mutation(api.trackers.horizon.generateRegion, { campaignId, name: "The Maw", idempotencyKey: key() });
    await t.run(async (ctx) => {
      const rows = await ctx.db
        .query("frameTrackers")
        .withIndex("by_campaign_key", (q) => q.eq("campaignId", campaignId).eq("key", regionKey(region.id)))
        .collect();
      await ctx.db.patch(rows[0]!._id, { data: { ...rows[0]!.data, impassable: true } });
    });
    await place({ q: 10, r: 10 });
    await paint({ q: 11, r: 10 }, "The Maw");
    const move = (h: Hex, override?: boolean) =>
      gm.mutation(api.maps.moveToHex, { campaignId, ...h, terrain: 2, travelMode: "land", ...(override !== undefined ? { override } : {}), idempotencyKey: key() });
    expect(errorCode(await move({ q: 11, r: 10 }).catch((e) => e))).toBe("TRACKER_RULE");
    expect((await gm.query(api.maps.get, { campaignId })).state.hexCrawl?.party).toEqual({ q: 10, r: 10 });
    // A passable neighbour needs no override.
    await move({ q: 10, r: 11 });
    await place({ q: 10, r: 10 });
    await move({ q: 11, r: 10 }, true);
    expect((await gm.query(api.maps.get, { campaignId })).state.hexCrawl?.party).toEqual({ q: 11, r: 10 });
  });

  it("Locate Soul Echoes: tied sanctuaries go to the GM's pick; one nearest needs none", async () => {
    const { gm, campaignId, sanctuaryAt, place, crawl } = await setup();
    const locate = (tokenId?: number) =>
      gm.mutation(api.trackers.horizon.locateEchoes, { campaignId, seekersAlerted: false, ...(tokenId !== undefined ? { tokenId } : {}), idempotencyKey: key() });
    await place({ q: 10, r: 10 });
    const east = await sanctuaryAt({ q: 12, r: 10 });
    const west = await sanctuaryAt({ q: 8, r: 10 });
    const far = await sanctuaryAt({ q: 10, r: 15 });
    const asked = await locate();
    const ties = asked.ties;
    if (ties === undefined) throw new Error("expected a tie");
    expect(ties.map((x) => x.tokenId)).toEqual([east, west]);
    expect(new Set(ties.map((x) => x.bearing)).size).toBe(2);
    expect((await crawl()).located).toBeNull();
    // Only one of the tied sanctuaries can be picked.
    expect(errorCode(await locate(far).catch((e) => e))).toBe("INVALID");
    const westBearing = ties.find((x) => x.tokenId === west)!.bearing;
    expect(await locate(west)).toEqual({ bearing: westBearing });
    expect((await crawl()).located).toMatchObject({ tokenId: west, bearing: westBearing });
    // With the tie broken on the map (the western Echo collected), the bearing comes straight back.
    await gm.mutation(api.trackers.horizon.collectEcho, { campaignId, tokenId: west, confirmOutside: true, idempotencyKey: key() });
    expect(await locate()).toEqual({ bearing: ties.find((x) => x.tokenId === east)!.bearing });
  });

  it("Collect Echo away from the sanctuary's hex warns first and collects on confirm", async () => {
    const { gm, campaignId, sanctuaryAt, place, crawl } = await setup();
    const collect = (tokenId: number, confirmOutside?: boolean) =>
      gm.mutation(api.trackers.horizon.collectEcho, { campaignId, tokenId, ...(confirmOutside !== undefined ? { confirmOutside } : {}), idempotencyKey: key() });
    const away = await sanctuaryAt({ q: 12, r: 10 });
    const here = await sanctuaryAt({ q: 10, r: 10 });
    await place({ q: 10, r: 10 });
    expect(await collect(away)).toEqual({ outside: true, sanctuary: "Sanctuary" });
    expect((await crawl()).echoes.every((e) => !e.collected)).toBe(true);
    expect((await gm.query(api.trackers.horizon.get, { campaignId })).echoesCollected).toBe(1);
    expect(await collect(away, true)).toMatchObject({ previousValue: 1, newValue: 2 });
    // In the sanctuary's own hex there is nothing to confirm.
    expect(await collect(here)).toMatchObject({ previousValue: 2, newValue: 3 });
    expect((await crawl()).echoes.every((e) => e.collected)).toBe(true);
  });

  it("the sanctuary roll lands in the marker's notes; the name roll stores nothing", async () => {
    const { gm, campaignId, sanctuaryAt } = await setup();
    const id = await sanctuaryAt({ q: 12, r: 10 });
    const token = async (tokenId: number) => (await gm.query(api.maps.get, { campaignId })).state.tokens.find((x) => x.id === tokenId)!;
    await gm.mutation(api.maps.updateToken, { campaignId, id, patch: { notes: "Old shrine." } });
    const { lines } = await gm.mutation(api.trackers.horizon.generateSanctuary, { campaignId, tokenId: id, idempotencyKey: key() });
    expect(lines.map((l) => l.split(" (")[0])).toEqual(["Trade & Exports", "Quirk", "Crisis", "Drive", "Political System", "Size", "Population"]);
    expect((await token(id)).notes).toBe(`Old shrine.\n\nSanctuary roll (HF p.174)\n${lines.join("\n")}`);
    // Not a sanctuary, gone, or no room in the notes: refused.
    const { id: ruin } = await gm.mutation(api.maps.addToken, { campaignId, type: "ruins", x: 10, y: 10, idempotencyKey: key() });
    const generate = (tokenId: number) => gm.mutation(api.trackers.horizon.generateSanctuary, { campaignId, tokenId, idempotencyKey: key() });
    expect(errorCode(await generate(ruin).catch((e) => e))).toBe("INVALID");
    expect(errorCode(await generate(999).catch((e) => e))).toBe("INVALID");
    await gm.mutation(api.maps.updateToken, { campaignId, id, patch: { notes: "x".repeat(1990) } });
    expect(errorCode(await generate(id).catch((e) => e))).toBe("INVALID");
    expect((await token(id)).notes).toHaveLength(1990);

    const name = await gm.mutation(api.trackers.horizon.rollSettlementName, { campaignId, idempotencyKey: key() });
    expect(name.rolls).toHaveLength(2);
    for (const r of name.rolls) expect(r >= 1 && r <= 100).toBe(true);
    expect(name.names).toHaveLength(2);
    const [a, b] = name.elements as [string[], string[]];
    expect(a.some((x) => b.some((y) => name.names[0] === `${x}${y.toLowerCase()}`))).toBe(true);
    expect((await token(id)).name).toBe("Sanctuary");
  });

  it("a region stays one piece and encircles no empty hex", async () => {
    const { gm, campaignId, paint } = await setup();
    const region = async (h: Hex) => (await gm.query(api.maps.get, { campaignId })).state.hexCrawl?.hexes.find((x) => x.q === h.q && x.r === h.r)?.region;
    // The six hexes around 20,20.
    const ring: Hex[] = [
      { q: 21, r: 20 },
      { q: 21, r: 19 },
      { q: 20, r: 19 },
      { q: 19, r: 20 },
      { q: 19, r: 21 },
      { q: 20, r: 21 },
    ];
    await paint(ring[0]!, "Fenwood");
    expect(errorCode(await paint({ q: 30, r: 30 }, "Fenwood").catch((e) => e))).toBe("INVALID");
    for (const h of ring.slice(1, 5)) await paint(h, "Fenwood");
    // The last hex would close the ring around the empty 20,20.
    expect(errorCode(await paint(ring[5]!, "Fenwood").catch((e) => e))).toBe("INVALID");
    expect(await region(ring[5]!)).toBeUndefined();
    // Taking a middle hex out would split the region; an end hex comes out.
    expect(errorCode(await paint(ring[2]!, null).catch((e) => e))).toBe("INVALID");
    expect(errorCode(await paint(ring[2]!, "Other").catch((e) => e))).toBe("INVALID");
    await paint(ring[4]!, null);
    expect(await region(ring[4]!)).toBeUndefined();
    // With the middle painted (another region), the ring may close.
    await paint(ring[4]!, "Fenwood");
    await paint({ q: 20, r: 20 }, "Hollow");
    await paint(ring[5]!, "Fenwood");
    expect(await region(ring[5]!)).toBe("Fenwood");
    // Clearing the middle would leave an empty hex encircled.
    expect(errorCode(await paint({ q: 20, r: 20 }, null).catch((e) => e))).toBe("INVALID");
    // Other fields of a painted hex still change freely.
    await gm.mutation(api.maps.updateHex, { campaignId, ...ring[0]!, patch: { explored: true, terrain: 3 } });
  });
});
