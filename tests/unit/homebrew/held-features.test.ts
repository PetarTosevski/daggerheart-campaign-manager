// Plan homebrew HB4: the features a sheet holds read the campaign's overlay. A replaced feature keeps its original id
// (limits and tokens do not move) with the campaign's name, text and usage; the GM's granted features
// (`homebrewFeatures`) and an equipped homebrew item's feature (`item:<id>:feature`) are held; effect keys of homebrew
// ids are read back from the overlay; a homebrew id's hash never collides with an SRD one. docs/tasks/TASK-HB4.md.
import { describe, expect, it } from "vitest";

import {
  conditionMarkerOf,
  effectKeyOf,
  featureIdOfEffect,
  isFeatureUseId,
  sourceEnds,
  tokenKeyOf,
} from "../../../convex/lib/conditionMarkers";
import { featureKey, itemFeatureId, overlayFeatureIds, parseFeatureId, parseHeldFeatureId } from "@/lib/domain/feature-effects/ids";
import { owned, type OwnedSheet } from "@/lib/domain/feature-effects/owned";
import { activePassives, effectHash, featureEffectIn, featureHashCollision, sheetFacts } from "@/lib/domain/feature-effects/passives";
import { restFeaturesOf } from "@/lib/domain/rest/feature-moves";
import { homebrewFeatureId, BESIDE_FEATURE_SOURCES, HOMEBREW_KEY_MAX } from "@/lib/homebrew/ids";
import { buildOverlay, NO_HOMEBREW } from "@/lib/homebrew/overlay";
import { HOMEBREW_SCHEMA_VERSION, type HomebrewFeatureRow, type HomebrewWeaponRow } from "@/lib/homebrew/types";
import { FEATURE_CLASSIFICATION } from "@/lib/srd/feature-effects/classification";
import type { Effect } from "@/lib/validation/characters";

const base = { schemaVersion: HOMEBREW_SCHEMA_VERSION, version: 1 } as const;
const fixed = (value: number) => ({ kind: "fixed", value });

const guardian: OwnedSheet = {
  classId: "guardian",
  subclassId: "stalwart",
  subclassRank: "foundation",
  ancestry: { kind: "single", id: "human" },
  communityId: "highborne",
  effects: [],
  classState: {},
  level: 1,
} as unknown as OwnedSheet;

const passiveUse = (mods: object[]) => ({ uses: [{ id: "main", name: "Main", activation: { kind: "passive" }, mods, steps: [] }] });

/** Unwavering (CB p.36, +1 thresholds) replaced by "Iron Spine": +2 thresholds. */
const ironSpine: HomebrewFeatureRow = {
  ...base,
  key: "iron-spine",
  mode: "replace",
  basedOn: "subclass:stalwart:unwavering",
  source: "subclass",
  name: "Iron Spine",
  text: "Gain a permanent +2 bonus to your damage thresholds.",
  effects: JSON.stringify(passiveUse([
    { kind: "stat", stat: "majorThreshold", delta: fixed(2) },
    { kind: "stat", stat: "severeThreshold", delta: fixed(2) },
  ])),
};

/** A beside ancestry feature the GM gives: +1 Evasion. */
const quickFeet: HomebrewFeatureRow = {
  ...base,
  key: "quick-feet",
  mode: "beside",
  source: "ancestry",
  name: "Quick Feet",
  text: "Gain a +1 bonus to your Evasion.",
  effects: JSON.stringify(passiveUse([{ kind: "stat", stat: "evasion", delta: fixed(1) }])),
};

const flameSword: HomebrewWeaponRow = {
  ...base,
  key: "flame-sword",
  mode: "beside",
  kind: "weapon",
  name: "Flame Sword",
  slot: "primary",
  category: "physical",
  tier: 1,
  trait: "agility",
  range: "Melee",
  damage: "d8",
  damageType: "physical",
  burden: "one-handed",
  feature: { name: "Warding", text: "+1 to Armor Score." },
  effects: JSON.stringify(passiveUse([{ kind: "stat", stat: "armorScore", delta: fixed(1) }])),
};

const overlay = buildOverlay({ cards: [], features: [ironSpine, quickFeet], items: [flameSword] });
const QUICK_FEET = homebrewFeatureId("ancestry", "quick-feet");
const FLAME = itemFeatureId("hb-flame-sword");

