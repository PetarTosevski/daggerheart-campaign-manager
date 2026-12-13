import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { LOOT } from "@/lib/srd/loot";
import { LOOT_RARITY_DICE, type LootRarity } from "@/lib/srd/loot-types";

const TABLES = [
  { source: "core", kind: "item", pages: [129, 130, 131] },
  { source: "core", kind: "consumable", pages: [132, 133] },
  { source: "hope-and-fear", kind: "item", pages: [54, 55, 56] },
  { source: "hope-and-fear", kind: "consumable", pages: [57, 58, 59] },
] as const;

const byName = (name: string) => LOOT.find((l) => l.name === name);

describe("SRD loot and consumables (CB pp.129-133, HF pp.54-59)", () => {
  it("has unique ids that are slugs", () => {
    expect(new Set(LOOT.map((l) => l.id)).size).toBe(LOOT.length);
    for (const l of LOOT) expect(l.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it.each(TABLES)("$source $kind table rolls 1-60 without gaps, on its pages", ({ source, kind, pages }) => {
    const rows = LOOT.filter((l) => l.source === source && l.kind === kind);
    expect(rows.map((l) => l.roll)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
    for (const l of rows) expect(pages).toContain(l.page);
    expect(new Set(rows.map((l) => l.page))).toEqual(new Set(pages));
  });

  it("gives each row the rarities whose dice can roll its number", () => {
    for (const l of LOOT) {
      const expected = (Object.keys(LOOT_RARITY_DICE) as LootRarity[]).filter((r) =>
        LOOT_RARITY_DICE[r].some((dice) => l.roll >= dice && l.roll <= dice * 12),
      );
      expect(l.rarities, `${l.name}`).toEqual(expected);
    }
    expect(byName("Premium Bedroll")?.rarities).toEqual(["common"]);
    expect(byName("Stardrop")?.rarities).toEqual(["legendary"]);
  });

  it("keeps the book text verbatim (spot checks)", () => {
    expect(byName("Premium Bedroll")).toMatchObject({
      kind: "item",
      roll: 1,
      source: "core",
      page: 129,
      text: "During downtime, you automatically clear a Stress.",
    });
    expect(byName("Circle of the Void")).toMatchObject({
      kind: "consumable",
      roll: 40,
      page: 133,
      text: "Mark a Stress to create a void that extends up to Far range. No magic can be cast inside the void, and creatures within the void are immune to magic damage.",
    });
    expect(byName("Temporal Sanctuary")).toMatchObject({
      source: "hope-and-fear",
      roll: 50,
      page: 55,
      text: "A PC who takes a rest in the temporal sanctuary can choose an additional downtime move.",
    });
    expect(byName("Pipeweed")?.text).toContain("smoke this non-intoxicating leaf");
    expect(byName("Featherstep Potion")).toMatchObject({ source: "hope-and-fear", kind: "consumable", roll: 60, page: 59 });
  });

  it("has no extraction debris in names or texts", () => {
    for (const l of LOOT) {
      expect(l.name, l.id).toMatch(/^[A-Z][A-Za-z’'\- ]+$/);
      expect(l.text, l.id).not.toMatch(/ {2}|ROLL|Chapter \d|\b(fi|fl) [a-z]|[A-Z]{4,} [A-Z]{4,}/);
      expect(l.text, l.id).toMatch(/[.!”)]$/);
    }
  });

  it("holds no frame-only gear", () => {
    expect(LOOT.some((l) => /Andaluria|Colossus|Tools of the Trade/.test(`${l.name} ${l.text}`))).toBe(false);
  });

  it("imports no other SRD list", () => {
    const src = readFileSync(join(__dirname, "../../src/lib/srd/loot.ts"), "utf8");
    const imports = [...src.matchAll(/^import .* from "(.+)";$/gm)].map((m) => m[1]);
    expect(imports).toEqual(["./loot-types"]);
  });
});
