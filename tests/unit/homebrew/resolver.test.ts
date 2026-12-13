// Plan homebrew HB1: the overlay and the resolver leaves. A replacing row wins over the SRD entry under the original's
// id, a beside id resolves to its row, an archived replacing row gives the original back, and one campaign's overlay
// never answers for another's. docs/tasks/TASK-HB1.md.
import { describe, expect, it } from "vitest";

import { EFFECT_SCHEMA_VERSION, validateEffect } from "@/lib/homebrew/effect-schema/validate";
import { buildOverlay, isEmptyOverlay, NO_HOMEBREW } from "@/lib/homebrew/overlay";
import { resolveAdversary } from "@/lib/homebrew/resolve/adversary";
import { resolveAdversaryEffects, resolveAdversaryFeatureEffect } from "@/lib/homebrew/resolve/adversary-effects";
import { resolveArmor } from "@/lib/homebrew/resolve/armor";
import { resolveCard } from "@/lib/homebrew/resolve/card";
import { resolveCardEffect } from "@/lib/homebrew/resolve/card-effect";
import { resolveFeature } from "@/lib/homebrew/resolve/feature";
import { resolveFeatureEffect } from "@/lib/homebrew/resolve/feature-effect";
import { resolveLoot } from "@/lib/homebrew/resolve/loot";
import { resolveWeapon } from "@/lib/homebrew/resolve/weapon";
import {
  HOMEBREW_SCHEMA_VERSION,
  type HomebrewAdversaryRow,
  type HomebrewArmorRow,
  type HomebrewCardRow,
  type HomebrewFeatureRow,
  type HomebrewLootRow,
  type HomebrewWeaponRow,
} from "@/lib/homebrew/types";
import { srdAdversary } from "@/lib/srd/adversary-lookup";
import { adversaryEffects } from "@/lib/srd/adversary-effects";
import { cardEffect } from "@/lib/srd/card-effects";
import { featureEffect } from "@/lib/srd/feature-effects";
import { DOMAIN_CARDS } from "@/lib/srd/domain-cards";
import { getArmor, getWeapon } from "@/lib/srd/equipment-index";

const base = { schemaVersion: HOMEBREW_SCHEMA_VERSION, version: 1 } as const;

// An SRD card with an effect entry, and a feature with one.
const srdCard = DOMAIN_CARDS.find((c) => cardEffect(c.id) !== undefined)!;
const srdFeatureId = "class:bard:rally";

function card(over: Partial<HomebrewCardRow> = {}): HomebrewCardRow {
  return {
    ...base,
    key: "my-card",
    mode: "replace",
    basedOn: srdCard.id,
    name: "My Card",
    domain: srdCard.domain,
    level: srdCard.level,
    type: srdCard.type,
    recallCost: 3,
    text: "Homebrew text.",
    effects: JSON.stringify({ cardId: srdCard.id, uses: [] }),
    ...over,
  };
}

function feature(over: Partial<HomebrewFeatureRow> = {}): HomebrewFeatureRow {
  return { ...base, key: "my-rally", mode: "replace", basedOn: srdFeatureId, source: "class", name: "Big Rally", text: "Rally harder.", ...over };
}

const weapon: HomebrewWeaponRow = {
  ...base,
  key: "my-sword",
  mode: "replace",
  basedOn: "broadsword",
  kind: "weapon",
  name: "Better Broadsword",
  slot: "primary",
  category: "physical",
  tier: 1,
  trait: "agility",
  range: "Melee",
  damage: "d10+2 phy",
  damageType: "physical",
  burden: "one-handed",
  feature: null,
};
const armor: HomebrewArmorRow = {
  ...base,
  key: "my-armor",
  mode: "beside",
  kind: "armor",
  name: "Bark Mail",
  tier: 1,
  baseThresholds: { major: 6, severe: 13 },
  baseScore: 4,
  feature: { name: "Rooted", text: "You can't be moved." },
};
const loot: HomebrewLootRow = { ...base, key: "lucky-coin", mode: "beside", kind: "loot", name: "Lucky Coin", lootKind: "item", text: "Reroll once." };

