import { describe, expect, it } from "vitest";

import { importDraftSchema } from "@/lib/import/draft";
import { importProblem, sheetFromImport } from "@/lib/import/sheet";
import {
  ALL_DRAFT_PATHS,
  bestMatch,
  blankReadResult,
  draftFromReading,
  normalise,
  readingFromWire,
  readResultFromReply,
  salvageWire,
  wireToDraftPaths,
  sheetReadingSchema,
  sheetWireSchema,
  similarity,
  SHEET_READING_JSON_SCHEMA,
  sheetPrompt,
  type SheetReading,
  type SheetWire,
} from "@/lib/import/sheet-photo";
import { CLASSES } from "@/lib/srd/classes";
import { RuleError } from "@/lib/errors/app-error";

import { validDraft, warriorReading } from "../fixtures/photo-import";

describe("fuzzy matching", () => {
  it("normalises case, accents and punctuation", () => {
    expect(normalise("Champion's  Édge!")).toBe("championsedge");
  });

  it("scores the same name 1 and a typo close to it", () => {
    expect(similarity("WARRIOR", "Warrior")).toBe(1);
    expect(similarity("Warior", "Warrior")).toBeGreaterThan(0.8);
    expect(similarity("Gambeson", "Gambeson Armor")).toBe(0.9);
    expect(similarity("Sword Dance", "Whirlwind")).toBeLessThan(0.5);
  });

  it("picks the closest candidate and nothing below the threshold", () => {
    expect(bestMatch("Gaurdian", CLASSES)?.id).toBe("guardian");
    expect(bestMatch("Sorcerrer", CLASSES)?.id).toBe("sorcerer");
    expect(bestMatch("Paladin", CLASSES)).toBeUndefined();
    expect(bestMatch("", CLASSES)).toBeUndefined();
  });
});

describe("draftFromReading", () => {
  it("matches names to SRD ids, including tiered equipment, and flags the rest", () => {
    const { draft, unreadable, unmatched } = draftFromReading(warriorReading, false);
    expect(draft.classId).toBe("warrior");
    expect(draft.subclassId).toBe("call-of-the-brave");
    expect(draft.ancestry).toEqual({ kind: "mixed", first: "dwarf", second: "elf", name: "" });
    expect(draft.communityId).toBe("ridgeborne");
    expect(draft.primaryWeaponId).toBe("advanced-broadsword");
    expect(draft.secondaryWeaponId).toBe("improved-round-shield");
    expect(draft.armorId).toBe("improved-gambeson-armor");
    expect(draft.domainCards).toEqual(["get-back-up", "whirlwind", "reckless", "vitality"]);
    expect(draft.level).toBe(5);
    expect(draft.hp).toBe(2);
    expect(draft.traits.instinct).toBe(0);
    expect(unreadable).toEqual(["traits.instinct", "experiences.1.value"]);
    expect(unmatched).toEqual([{ field: "domainCards.3", text: "Sword Dance" }]);
    // The draft is the reviewable shape the server accepts.
    expect(importDraftSchema.safeParse(draft).success).toBe(true);
  });

  it("only matches Hope & Fear classes when the campaign uses them", () => {
    const reading = { ...warriorReading, className: "Assassin", subclassName: null };
    expect(draftFromReading(reading, false).draft.classId).toBe("");
    expect(draftFromReading(reading, false).unmatched).toContainEqual({ field: "classId", text: "Assassin" });
    expect(draftFromReading(reading, true).draft.classId).toBe("assassin");
  });

  it("fills unreadable fields with defaults and lists them", () => {
    const blank = sheetReadingSchema.parse({
      ...warriorReading,
      name: null,
      level: null,
      className: "Warrior",
      hpMax: null,
      evasion: null,
      primaryWeapon: null,
      secondaryWeapon: null,
      armor: null,
      gold: { handfuls: null, bags: null, chest: null },
    });
    const { draft, unreadable } = draftFromReading(blank, false);
    expect(draft).toMatchObject({ name: "", level: 1, hpMax: 6, evasion: 11, primaryWeaponId: "", gold: { handfuls: 0, bags: 0, chest: false } });
    expect(draft.secondaryWeaponId).toBeUndefined();
    expect(unreadable).toEqual(expect.arrayContaining(["name", "level", "hpMax", "evasion", "primaryWeaponId", "gold.handfuls", "gold.bags"]));
  });

  it("describes every wire field in the JSON schema sent to the API", () => {
    expect(Object.keys(SHEET_READING_JSON_SCHEMA.properties).sort()).toEqual(Object.keys(sheetWireSchema.shape).sort());
    expect(Object.keys(sheetWireSchema.shape).sort()).toEqual([...Object.keys(sheetReadingSchema.shape), "unreadable", "uncertain"].sort());
    expect(SHEET_READING_JSON_SCHEMA.required).toEqual(Object.keys(SHEET_READING_JSON_SCHEMA.properties));
  });
});

