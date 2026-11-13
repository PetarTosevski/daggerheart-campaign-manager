/**
 * dcm-h5c2 (with dcm-wli0, E1.4a / E1.4b, E7.4 dcm-1alq): a condition an adversary feature puts on a PC with an end the
 * server runs is stored with its `ac:` marker and ends by itself, through the real mutations, so the GM gets no
 * "X on Y ends when ..." line for it.
 *
 * Book: Encumber (CB p.218) "Restrained ... until the Swarm takes Major damage or more" (`endsOnCaster: ["majorDamage"]`);
 * Rattled (HF) "until they roll with Hope" (`endsOnRoll`).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import type { AdversaryFeatureEffect } from "../../src/lib/domain/adversary-effects/types";
import { ADVERSARY_EFFECTS } from "../../src/lib/srd/adversary-effects/index";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import { allowWorldEmails, buildWorld } from "./authz/world";
import { key } from "./helpers";

allowWorldEmails();

// Test-only entries added to an SRD adversary's table (the server reads ADVERSARY_EFFECTS); removed after each test.
const patched: { id: string; list: readonly AdversaryFeatureEffect[] | undefined }[] = [];
function addEffect(adversaryId: string, effect: AdversaryFeatureEffect) {
  const map = ADVERSARY_EFFECTS as Map<string, readonly AdversaryFeatureEffect[]>;
  patched.push({ id: adversaryId, list: map.get(adversaryId) });
  map.set(adversaryId, [...(map.get(adversaryId) ?? []), effect]);
}
afterEach(() => {
  const map = ADVERSARY_EFFECTS as Map<string, readonly AdversaryFeatureEffect[]>;
  for (const p of patched.reverse()) {
    if (p.list === undefined) map.delete(p.id);
    else map.set(p.id, p.list);
  }
  patched.length = 0;
  vi.restoreAllMocks();
});

/** The server's dice show `values` in turn while the test runs. */
function serverDice(...values: number[]) {
  let i = 0;
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView | null>(buf: T): T => {
    if (buf instanceof Uint32Array) buf.fill(values[i++ % values.length]! - 1);
    return buf;
  });
}

async function arena(adversaryId: string) {
  const w = await buildWorld();
  const { t, campaignId } = w;
  const gm = w.as("gm");
  const player = w.as("player");
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const now = Date.now();
  const { instanceId, tokenId } = await t.run(async (ctx) => {
    await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "pc", characterId: w.characterA }, side: "pc", x: 5, y: 10, face: 0 });
    const encounterId = await ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
    const instanceId = await ctx.db.insert("encounterAdversaries", {
      campaignId,
      encounterId,
      source: { kind: "srd", adversaryId },
      label: "Swarm",
      order: 0,
      summoned: false,
      // Difficulty 1: every attack hits; Major 1: any damage is Major or more; Severe out of reach.
      stats: { difficulty: 1, major: 1, severe: 200, hpMax: 10, stressMax: 4 },
      hp: 0,
      stress: 0,
      defeated: false,
      conditions: [],
      tags: [],
      spotlights: 0,
      spotlightTurn: 0,
      updatedAt: now,
    });
    const tokenId = await ctx.db.insert("combatTokens", { campaignId, mapId, size: 1, light: "none", revealedTo: [], ref: { kind: "adversary", adversaryId: instanceId }, side: "enemy", x: 6, y: 10, face: Math.PI });
    return { instanceId, tokenId };
  });
  const sheet = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", w.characterA))!.sheet));
  await t.run(async (ctx) => {
    const s = readSheet((await ctx.db.get("characters", w.characterA))!.sheet);
    await saveSheet(ctx, w.characterA, { ...s, hp: 0, stress: 0, hope: 3, effects: [], conditions: [] });
  });
  const attack = async (by: "player" | "gm" = "player") => {
    const r = (await (by === "gm" ? gm : player).mutation(api.combatActions.attack, { campaignId, characterId: w.characterA, mapId, targetTokenIds: [tokenId], slot: "primary", modifier: 0, experienceIds: [], advantage: 0, disadvantage: 0, help: 0, options: [], idempotencyKey: key() } as never)) as { status: string };
    expect(r.status).toBe("resolved");
  };
  const gmLines = () => t.run(async (ctx) => (await ctx.db.query("actionLog").collect()).filter((r) => r.visibility === "gm").map((r) => r.summary));
  return { w, gm, campaignId, instanceId, sheet, attack, gmLines };
}