describe("owned() with an overlay", () => {
  it("without an overlay (or with an empty one) holds the SRD's features", () => {
    const srd = owned(guardian);
    expect(owned(guardian, { overlay: NO_HOMEBREW })).toEqual(srd);
    expect(srd.find((f) => f.featureId === "subclass:stalwart:unwavering")?.name).toBe("Unwavering");
    expect(srd.some((f) => f.homebrew !== undefined)).toBe(false);
  });

  it("a replaced feature keeps its original id and usage, with the campaign's name, text and mark", () => {
    const f = owned(guardian, { overlay }).find((x) => x.featureId === "subclass:stalwart:unwavering");
    expect(f).toMatchObject({ source: "subclass", owner: "stalwart", card: "foundation", name: "Iron Spine", text: ironSpine.text, usage: "passive" });
    expect(f?.homebrew).toEqual({ key: "iron-spine", mode: "replace", version: 1, archived: false });
    // The id comes from the original, not the new name: limits and tokens keep their keys.
    expect(featureKey(f!.featureId)).toBe("feat:subclass:stalwart:unwavering");
  });

  it("an archived replacing row gives the original back", () => {
    const archived = buildOverlay({ cards: [], features: [{ ...ironSpine, archivedAt: 1 }], items: [] });
    expect(owned(guardian, { overlay: archived }).find((x) => x.featureId === "subclass:stalwart:unwavering")?.name).toBe("Unwavering");
  });

  it("adds the features the GM gave (homebrewFeatures), and skips ids that resolve to nothing", () => {
    const sheet = { ...guardian, homebrewFeatures: [QUICK_FEET, "class:homebrew:gone", "ancestry:elf:celestial-trance"] };
    const held = owned(sheet, { overlay });
    const quick = held.find((f) => f.featureId === QUICK_FEET);
    expect(quick).toMatchObject({ source: "ancestry", owner: "homebrew", name: "Quick Feet", usage: "passive" });
    expect(quick?.homebrew?.mode).toBe("beside");
    expect(held.some((f) => f.featureId === "class:homebrew:gone")).toBe(false);
    // A granted SRD feature keeps its classification.
    expect(held.find((f) => f.featureId === "ancestry:elf:celestial-trance")).toMatchObject({ name: "Celestial Trance", usage: FEATURE_CLASSIFICATION["ancestry:elf:celestial-trance"]!.usage });
  });

  it("adds an equipped homebrew item's feature under source `item`; an SRD item or an unequipped one adds none", () => {
    expect(owned({ ...guardian, primaryWeaponId: "hb-flame-sword" }, { overlay }).find((f) => f.source === "item")).toEqual({
      featureId: FLAME,
      source: "item",
      owner: "hb-flame-sword",
      name: "Warding",
      text: "+1 to Armor Score.",
      usage: "passive",
      homebrew: { key: "flame-sword", mode: "beside", version: 1, archived: false },
    });
    expect(owned({ ...guardian, primaryWeaponId: "broadsword" }, { overlay }).some((f) => f.source === "item")).toBe(false);
    expect(owned(guardian, { overlay }).some((f) => f.source === "item")).toBe(false);
  });

  it("a homebrew feature with no effect data is out of combat", () => {
    const plain = buildOverlay({ cards: [], features: [{ ...quickFeet, effects: undefined }], items: [] });
    expect(owned({ ...guardian, homebrewFeatures: [QUICK_FEET] }, { overlay: plain }).find((f) => f.featureId === QUICK_FEET)?.usage).toBe("outOfCombat");
  });
});

describe("entries and passives", () => {
  it("featureEffectIn: a homebrew row's entry, an item's entry, else the SRD's", () => {
    expect(featureEffectIn(overlay, "subclass:stalwart:unwavering")?.uses[0]?.mods).toEqual([
      { kind: "stat", stat: "majorThreshold", delta: fixed(2) },
      { kind: "stat", stat: "severeThreshold", delta: fixed(2) },
    ]);
    expect(featureEffectIn(overlay, FLAME)).toMatchObject({ featureId: FLAME, source: "item", owner: "hb-flame-sword" });
    expect(featureEffectIn(overlay, itemFeatureId("hb-missing"))).toBeUndefined();
    expect(featureEffectIn(NO_HOMEBREW, "subclass:stalwart:unwavering")?.uses[0]?.mods?.[0]).toEqual({ kind: "stat", stat: "majorThreshold", delta: fixed(1) });
  });

  it("activePassives reads the campaign's entries of every held feature", () => {
    const sheet = { ...guardian, homebrewFeatures: [QUICK_FEET], primaryWeaponId: "hb-flame-sword" };
    const ids = activePassives(sheet, {}, { overlay }).map((p) => p.feature.featureId);
    expect(ids).toEqual(expect.arrayContaining(["subclass:stalwart:unwavering", QUICK_FEET, FLAME]));
    expect(activePassives(sheet).map((p) => p.feature.featureId)).not.toContain(QUICK_FEET);
  });

  it("restFeaturesOf reads homebrew entries through the scope", () => {
    const trance = { ...quickFeet, key: "rest-well", effects: JSON.stringify({ uses: [{ id: "r", name: "Rest", activation: { kind: "auto", trigger: { kind: "timing", at: "afterRest" } }, steps: [{ kind: "downtime", op: "extraMove" }] }] }) };
    const o = buildOverlay({ cards: [], features: [trance], items: [] });
    const sheet = { ...guardian, homebrewFeatures: [homebrewFeatureId("ancestry", "rest-well")] };
    expect(restFeaturesOf(sheet, { overlay: o }).trance).toBe(true);
    expect(restFeaturesOf(sheet).trance).toBe(false);
  });
});

