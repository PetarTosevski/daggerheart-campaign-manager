// Plan homebrew HB20: the photo import matches the campaign's homebrew. A replacing copy answers to its own name and to
// the book's; a beside copy with a book entry's name leaves the book's and marks the field uncertain; archived entries are
// never matched, offered or accepted. docs/tasks/TASK-HB20.md.
import { describe, expect, it } from "vitest";

import { buildOverlay, NO_HOMEBREW } from "@/lib/homebrew/overlay";
import { HOMEBREW_SCHEMA_VERSION, type HomebrewArmorRow, type HomebrewCardRow, type HomebrewItemRow, type HomebrewWeaponRow } from "@/lib/homebrew/types";
import { importArmor, importCards, importLabel, importWeapons, matchEntry, sameNameNote } from "@/lib/import/homebrew";
import { importProblem, sheetFromImport } from "@/lib/import/sheet";
import { draftFromReading } from "@/lib/import/sheet-photo";
import { ARMOR, getArmor, getDomainCard, getWeapon, WEAPONS } from "@/lib/srd";

import { validDraft, warriorReading } from "../../fixtures/photo-import";

const base = { schemaVersion: HOMEBREW_SCHEMA_VERSION, version: 1 } as const;

function card(basedOn: string, over: Partial<HomebrewCardRow> & Pick<HomebrewCardRow, "key" | "mode">): HomebrewCardRow {
  const c = getDomainCard(basedOn)!;
  return { ...base, basedOn, name: c.name, domain: c.domain, level: c.level, type: c.type, recallCost: c.recallCost, text: "Campaign text.", ...over };
}
function weapon(basedOn: string, over: Partial<HomebrewWeaponRow> & Pick<HomebrewWeaponRow, "key" | "mode">): HomebrewWeaponRow {
  const { name, slot, category, tier, trait, range, damage, damageType, burden } = getWeapon(basedOn)!;
  return { ...base, basedOn, kind: "weapon", name, slot, category, tier, trait, range, damage, damageType, burden, feature: null, ...over };
}
function armor(basedOn: string, over: Partial<HomebrewArmorRow> & Pick<HomebrewArmorRow, "key" | "mode">): HomebrewArmorRow {
  const { name, tier, baseThresholds, baseScore } = getArmor(basedOn)!;
  return { ...base, basedOn, kind: "armor", name, tier, baseThresholds, baseScore, feature: null, ...over };
}
const overlayOf = (cards: HomebrewCardRow[], items: HomebrewItemRow[] = []) => buildOverlay({ cards, features: [], items });

const NO_FLAGS = { unreadable: [], uncertain: [] };
const read = (over: Partial<typeof warriorReading>, overlay = NO_HOMEBREW) => draftFromReading({ ...warriorReading, domainCards: [], ...over }, false, NO_FLAGS, overlay);

describe("matching a sheet photo to homebrew", () => {
  it("a replacing copy matches under its own name and under the book's, with the book's id and no doubt", () => {
    const overlay = overlayOf(
      [card("whirlwind", { key: "tempest", mode: "replace", name: "Tempest Dance" })],
      [
        weapon("advanced-broadsword", { key: "oathblade", mode: "replace", name: "Oathblade" }),
        armor("improved-gambeson-armor", { key: "bark", mode: "replace", name: "Bark Mail" }),
      ],
    );
    for (const names of [
      { domainCards: ["Tempest Dance"], primaryWeapon: "Oathblade", armor: "Bark Mail" },
      { domainCards: ["Whirlwnd"], primaryWeapon: "Advnced Broadsword", armor: "Improved Gambeson" },
    ]) {
      const result = read(names, overlay);
      expect(result.draft).toMatchObject({ domainCards: ["whirlwind"], primaryWeaponId: "advanced-broadsword", armorId: "improved-gambeson-armor" });
      expect(result.uncertain).toEqual([]);
      expect(result.unmatched).toEqual([]);
    }
  });

  it("a beside copy with its own name matches under its own id; the book's name still means the book's entry", () => {
    const overlay = overlayOf([card("whirlwind", { key: "tempest", mode: "beside", name: "Tempest Dance" })]);
    expect(read({ domainCards: ["Tempest Dance"] }, overlay)).toMatchObject({ draft: { domainCards: ["hb-tempest"] }, uncertain: [] });
    expect(read({ domainCards: ["Whirlwind"] }, overlay)).toMatchObject({ draft: { domainCards: ["whirlwind"] }, uncertain: [] });
  });

  it("a beside copy with the book's name leaves the original and marks the field uncertain, a card photo too", () => {
    const overlay = overlayOf(
      [card("whirlwind", { key: "whirlwind", mode: "beside" })],
      [weapon("advanced-broadsword", { key: "sword", mode: "beside" }), weapon("improved-round-shield", { key: "shield", mode: "beside" }), armor("improved-gambeson-armor", { key: "coat", mode: "beside" })],
    );
    const result = read({ domainCards: ["Whirlwind"] }, overlay);
    expect(result.draft).toMatchObject({
      domainCards: ["whirlwind"],
      primaryWeaponId: "advanced-broadsword",
      secondaryWeaponId: "improved-round-shield",
      armorId: "improved-gambeson-armor",
    });
    expect([...result.uncertain].sort()).toEqual(["armorId", "domainCards", "primaryWeaponId", "secondaryWeaponId"]);

    const photo = read({ photos: [{ kind: "domainCard", cardNames: ["Whirlwind"] }] }, overlay);
    expect(photo.photoCards).toEqual([{ id: "whirlwind", uncertain: true }]);
    expect(photo.uncertain).toContain("domainCards");
  });

  it("a replacing copy wins over a beside copy that carries the book's name, and the field is uncertain", () => {
    const overlay = overlayOf([card("whirlwind", { key: "beside", mode: "beside" }), card("whirlwind", { key: "tempest", mode: "replace", name: "Tempest Dance" })]);
    expect(read({ domainCards: ["Whirlwind"] }, overlay)).toMatchObject({ draft: { domainCards: ["whirlwind"] }, uncertain: ["domainCards"] });
  });

  it("archived entries match nothing: a replaced original comes back under the book's name only", () => {
    const overlay = overlayOf([
      card("whirlwind", { key: "tempest", mode: "replace", name: "Tempest Dance", archivedAt: 1 }),
      card("reckless", { key: "reckless", mode: "beside", archivedAt: 1 }),
    ]);
    expect(read({ domainCards: ["Whirlwind", "Reckless"] }, overlay)).toMatchObject({ draft: { domainCards: ["whirlwind", "reckless"] }, uncertain: [] });
    expect(read({ domainCards: ["Tempest Dance"] }, overlay).unmatched).toEqual([{ field: "domainCards.0", text: "Tempest Dance" }]);
  });

  it("without homebrew the whole result is what it was", () => {
    expect(draftFromReading(warriorReading, false, NO_FLAGS, NO_HOMEBREW)).toEqual(draftFromReading(warriorReading, false));
    expect(importWeapons(WEAPONS)).toEqual(WEAPONS);
    expect(importArmor(ARMOR)).toEqual(ARMOR);
    expect(matchEntry("Advnced Broadsword", WEAPONS)).toEqual({ entry: getWeapon("advanced-broadsword"), ambiguous: false });
  });
});