type Node = Record<string, unknown>;

/** Every schema node under `node` (itself included), with its path. */
function nodes(node: unknown, path = "$"): { path: string; node: Node }[] {
  if (typeof node !== "object" || node === null) return [];
  const n = node as Node;
  const out = [{ path, node: n }];
  for (const [name, child] of Object.entries((n.properties as Record<string, unknown> | undefined) ?? {})) out.push(...nodes(child, `${path}.${name}`));
  if (n.items) out.push(...nodes(n.items, `${path}[]`));
  for (const key of ["anyOf", "oneOf", "allOf"]) for (const [i, child] of ((n[key] as unknown[] | undefined) ?? []).entries()) out.push(...nodes(child, `${path}.${key}${i}`));
  return out;
}

describe("SHEET_READING_JSON_SCHEMA (structured-output limits)", () => {
  it("has no union-typed parameters", () => {
    // The Messages API refuses a schema with more than 16 parameters "with type arrays or anyOf" (limit: 16 parameters
    // with unions); the nullable schema had 29 and every photo import failed (dcm-5378). Keep it at 0.
    const unions = nodes(SHEET_READING_JSON_SCHEMA)
      .filter(({ node }) => Array.isArray(node.type) || "anyOf" in node || "oneOf" in node)
      .map(({ path }) => path);
    expect(unions).toEqual([]);
  });

  it("closes every object: all properties required, no additional properties", () => {
    for (const { path, node } of nodes(SHEET_READING_JSON_SCHEMA)) {
      expect(typeof node.type, path).toBe("string");
      if (node.type !== "object") continue;
      expect(node.additionalProperties, path).toBe(false);
      expect([...(node.required as string[])].sort(), path).toEqual(Object.keys(node.properties as Node).sort());
    }
  });
});

/** The wire form of a nullable reading: "" for null text, 0 / false for null numbers and the chest, listed in `unreadable`. */
function wireFromReading(reading: SheetReading): SheetWire {
  const unreadable: string[] = [];
  const num = (path: string, value: number | null) => {
    if (value === null) unreadable.push(path);
    return value ?? 0;
  };
  const t = (value: string | null) => value ?? "";
  const traits = Object.fromEntries(Object.entries(reading.traits).map(([k, v]) => [k, num(`traits.${k}`, v)])) as SheetWire["traits"];
  const wire: SheetWire = {
    name: t(reading.name),
    pronouns: t(reading.pronouns),
    description: t(reading.description),
    level: num("level", reading.level),
    className: t(reading.className),
    subclassName: t(reading.subclassName),
    ancestry: t(reading.ancestry),
    community: t(reading.community),
    traits,
    evasion: num("evasion", reading.evasion),
    hpMax: num("hpMax", reading.hpMax),
    hpMarked: num("hpMarked", reading.hpMarked),
    stressMax: num("stressMax", reading.stressMax),
    stressMarked: num("stressMarked", reading.stressMarked),
    hope: num("hope", reading.hope),
    armorMarked: num("armorMarked", reading.armorMarked),
    proficiency: num("proficiency", reading.proficiency),
    primaryWeapon: t(reading.primaryWeapon),
    secondaryWeapon: t(reading.secondaryWeapon),
    armor: t(reading.armor),
    experiences: reading.experiences.map((e, i) => ({ name: e.name, value: num(`experiences.${i}.value`, e.value) })),
    domainCards: reading.domainCards,
    inventory: reading.inventory,
    gold: { handfuls: num("gold.handfuls", reading.gold.handfuls), bags: num("gold.bags", reading.gold.bags), chest: reading.gold.chest ?? false },
    advancements: reading.advancements ?? [],
    markedTraits: reading.markedTraits ?? [],
    photos: reading.photos ?? [],
    unreadable,
    uncertain: [],
  };
  if (reading.gold.chest === null) unreadable.push("gold.chest");
  return sheetWireSchema.parse(wire);
}