describe("feature ids and effect keys", () => {
  it("item ids parse as held features only; parseFeatureId is unchanged", () => {
    expect(parseHeldFeatureId(FLAME)).toEqual({ source: "item", owner: "hb-flame-sword", slug: "feature" });
    expect(parseFeatureId(FLAME)).toBeNull();
    expect(parseHeldFeatureId("item:x")).toBeNull();
    expect(parseHeldFeatureId("class:bard:rally")).toEqual(parseFeatureId("class:bard:rally"));
    expect(isFeatureUseId(FLAME)).toBe(true);
    expect(tokenKeyOf(FLAME)).toBe(`feat:${FLAME}`);
    // The longest item id still fits the 60-character token key.
    expect(() => featureKey(itemFeatureId(`hb-${"a".repeat(HOMEBREW_KEY_MAX)}`))).not.toThrow();
    expect(() => featureKey(itemFeatureId("legendary-arcane-frame-wheelchair"))).not.toThrow();
  });

  it("featureIdOfEffect and sheetFacts read homebrew ids back from the overlay, never without it", () => {
    for (const id of [QUICK_FEET, FLAME]) {
      const effect = { id: `${effectKeyOf(id)}:1` };
      expect(featureIdOfEffect(effect, overlay)).toBe(id);
      expect(featureIdOfEffect(effect, NO_HOMEBREW)).toBeNull();
      expect(sheetFacts({ effects: [{ id: effect.id, source: "x", text: "Tag", until: "rest" } as Effect] }, overlay).featureEffects).toEqual([{ featureId: id }]);
    }
    expect(overlayFeatureIds(overlay)).toEqual(expect.arrayContaining([QUICK_FEET, "subclass:stalwart:unwavering", FLAME]));
  });

  it("a homebrew condition step marks its condition, read uncached from the overlay", () => {
    const hide = {
      ...quickFeet,
      key: "vanish",
      effects: JSON.stringify({ uses: [{ id: "u", name: "Vanish", activation: { kind: "action" }, steps: [{ kind: "condition", to: "self", condition: { kind: "standard", condition: "hidden" }, duration: "untilEvent", endsOn: ["attack"] }] }] }),
    };
    const id = homebrewFeatureId("ancestry", "vanish");
    const o = buildOverlay({ cards: [], features: [hide], items: [] });
    expect(sourceEnds(id, "hidden", o)).toMatchObject({ endsOn: ["attack"] });
    expect(sourceEnds(id, "hidden", NO_HOMEBREW)).toBeUndefined();
    const marker = { id: `${effectKeyOf(id)}:1`, source: "Vanish", text: "hidden", until: "rest" } as Effect;
    expect(conditionMarkerOf(marker, o)).toEqual({ sourceId: id, condition: "hidden" });
    expect(conditionMarkerOf(marker, NO_HOMEBREW)).toBeNull();
  });

  it("the server's effect key hash equals passives' effectHash", () => {
    for (const id of [QUICK_FEET, FLAME, "class:bard:rally"]) expect(effectKeyOf(id)).toBe(`feat:${effectHash(id)}`);
  });

  it("no homebrew feature id's hash collides with an SRD feature's (refused at create through featureHashCollision)", () => {
    for (const id of Object.keys(FEATURE_CLASSIFICATION)) expect(featureHashCollision(id)).toBeNull();
    const keys = ["rally", "rally-2", "quick-feet", "iron-spine", "a", "z9", ...Array.from({ length: 500 }, (_, i) => `feature-${i}`)];
    for (const source of BESIDE_FEATURE_SOURCES) for (const key of keys) expect(featureHashCollision(homebrewFeatureId(source, key))).toBeNull();
    for (const key of keys) expect(featureHashCollision(itemFeatureId(`hb-${key}`))).toBeNull();
  });
});
