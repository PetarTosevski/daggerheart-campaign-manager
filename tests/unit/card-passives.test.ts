import { describe, expect, it } from "vitest";

import { derivedDefense, derivedThresholds, derivedTraits } from "@/lib/domain/characters/derived";
import { withEffects } from "@/lib/domain/characters/effects";
import { DOMAIN_CARDS } from "@/lib/srd/domain-cards";

// dcm-i4h8: the passive domain cards in the loadout count in Evasion, Armor Score, thresholds and traits.

const traits = { agility: 2, strength: 1, finesse: 0, instinct: 0, presence: 0, knowledge: -1 };
/** Level 1, Chainmail Armor (base thresholds 7/15, Armor Score 4, "-1 to Evasion"; CB p.126). */
const armored = { level: 1, evasion: 10, primaryWeaponId: "broadsword", armorId: "chainmail-armor", proficiency: 1, traits, stress: 0, stressMax: 6 };
const bare = { ...armored, armorId: undefined };
const holding = (...loadout: string[]) => ({ domainCards: { owned: loadout, loadout } });
/** `cardId` with three more cards of its domain: the "4 or more" of the Touched cards. */
const touched = (cardId: string) => {
  const domain = DOMAIN_CARDS.find((c) => c.id === cardId)!.domain;
  const quiet = { blade: ["whirlwind", "get-back-up", "reckless"], splendor: ["bolt-beacon", "mending-touch", "reassurance"], valor: ["forceful-push", "i-am-your-shield", "body-basher"], bone: ["deft-maneuvers", "i-see-it-coming", "ferocity"] }[domain as "blade" | "splendor" | "valor" | "bone"];
  for (const id of quiet) expect([id, DOMAIN_CARDS.find((c) => c.id === id)?.domain]).toEqual([id, domain]);
  return { four: holding(cardId, ...quiet), three: holding(cardId, ...quiet.slice(1)) };
};
const score = (s: Parameters<typeof derivedDefense>[0]) => derivedDefense(s, [], undefined).armorScore;
const evasion = (s: Parameters<typeof derivedDefense>[0]) => derivedDefense(s, [], undefined).evasion;
const thresholds = (s: Parameters<typeof derivedThresholds>[0]) => derivedThresholds(s, undefined);

describe("Bare Bones (CB p.341)", () => {
  it("sets the base Armor Score to 3 + Strength and the base thresholds by tier; the level still adds", () => {
    expect(score(bare)).toBe(0);
    expect(score({ ...bare, ...holding("bare-bones") })).toBe(4);
    expect(thresholds({ ...bare, ...holding("bare-bones") })).toEqual({ major: 10, severe: 20 });
    expect(thresholds({ ...bare, level: 5, ...holding("bare-bones") })).toEqual({ major: 18, severe: 36 });
    expect(thresholds(bare)).toEqual({ major: 1, severe: 2 });
  });

  it("does nothing while armor is worn or in the vault", () => {
    expect(score({ ...armored, ...holding("bare-bones") })).toBe(score(armored));
    expect(thresholds({ ...armored, ...holding("bare-bones") })).toEqual(thresholds(armored));
    expect(score({ ...bare, domainCards: { owned: ["bare-bones"], loadout: [] } })).toBe(0);
  });

  it("reads Strength after effects, and other bonuses add on top", () => {
    const strong = { ...bare, ...holding("bare-bones"), effects: [{ id: "x", source: "Test", text: "", until: "rest" as const, mods: { trait: { id: "strength" as const, delta: 1 } } }] };
    expect(score(withEffects(strong))).toBe(5);
    // Galapa's Shell: + Proficiency to both thresholds (CB p.61).
    expect(thresholds({ ...bare, ...holding("bare-bones"), ancestry: { kind: "single", id: "galapa" } })).toEqual({ major: 11, severe: 21 });
  });
});

describe("the other passive cards", () => {
  it("Armorer needs armor; Fortified Armor too", () => {
    expect(score({ ...armored, ...holding("armorer") })).toBe(5);
    expect(score({ ...bare, ...holding("armorer") })).toBe(0);
    expect(thresholds({ ...armored, ...holding("fortified-armor") })).toEqual({ major: 10, severe: 18 });
    expect(thresholds({ ...bare, ...holding("fortified-armor") })).toEqual({ major: 1, severe: 2 });
  });

  it("Rise Up adds Proficiency to Severe only; Eldritch Flesh +1 to both per marked Stress", () => {
    expect(thresholds({ ...armored, proficiency: 3, ...holding("rise-up") })).toEqual({ major: 8, severe: 19 });
    expect(thresholds({ ...armored, stress: 3, ...holding("eldritch-flesh") })).toEqual({ major: 11, severe: 19 });
  });

  it("Untouchable adds half of Agility, rounded up (CB p.107), and never lowers Evasion (user ruling 2026-12-27)", () => {
    const at = (agility: number) => evasion({ ...armored, traits: { ...traits, agility }, ...holding("untouchable") }) - evasion(armored);
    expect([at(0), at(1), at(2), at(3), at(-1), at(-3)]).toEqual([0, 1, 1, 2, 0, 0]);
  });

  it("the Touched cards need four cards of their domain", () => {
    const blade = touched("blade-touched");
    expect(thresholds({ ...armored, ...blade.four }).severe).toBe(20);
    expect(thresholds({ ...armored, ...blade.three }).severe).toBe(16);
    expect(thresholds({ ...armored, ...touched("splendor-touched").four })).toEqual({ major: 8, severe: 19 });
    expect(score({ ...armored, ...touched("valor-touched").four })).toBe(5);
    const bone = touched("bone-touched");
    expect(derivedTraits({ ...armored, ...bone.four }).agility).toBe(3);
    expect(derivedTraits({ ...armored, ...bone.three }).agility).toBe(2);
  });

  it("a bonus that hangs on the scene never counts (Shadowhunter in low light), nor do attack or damage", () => {
    expect(evasion({ ...armored, ...holding("shadowhunter") })).toBe(evasion(armored));
  });
});