/** PI1: `readingFromWire` always gives the advancement, trait-mark and photo lists (a pre-PI1 reading lacks them). */
const PI1_EMPTY = { advancements: [], markedTraits: [], photos: [] };

describe("readingFromWire", () => {
  const readable: SheetReading = {
    ...warriorReading,
    ...PI1_EMPTY,
    traits: { ...warriorReading.traits, instinct: 1 },
    experiences: [
      { name: "Sellsword", value: 2 },
      { name: "Mountain Guide", value: 3 },
    ],
  };

  it("passes a fully readable reading through unchanged", () => {
    const wire = wireFromReading(readable);
    expect(wire.unreadable).toEqual([]);
    expect(readingFromWire(wire)).toEqual(readable);
  });

  it('turns blank strings ("" or spaces) into null', () => {
    const wire = { ...wireFromReading(readable), name: "", pronouns: "  ", className: "", secondaryWeapon: "", armor: "" };
    expect(readingFromWire(wire)).toEqual({ ...readable, name: null, pronouns: null, className: null, secondaryWeapon: null, armor: null });
  });

  it("turns every field named in unreadable into null, whatever value came with it", () => {
    const wire: SheetWire = {
      ...wireFromReading(readable),
      unreadable: ["level", "hpMarked", "description", "traits.agility", "traits.knowledge", "gold.handfuls", "gold.chest", "experiences.1.value", "nonsense.path"],
    };
    const reading = readingFromWire(wire);
    expect(reading).toEqual({
      ...readable,
      level: null,
      hpMarked: null,
      description: null,
      traits: { ...readable.traits, agility: null, knowledge: null },
      gold: { handfuls: null, bags: 1, chest: null },
      experiences: [
        { name: "Sellsword", value: 2 },
        { name: "Mountain Guide", value: null },
      ],
    });
    expect(sheetReadingSchema.safeParse(reading).success).toBe(true);
  });

  it("gives the same reading and draft as the nullable reading did (round trip)", () => {
    const wire = wireFromReading(warriorReading);
    expect(wire.unreadable).toEqual(["traits.instinct", "experiences.1.value"]);
    expect(readingFromWire(wire)).toEqual({ ...warriorReading, ...PI1_EMPTY });
    expect(draftFromReading(readingFromWire(wire), false)).toEqual(draftFromReading(warriorReading, false));
    const blank = sheetReadingSchema.parse({ ...warriorReading, name: null, level: null, hpMax: null, armor: null, gold: { handfuls: null, bags: null, chest: null } });
    expect(readingFromWire(wireFromReading(blank))).toEqual({ ...blank, ...PI1_EMPTY });
    expect(draftFromReading(readingFromWire(wireFromReading(blank)), false)).toEqual(draftFromReading(blank, false));
  });

  it("refuses the old nullable shape and keeps the length limits", () => {
    expect(sheetWireSchema.safeParse(warriorReading).success).toBe(false);
    expect(sheetWireSchema.safeParse({ ...wireFromReading(readable), name: "x".repeat(2001) }).success).toBe(false);
    expect(sheetWireSchema.safeParse({ ...wireFromReading(readable), domainCards: Array.from({ length: 41 }, () => "Card") }).success).toBe(false);
    expect(sheetWireSchema.safeParse({ ...wireFromReading(readable), level: 2.5 }).success).toBe(false);
  });
});