const markers = (s: CharacterSheet) => s.effects.filter((e) => e.id.startsWith("ac:"));

describe("dcm-h5c2: adversary-given PC conditions end by themselves", () => {
  it("endsOnCaster: Encumber's Restrained is stored with its marker and ends when a PC's attack deals the Swarm Major damage", async () => {
    const a = await arena("tangle-bramble-swarm");
    const res = await a.gm.mutation(api.adversaryActions.useFeature, { campaignId: a.campaignId, instanceId: a.instanceId, feature: "Encumber", targets: [], trigger: { subjectId: a.w.characterA }, idempotencyKey: key() });
    expect(res.status).toBe("resolved");
    const held = await a.sheet();
    expect(held.conditions).toContain("restrained");
    expect(markers(held)).toHaveLength(1);
    expect(markers(held)[0]!.text).toMatch(/^Restrained until Swarm takes Major damage or more; condition: restrained; ends: /);
    // The GM is not told what the stored marker already runs.
    expect((await a.gmLines()).some((l) => / on .* ends when /.test(l))).toBe(false);

    serverDice(6, 3);
    await a.attack();
    const after = await a.sheet();
    expect(after.conditions).not.toContain("restrained");
    expect(markers(after)).toEqual([]);
  });

  it("endsOnRoll: Rattled (until they roll with Hope) is stored with its marker; a roll with Fear keeps it, one with Hope ends it", async () => {
    addEffect("tangle-bramble-swarm", {
      adversaryId: "tangle-bramble-swarm",
      feature: "Test Rattle",
      uses: [
        {
          id: "main",
          activation: { kind: "action" },
          needsSpotlight: false,
          targets: { side: "enemy", range: "unlimited", count: { kind: "one" } },
          steps: [{ kind: "condition", to: "targets", condition: { kind: "tag", tag: "Rattled" }, duration: "manual", endsWhen: "they roll with Hope", endsOnRoll: { roll: "action", result: "withHope" } }],
        },
      ],
    });
    const a = await arena("tangle-bramble-swarm");
    const res = await a.gm.mutation(api.adversaryActions.useFeature, { campaignId: a.campaignId, instanceId: a.instanceId, feature: "Test Rattle", targets: [a.w.characterA], idempotencyKey: key() });
    expect(res.status).toBe("resolved");
    const held = await a.sheet();
    expect(markers(held)).toHaveLength(1);
    expect(markers(held)[0]!.text).toMatch(/^Rattled until they roll with Hope; condition: Rattled; ends: /);
    const rattled = (s: CharacterSheet) => s.effects.some((e) => !e.id.startsWith("ac:") && e.text.split("; ")[0] === "Rattled");
    expect(rattled(held)).toBe(true);
    expect((await a.gmLines()).some((l) => / on .* ends when /.test(l))).toBe(false);

    // Hope die 3, Fear die 6: a roll with Fear; Rattled stays.
    serverDice(3, 6);
    await a.attack();
    const kept = await a.sheet();
    expect(markers(kept)).toHaveLength(1);
    expect(rattled(kept)).toBe(true);

    // Hope die 6, Fear die 3: a roll with Hope; Rattled and its marker go (the GM rolls it: the roll with Fear gave them
    // the spotlight).
    serverDice(6, 3);
    await a.attack("gm");
    const after = await a.sheet();
    expect(markers(after)).toEqual([]);
    expect(rattled(after)).toBe(false);
  });
});