const srdAdv = srdAdversary("bear")!;
const adversary: HomebrewAdversaryRow = {
  ...base,
  key: "big-bear",
  mode: "replace",
  basedOn: "bear",
  name: "Big Bear",
  tier: 1,
  type: "Bruiser",
  description: srdAdv.description,
  motives: srdAdv.motives,
  difficulty: 15,
  thresholds: { major: 10, severe: 20 },
  hp: 9,
  stress: 3,
  attack: { modifier: "+1d4", name: "Claws", range: "Melee", damage: "1d10+4 phy" },
  experiences: [],
  features: [{ name: "Overwhelming Force", kind: "passive", text: "Push.", countdown: 4 }],
  effects: JSON.stringify([{ adversaryId: "bear", feature: "Overwhelming Force", uses: [] }]),
};

describe("schema version", () => {
  it("the row's schemaVersion is HB2's effect schema version, and a copied SRD entry is valid effect text", () => {
    expect(HOMEBREW_SCHEMA_VERSION).toBe(EFFECT_SCHEMA_VERSION);
    expect(validateEffect("card", JSON.stringify(cardEffect(srdCard.id)), HOMEBREW_SCHEMA_VERSION).ok).toBe(true);
  });
});

describe("NO_HOMEBREW", () => {
  it("is empty and every leaf answers with the SRD entry", () => {
    expect(isEmptyOverlay(NO_HOMEBREW)).toBe(true);
    expect(resolveCard(NO_HOMEBREW, srdCard.id)).toBe(srdCard);
    expect(resolveCardEffect(NO_HOMEBREW, srdCard.id)).toBe(cardEffect(srdCard.id));
    expect(resolveFeatureEffect(NO_HOMEBREW, srdFeatureId)).toBe(featureEffect(srdFeatureId));
    expect(resolveFeature(NO_HOMEBREW, srdFeatureId)?.name).toBe("Rally");
    expect(resolveFeature(NO_HOMEBREW, "hope:guardian")?.source).toBe("hope");
    expect(resolveWeapon(NO_HOMEBREW, "broadsword")).toBe(getWeapon("broadsword"));
    expect(resolveArmor(NO_HOMEBREW, "gambeson-armor")).toBe(getArmor("gambeson-armor"));
    expect(resolveAdversary(NO_HOMEBREW, "bear")).toBe(srdAdv);
    expect(resolveAdversaryEffects(NO_HOMEBREW, "bear")).toBe(adversaryEffects("bear"));
    expect(resolveLoot(NO_HOMEBREW, "hb-lucky-coin")).toBeUndefined();
    expect(resolveCard(NO_HOMEBREW, "hb-my-card")).toBeUndefined();
  });
});

describe("a replacing row", () => {
  const overlay = buildOverlay({ cards: [card()], features: [feature()], items: [weapon], adversaries: [adversary] });

  it("answers under the original's id, keeping that id, and under its own id", () => {
    const resolved = resolveCard(overlay, srdCard.id)!;
    expect(resolved).toMatchObject({ id: srdCard.id, name: "My Card", recallCost: 3, text: "Homebrew text.", source: srdCard.source, art: srdCard.art });
    expect(resolved.homebrew).toEqual({ key: "my-card", mode: "replace", version: 1, archived: false });
    expect(resolveCard(overlay, "hb-my-card")).toMatchObject({ id: "hb-my-card", name: "My Card" });
  });

  it("brings its own effects under the asked id", () => {
    expect(resolveCardEffect(overlay, srdCard.id)).toEqual({ cardId: srdCard.id, uses: [] });
    expect(resolveCardEffect(overlay, "hb-my-card")).toEqual({ cardId: "hb-my-card", uses: [] });
  });

  it("replaces features, weapons and adversaries the same way", () => {
    expect(resolveFeature(overlay, srdFeatureId)).toMatchObject({ featureId: srdFeatureId, owner: "bard", name: "Big Rally", text: "Rally harder." });
    expect(resolveFeatureEffect(overlay, srdFeatureId)).toBeUndefined();
    expect(resolveWeapon(overlay, "broadsword")).toMatchObject({ id: "broadsword", name: "Better Broadsword", damage: "d10+2 phy", source: "core" });
    const adv = resolveAdversary(overlay, "bear")!;
    expect(adv).toMatchObject({ id: "bear", name: "Big Bear", hp: 9, source: srdAdv.source, attack: { modifier: "+1d4" } });
    expect(adv.features[0]?.countdown).toBe("Countdown (4)");
    expect(resolveAdversaryEffects(overlay, "bear")).toEqual([{ adversaryId: "bear", feature: "Overwhelming Force", uses: [] }]);
    expect(resolveAdversaryFeatureEffect(overlay, "hb-big-bear", "Overwhelming Force")?.adversaryId).toBe("hb-big-bear");
  });

  it("leaves every other id to the SRD", () => {
    const other = DOMAIN_CARDS.find((c) => c.id !== srdCard.id)!;
    expect(resolveCard(overlay, other.id)).toBe(other);
    expect(resolveFeature(overlay, "hope:guardian")?.name).toBe(resolveFeature(NO_HOMEBREW, "hope:guardian")?.name);
  });
});