describe("uncertain fields (PS2)", () => {
  it("carries the wire's uncertain paths to draft paths, the guess kept", () => {
    const wire = { ...wireFromReading(warriorReading), uncertain: ["name", "className", "hpMarked", "ancestry", "traits.finesse", "experiences.0.name", "domainCards.2", "inventory.1", "nonsense"] };
    const result = readResultFromReply(JSON.stringify(wire), false);
    expect(result.draft.name).toBe("Brenna Ashfall");
    expect(result.draft.classId).toBe("warrior");
    expect(result.uncertain).toEqual(["name", "classId", "hp", "ancestry.first", "ancestry.second", "traits.finesse", "experiences.0.name", "domainCards", "inventory"]);
    expect(result.blank).toBe(false);
  });

  it("counts a field that is both unreadable and uncertain as unreadable only", () => {
    const wire = { ...wireFromReading(warriorReading), uncertain: ["traits.instinct", "level"] };
    const result = readResultFromReply(JSON.stringify(wire), false);
    expect(result.unreadable).toContain("traits.instinct");
    expect(result.uncertain).toEqual(["level"]);
  });

  it("re-indexes Experiences once blank names are dropped, and flags the chest, pronouns and lists", () => {
    const reading: SheetReading = { ...warriorReading, experiences: [{ name: "", value: 1 }, { name: "Sellsword", value: 2 }] };
    expect(wireToDraftPaths(["experiences.1.value", "experiences.0.name", "experiences"], reading, "single")).toEqual(["experiences.0.value", "experiences"]);
    const { unreadable } = draftFromReading(readingFromWire({ ...wireFromReading(warriorReading), unreadable: ["gold.chest", "pronouns", "inventory"] }), false, {
      unreadable: ["gold.chest", "pronouns", "inventory"],
      uncertain: [],
    });
    expect(unreadable).toEqual(expect.arrayContaining(["gold.chest", "pronouns", "inventory"]));
  });
});