describe("the review's list and the server's check", () => {
  const overlay = overlayOf(
    [
      card("whirlwind", { key: "tempest", mode: "replace", name: "Tempest Dance" }),
      card("reckless", { key: "reckless", mode: "beside" }),
      card("scramble", { key: "gone", mode: "beside", name: "Gone Card", archivedAt: 1 }),
    ],
    [weapon("advanced-broadsword", { key: "sword", mode: "beside", name: "Oathblade" }), weapon("advanced-broadsword", { key: "old", mode: "beside", name: "Old Blade", archivedAt: 1 })],
  );

  it("offers live entries once and marks them; archived ones and a replacing copy's own id are not offered", () => {
    const cards = importCards(overlay);
    const label = (id: string) => importLabel(cards.find((c) => c.id === id)!);
    expect(label("whirlwind")).toBe("Tempest Dance · Homebrew (the book's Whirlwind)");
    expect(label("hb-reckless")).toBe("Reckless · Homebrew");
    expect(label("reckless")).toBe("Reckless");
    expect(cards.map((c) => c.id)).not.toContain("hb-gone");
    expect(cards.map((c) => c.id)).not.toContain("hb-tempest");
    const weapons = importWeapons(WEAPONS, overlay).map((w) => w.id);
    expect(weapons).toContain("hb-sword");
    expect(weapons).not.toContain("hb-old");
  });

  it("the note names a shared name only when a homebrew entry is one of the two", () => {
    const cards = importCards(overlay);
    expect(sameNameNote(["whirlwind", "reckless"], cards)).toMatch(/more than one “Reckless”, and one is homebrew/);
    expect(sameNameNote(["hb-reckless"], cards)).toMatch(/Reckless/);
    expect(sameNameNote(["whirlwind", "vitality"], cards)).toBeNull();
    expect(sameNameNote([""], cards)).toBeNull();
  });

  it("a draft with homebrew cards and a weapon saves, levels and domains read from the campaign's version", () => {
    const draft = validDraft({ domainCards: ["get-back-up", "whirlwind", "hb-reckless", "scramble", "deadly-focus", "vitality"], primaryWeaponId: "hb-sword" });
    expect(importProblem(draft, false, "book", overlay)).toBeNull();
    const sheet = sheetFromImport(draft, false, undefined, "book", overlay);
    expect(sheet.primaryWeaponId).toBe("hb-sword");
    expect(sheet.domainCards?.owned).toContain("hb-reckless");
    // Without the campaign's homebrew the same draft is refused.
    expect(importProblem(draft, false)).not.toBeNull();
    const above = overlayOf([card("reckless", { key: "reckless", mode: "beside", level: 9 })], [weapon("advanced-broadsword", { key: "sword", mode: "beside" })]);
    expect(importProblem(draft, false, "book", above)).toMatch(/level 9 card/);
  });

  it("refuses an archived entry and a replacing copy's own id", () => {
    const withCard = (id: string) => validDraft({ domainCards: ["get-back-up", id, "reckless", "scramble", "deadly-focus", "vitality"] });
    expect(importProblem(withCard("whirlwind"), false, "book", overlay)).toBeNull();
    expect(importProblem(withCard("hb-tempest"), false, "book", overlay)).toMatch(/Domain cards must come from/);
    expect(importProblem(withCard("hb-gone"), false, "book", overlay)).toMatch(/Domain cards must come from/);
    expect(importProblem(validDraft({ primaryWeaponId: "hb-old" }), false, "book", overlay)).toBe("Choose a primary weapon.");
  });
});