describe("a beside row", () => {
  const overlay = buildOverlay({ cards: [card({ mode: "beside", key: "copy" })], features: [feature({ mode: "beside", key: "rally-plus" })], items: [armor, loot] });

  it("answers only under its own id; the original stays the SRD's", () => {
    expect(resolveCard(overlay, srdCard.id)).toBe(srdCard);
    expect(resolveCard(overlay, "hb-copy")).toMatchObject({ id: "hb-copy", name: "My Card" });
    expect(resolveFeature(overlay, srdFeatureId)?.name).toBe("Rally");
    expect(resolveFeature(overlay, "class:homebrew:rally-plus")).toMatchObject({ owner: "homebrew", name: "Big Rally" });
    expect(resolveArmor(overlay, "hb-my-armor")).toMatchObject({ id: "hb-my-armor", baseScore: 4, source: "core" });
    expect(resolveLoot(overlay, "hb-lucky-coin")).toMatchObject({ name: "Lucky Coin", lootKind: "item" });
  });

  it("a beside feature's effects read their source and owner from the id", () => {
    const withEffects = buildOverlay({ cards: [], items: [], features: [feature({ mode: "beside", key: "x", effects: JSON.stringify({ featureId: "class:bard:rally", source: "class", owner: "bard", uses: [] }) })] });
    expect(resolveFeatureEffect(withEffects, "class:homebrew:x")).toEqual({ featureId: "class:homebrew:x", source: "class", owner: "homebrew", uses: [] });
  });
});

describe("archived rows", () => {
  it("an archived replacing row gives the original back, but still answers under its own id", () => {
    const overlay = buildOverlay({ cards: [card({ archivedAt: 5 })], features: [], items: [] });
    expect(resolveCard(overlay, srdCard.id)).toBe(srdCard);
    expect(resolveCard(overlay, "hb-my-card")?.homebrew?.archived).toBe(true);
  });

  it("an archived beside row still answers for its holders", () => {
    const overlay = buildOverlay({ cards: [card({ mode: "beside", archivedAt: 5 })], features: [], items: [] });
    expect(resolveCard(overlay, "hb-my-card")?.name).toBe("My Card");
  });

  it("an archived replacing row and a live one of the same original: the live one answers", () => {
    const overlay = buildOverlay({ cards: [card({ key: "old", archivedAt: 5, name: "Old" }), card({ key: "new", name: "New" })], features: [], items: [] });
    expect(resolveCard(overlay, srdCard.id)?.name).toBe("New");
  });
});

describe("effects that do not read", () => {
  it("no effects, broken JSON, a wrong shape or an unknown schemaVersion: no effect, never a throw", () => {
    for (const over of [{ effects: undefined }, { effects: "{" }, { effects: "[]" }, { effects: '{"uses": 3}' }, { schemaVersion: 99 }]) {
      const overlay = buildOverlay({ cards: [card(over)], features: [], items: [] });
      expect(resolveCardEffect(overlay, srdCard.id)).toBeUndefined();
      expect(resolveCard(overlay, srdCard.id)?.name).toBe("My Card");
    }
    const adv = buildOverlay({ cards: [], features: [], items: [], adversaries: [{ ...adversary, effects: '{"uses": []}' }] });
    expect(resolveAdversaryEffects(adv, "bear")).toEqual([]);
  });
});

describe("campaigns", () => {
  it("one campaign's overlay never answers for another's", () => {
    const a = buildOverlay({ cards: [card()], features: [], items: [] });
    const b = buildOverlay({ cards: [], features: [], items: [] });
    expect(resolveCard(a, srdCard.id)?.name).toBe("My Card");
    expect(resolveCard(b, srdCard.id)).toBe(srdCard);
    expect(resolveCard(b, "hb-my-card")).toBeUndefined();
  });
});