describe("salvaging a reply (PS2)", () => {
  it("passes a valid reply through unchanged", () => {
    const wire = wireFromReading(warriorReading);
    expect(salvageWire(wire)).toEqual(wire);
    expect(readResultFromReply(JSON.stringify(wire), false)).toEqual(draftFromReading(warriorReading, false));
  });

  it("keeps every field that parses and marks the rest unreadable", () => {
    const wire = wireFromReading(warriorReading);
    const raw = { ...wire, name: 42, level: 2.5, traits: { ...wire.traits, agility: "two" }, gold: { handfuls: 3, chest: "yes" }, uncertain: undefined };
    const salvaged = salvageWire(raw)!;
    expect(salvaged).toMatchObject({ name: "", level: 0, className: "Warior", evasion: 11, gold: { handfuls: 3, bags: 0, chest: false }, uncertain: [] });
    expect(salvaged.unreadable).toEqual(expect.arrayContaining(["name", "level", "traits.agility", "gold.bags", "gold.chest"]));
    expect(sheetWireSchema.safeParse(salvaged).success).toBe(true);

    const result = readResultFromReply(JSON.stringify(raw), false);
    expect(result.blank).toBe(false);
    expect(result.draft).toMatchObject({ classId: "warrior", evasion: 11, primaryWeaponId: "advanced-broadsword" });
    expect(result.unreadable).toEqual(expect.arrayContaining(["name", "level", "traits.agility", "gold.bags", "gold.chest"]));
  });

  it("drops invalid list items and flags the list", () => {
    const wire = wireFromReading(warriorReading);
    const raw = {
      ...wire,
      domainCards: ["Get Back Up", 7, null, "Whirlwind"],
      inventory: "Torch, rope",
      experiences: [{ name: "Sellsword", value: 2 }, { value: 3 }, "Guide", { name: "Mountain Guide", value: "+1" }],
      unreadable: ["traits.instinct", 5],
    };
    const salvaged = salvageWire(raw)!;
    expect(salvaged.domainCards).toEqual(["Get Back Up", "Whirlwind"]);
    expect(salvaged.inventory).toEqual([]);
    expect(salvaged.experiences).toEqual([
      { name: "Sellsword", value: 2 },
      { name: "Mountain Guide", value: 0 },
    ]);
    expect(salvaged.unreadable).toEqual(expect.arrayContaining(["traits.instinct", "domainCards", "inventory", "experiences", "experiences.1.value"]));
    const result = readResultFromReply(JSON.stringify(raw), false);
    expect(result.unreadable).toEqual(expect.arrayContaining(["domainCards", "inventory", "experiences", "experiences.1.value"]));
    expect(result.draft.experiences[1]).toEqual({ name: "Mountain Guide", value: 2 });
  });

  it("keeps the first items of a list over its limit and flags it", () => {
    const salvaged = salvageWire({ ...wireFromReading(warriorReading), domainCards: Array.from({ length: 45 }, (_, i) => `Card ${i}`) })!;
    expect(salvaged.domainCards).toHaveLength(40);
    expect(salvaged.unreadable).toContain("domainCards");
  });

  it("gives the blank, all-unreadable form for no reply, non-JSON, a non-object or nothing read", () => {
    const blank = blankReadResult(false);
    expect(blank.blank).toBe(true);
    expect(blank.unreadable).toEqual([...ALL_DRAFT_PATHS]);
    expect(blank.uncertain).toEqual([]);
    expect(blank.unmatched).toEqual([]);
    expect(blank.draft).toMatchObject({ name: "", classId: "", primaryWeaponId: "", experiences: [], domainCards: [], inventory: [] });
    for (const reply of [null, "", "I can't help with that.", '{"name": "Bren', "[1, 2]", "null", "{}", JSON.stringify({ name: "", level: 0 })]) {
      expect(readResultFromReply(reply, false), String(reply)).toEqual(blank);
    }
    const nothing = { ...wireFromReading(warriorReading), name: "", pronouns: "", description: "", className: "", subclassName: "", ancestry: "", community: "", primaryWeapon: "", secondaryWeapon: "", armor: "", experiences: [], domainCards: [], inventory: [] };
    const zeros = { ...nothing, level: 0, evasion: 0, hpMax: 0, hpMarked: 0, stressMax: 0, stressMarked: 0, hope: 0, armorMarked: 0, proficiency: 0, traits: Object.fromEntries(Object.keys(nothing.traits).map((t) => [t, 0])), gold: { handfuls: 0, bags: 0, chest: false } };
    expect(readResultFromReply(JSON.stringify(zeros), false)).toEqual(blank);
  });
});

describe("sheetFromImport", () => {
  it("builds a level 5 sheet with tier 3 equipment", () => {
    const sheet = sheetFromImport(validDraft(), false, () => "id");
    expect(sheet).toMatchObject({ level: 5, primaryWeaponId: "advanced-broadsword", scars: 0, hp: 2 });
    expect(sheet.domainCards).toEqual({
      owned: ["get-back-up", "whirlwind", "reckless", "scramble", "deadly-focus", "vitality"],
      loadout: ["get-back-up", "whirlwind", "reckless", "scramble", "deadly-focus"],
    });
    expect(sheet.inventory).toEqual([
      { id: "id", name: "Torch" },
      { id: "id", name: "Minor Health Potion" },
    ]);
  });

  it("refuses equipment above the character's tier and cards above the level", () => {
    expect(() => sheetFromImport(validDraft({ level: 4 }), false)).toThrow(RuleError);
    expect(importProblem(validDraft({ level: 4 }), false)).toMatch(/Tier 3/);
    expect(importProblem(validDraft({ domainCards: ["get-back-up", "whirlwind", "reckless", "scramble", "deadly-focus", "know-thy-enemy"] }), false)).toBeNull();
    expect(importProblem(validDraft({ level: 4, primaryWeaponId: "improved-broadsword", secondaryWeaponId: undefined, armorId: undefined, domainCards: ["get-back-up", "whirlwind", "reckless", "scramble", "deadly-focus", "vitality"] }), false)).toMatch(/level 5 card/);
    expect(importProblem(validDraft({ domainCards: ["get-back-up", "get-back-up"] }), false)).toMatch(/once/);
    expect(importProblem(validDraft({ domainCards: ["book-of-ava"] }), false)).toMatch(/domains/);
  });

  it("refuses an incomplete draft, marked HP over the maximum and Hope & Fear content in a core campaign", () => {
    expect(importProblem(validDraft({ name: "" }), false)).toMatch(/^name/);
    expect(importProblem(validDraft({ hp: 8 }), false)).not.toBeNull();
    expect(importProblem(validDraft({ hp: 7, hpMax: 6 }), false)).toMatch(/Hit Points/);
    expect(importProblem(validDraft({ classId: "assassin", subclassId: "executioners-guild" }), false)).toMatch(/Hope & Fear|subclass/);
  });
});

describe("advancements, trait marks and card photos (PI1)", () => {
  const level3 = { ...wireFromReading({ ...warriorReading, level: 3 }), unreadable: [] as string[] };

  it("reads card photos into the draft's cards, ticked, unsure ones flagged and unmatched names listed", () => {
    const wire: SheetWire = {
      ...level3,
      photos: [
        { kind: "sheet", cardNames: [] },
        { kind: "domainCard", cardNames: ["Scramble", "Deadly Focs", "Blorp", "Whirlwind"] },
      ],
      uncertain: ["photos.1.cardNames.1"],
    };
    const result = readResultFromReply(JSON.stringify(wire), false);
    expect(result.photos).toEqual([{ kind: "sheet" }, { kind: "domainCard" }]);
    expect(result.draft.domainCards).toEqual(["get-back-up", "whirlwind", "reckless", "vitality", "scramble", "deadly-focus"]);
    expect(result.photoCards).toEqual([
      { id: "scramble", uncertain: false },
      { id: "deadly-focus", uncertain: true },
      { id: "whirlwind", uncertain: false },
    ]);
    expect(result.unmatched).toContainEqual({ field: "photoCards", text: "Blorp" });
    // A photo of cards alone is something read, not the blank form.
    const blankText = Object.fromEntries(["name", "pronouns", "description", "className", "subclassName", "ancestry", "community", "primaryWeapon", "secondaryWeapon", "armor"].map((f) => [f, ""]));
    const zeros = { level: 0, evasion: 0, hpMax: 0, hpMarked: 0, stressMax: 0, stressMarked: 0, hope: 0, armorMarked: 0, proficiency: 0 };
    const cardsOnly = {
      ...level3,
      ...blankText,
      ...zeros,
      traits: Object.fromEntries(Object.keys(level3.traits).map((t) => [t, 0])),
      gold: { handfuls: 0, bags: 0, chest: false },
      experiences: [],
      domainCards: [],
      inventory: [],
      photos: [{ kind: "domainCard", cardNames: ["Scramble"] }],
    };
    expect(readResultFromReply(JSON.stringify(cardsOnly), false).blank).toBe(false);
  });

  it("turns ticked boxes into draft ticks, the current tier's traits from the marks, and flags what the paper can't say", () => {
    const wire: SheetWire = {
      ...level3,
      advancements: [
        { tier: 2, option: "traits", traits: [] },
        { tier: 2, option: "hp", traits: [] },
        { tier: 2, option: "hp", traits: [] },
        { tier: 2, option: "experiences", traits: [] },
        { tier: 2, option: "proficiency", traits: [] },
      ],
      markedTraits: ["agility", "finesse"],
      uncertain: ["advancements.2"],
    };
    const result = readResultFromReply(JSON.stringify(wire), false);
    expect(result.draft.advancementTicks).toEqual([
      { tier: 2, option: "traits", slot: 0, targets: ["agility", "finesse"] },
      { tier: 2, option: "hp", slot: 0 },
      { tier: 2, option: "hp", slot: 1 },
      { tier: 2, option: "experiences", slot: 0 },
    ]);
    // The Experiences tick needs its two Experiences; proficiency isn't in tier 2, so it is dropped and the grid flagged.
    expect(result.unreadable).toEqual(expect.arrayContaining(["advancementTicks.3", "advancementTicks"]));
    expect(result.uncertain).toContain("advancementTicks.2");
    expect(importDraftSchema.safeParse(result.draft).success).toBe(true);
  });

  it("leaves an earlier tier's traits tick to choose and asks for the multiclass", () => {
    const wire: SheetWire = {
      ...level3,
      level: 6,
      advancements: [
        { tier: 2, option: "traits", traits: [] },
        { tier: 3, option: "traits", traits: [] },
        { tier: 3, option: "multiclass", traits: [] },
        { tier: 3, option: "evasion", traits: ["presence", "knowledge"] },
      ],
      markedTraits: ["strength", "instinct"],
    };
    const result = readResultFromReply(JSON.stringify(wire), false);
    expect(result.draft.advancementTicks?.[0]).toEqual({ tier: 2, option: "traits", slot: 0 });
    expect(result.draft.advancementTicks?.[1]).toEqual({ tier: 3, option: "traits", slot: 0, targets: ["strength", "instinct"] });
    expect(result.unreadable).toEqual(expect.arrayContaining(["advancementTicks.0", "multiclass"]));
  });

  it("flags the grid when the level-up page wasn't read, except at level 1", () => {
    const unread = { ...level3, unreadable: ["advancements", "markedTraits"] };
    expect(readResultFromReply(JSON.stringify(unread), false).unreadable).toContain("advancementTicks");
    expect(readResultFromReply(JSON.stringify({ ...unread, level: 1 }), false).unreadable).not.toContain("advancementTicks");
  });

  it("salvages invalid ticks and traits and ignores a broken photo list", () => {
    const raw = { ...level3, advancements: [{ tier: 2, option: "hp", traits: [] }, { tier: 2, option: "flight" }], markedTraits: ["agility", "luck"], photos: "two" };
    const salvaged = salvageWire(raw)!;
    expect(salvaged.advancements).toEqual([{ tier: 2, option: "hp", traits: [] }]);
    expect(salvaged.markedTraits).toEqual(["agility"]);
    expect(salvaged.photos).toEqual([]);
    expect(salvaged.unreadable).toEqual(expect.arrayContaining(["advancements", "markedTraits"]));
    expect(salvaged.unreadable).not.toContain("photos");
  });

  it("describes the tick, mark and photo fields to Claude without union types", () => {
    const prompt = sheetPrompt(false);
    expect(prompt).toMatch(/Tier 2: Levels 2-4/);
    expect(prompt).toMatch(/markedTraits/);
    expect(prompt).toMatch(/domainCard/);
    const props = SHEET_READING_JSON_SCHEMA.properties as Record<string, { items: { properties: Record<string, { enum?: string[] }> } }>;
    expect(props.advancements!.items.properties.option!.enum).toContain("traits");
    expect(props.photos!.items.properties.kind!.enum).toEqual(["sheet", "domainCard", "other"]);
  });
});
