// Plan homebrew HB18: the character wizard offers the campaign's version. A level 1 homebrew card and Tier 1 homebrew
// gear can be chosen and reach the draft; a replaced card, weapon or armor is offered once (the campaign's copy under the
// book's id); archived and Tier 2 entries are not offered. docs/tasks/TASK-HB18.md.
import { describe, expect, it } from "vitest";

import { buildOverlay } from "@/lib/homebrew/overlay";
import { HOMEBREW_SCHEMA_VERSION, type HomebrewArmorRow, type HomebrewCardRow, type HomebrewContent, type HomebrewWeaponRow } from "@/lib/homebrew/types";
import {
  armorFor,
  domainCardOptions,
  emptyWizard,
  gearSummary,
  normalizeWizard,
  primaryWeaponsFor,
  secondaryWeaponsFor,
  toCharacterDraft,
  wizardCard,
  wizardWeapon,
  type WizardState,
} from "@/lib/party/wizard-logic";
import { getClass } from "@/lib/srd";
import { DOMAIN_CARDS } from "@/lib/srd/domain-cards";
import { getArmor, getWeapon } from "@/lib/srd/equipment-index";

const base = { schemaVersion: HOMEBREW_SCHEMA_VERSION, version: 1 } as const;
const guardian = getClass("guardian")!;
const bookCard = DOMAIN_CARDS.find((c) => c.level === 1 && c.domain === guardian.domains[0])!;
const broadsword = getWeapon("broadsword")!;
const gambeson = getArmor("gambeson-armor")!;

const replacedCard: HomebrewCardRow = { ...base, key: "my-card", mode: "replace", basedOn: bookCard.id, name: "Campaign Card", domain: bookCard.domain, level: 1, type: bookCard.type, recallCost: 1, text: "Campaign text." };
const newCard: HomebrewCardRow = { ...base, key: "oath", mode: "beside", name: "Oath of Iron", domain: guardian.domains[1], level: 1, type: "ability", recallCost: 0, text: "Hold the line." };
const archivedCard: HomebrewCardRow = { ...base, key: "gone", mode: "beside", name: "Gone Card", domain: guardian.domains[0], level: 1, type: "ability", recallCost: 0, text: "Archived.", archivedAt: 1 };
const levelTwoCard: HomebrewCardRow = { ...base, key: "later", mode: "beside", name: "Later Card", domain: guardian.domains[0], level: 2, type: "ability", recallCost: 0, text: "Level 2." };
const otherDomainCard: HomebrewCardRow = { ...base, key: "elsewhere", mode: "beside", name: "Elsewhere", domain: "arcana", level: 1, type: "spell", recallCost: 0, text: "Not a Guardian domain." };

const weapon = (over: Partial<HomebrewWeaponRow>): HomebrewWeaponRow => ({
  ...base,
  key: "w",
  mode: "beside",
  kind: "weapon",
  name: "W",
  slot: "primary",
  category: "physical",
  tier: 1,
  trait: "strength",
  range: "Melee",
  damage: "d8 phy",
  damageType: "physical",
  burden: "one-handed",
  feature: null,
  ...over,
});
const replacedSword = weapon({ key: "better-sword", mode: "replace", basedOn: broadsword.id, name: "Better Broadsword", trait: broadsword.trait, damage: broadsword.damage });
const newAxe = weapon({ key: "iron-axe", name: "Iron Axe", damage: "d10+2 phy" });
const newShield = weapon({ key: "buckler", name: "Bark Buckler", slot: "secondary", damage: "d4 phy" });
const tierTwo = weapon({ key: "big-axe", name: "Big Axe", tier: 2 });
const archivedWeapon = weapon({ key: "old-axe", name: "Old Axe", archivedAt: 1 });

const replacedArmor: HomebrewArmorRow = { ...base, key: "thick-gambeson", mode: "replace", basedOn: gambeson.id, kind: "armor", name: "Thick Gambeson", tier: 1, baseThresholds: { major: 6, severe: 12 }, baseScore: 4, feature: null };
const newArmor: HomebrewArmorRow = { ...base, key: "bark-mail", mode: "beside", kind: "armor", name: "Bark Mail", tier: 1, baseThresholds: { major: 7, severe: 15 }, baseScore: 5, feature: null };

const content: HomebrewContent = {
  cards: [replacedCard, newCard, archivedCard, levelTwoCard, otherDomainCard],
  features: [],
  items: [replacedSword, newAxe, newShield, tierTwo, archivedWeapon, replacedArmor, newArmor],
};
const overlay = buildOverlay(content);
const opts = { hopeAndFear: false, overlay };

function guardianState(over: Partial<WizardState> = {}): WizardState {
  return {
    ...emptyWizard(),
    classId: "guardian",
    subclassId: "stalwart",
    ancestryMode: "single",
    ancestryId: "dwarf",
    communityId: "ridgeborne",
    traits: { agility: 1, strength: 2, finesse: -1, instinct: 0, presence: 1, knowledge: 0 },
    name: "Brakka",
    potion: "Minor Health Potion",
    experiences: ["Blacksmith", "Stubborn"],
    ...over,
  };
}

describe("wizard offers the campaign's cards", () => {
  it("a level 1 homebrew card of the class's domains is offered; a replaced card once, as the campaign's version", () => {
    const cards = domainCardOptions("guardian", opts);
    const ids = cards.map((c) => c.id);
    expect(ids).toContain("hb-oath");
    expect(ids.filter((id) => id === bookCard.id)).toHaveLength(1);
    expect(ids).not.toContain("hb-my-card");
    expect(cards.find((c) => c.id === bookCard.id)).toMatchObject({ name: "Campaign Card", text: "Campaign text.", homebrew: { key: "my-card" } });
    expect(cards.find((c) => c.id === "hb-oath")?.homebrew).toBeDefined();
  });

  it("leaves out archived, level 2 and other-domain homebrew cards", () => {
    const ids = domainCardOptions("guardian", opts).map((c) => c.id);
    expect(ids).not.toContain("hb-gone");
    expect(ids).not.toContain("hb-later");
    expect(ids).not.toContain("hb-elsewhere");
  });

  it("without homebrew the options are the book's", () => {
    const book = domainCardOptions("guardian", { hopeAndFear: false });
    expect(domainCardOptions("guardian", { hopeAndFear: false, overlay: buildOverlay({ cards: [], features: [], items: [] }) })).toEqual(book);
    expect(book.find((c) => c.id === bookCard.id)?.name).toBe(bookCard.name);
  });

  it("names a card as the campaign has it", () => {
    expect(wizardCard(bookCard.id, opts)?.name).toBe("Campaign Card");
    expect(wizardCard(bookCard.id, { hopeAndFear: false })?.name).toBe(bookCard.name);
  });
});

describe("wizard offers the campaign's Tier 1 gear", () => {
  it("homebrew Tier 1 weapons and armor are offered; a replaced one once, under the book's id", () => {
    const primaries = primaryWeaponsFor({ classId: "guardian", subclassId: "stalwart" }, opts);
    const ids = primaries.map((w) => w.id);
    expect(ids).toContain("hb-iron-axe");
    expect(ids.filter((id) => id === broadsword.id)).toHaveLength(1);
    expect(ids).not.toContain("hb-better-sword");
    expect(ids).not.toContain("hb-big-axe");
    expect(ids).not.toContain("hb-old-axe");
    expect(primaries.find((w) => w.id === broadsword.id)?.name).toBe("Better Broadsword");
    expect(secondaryWeaponsFor(opts).map((w) => w.id)).toContain("hb-buckler");
    const armor = armorFor(opts);
    expect(armor.map((a) => a.id)).toContain("hb-bark-mail");
    expect(armor.filter((a) => a.id === gambeson.id)).toHaveLength(1);
    expect(armor.find((a) => a.id === gambeson.id)?.name).toBe("Thick Gambeson");
    expect(wizardWeapon("hb-iron-axe", opts)?.damage).toBe("d10+2 phy");
  });

  it("keeps homebrew picks through normalize and sends them in the draft", () => {
    const state = normalizeWizard(
      guardianState({ primaryWeaponId: "hb-iron-axe", secondaryWeaponId: "hb-buckler", armorId: "hb-bark-mail", domainCards: ["hb-oath", bookCard.id] }),
      opts,
    );
    expect(state).toMatchObject({ primaryWeaponId: "hb-iron-axe", secondaryWeaponId: "hb-buckler", armorId: "hb-bark-mail", domainCards: ["hb-oath", bookCard.id] });
    const draft = toCharacterDraft(state, null);
    expect(draft).toMatchObject({ primaryWeaponId: "hb-iron-axe", secondaryWeaponId: "hb-buckler", armorId: "hb-bark-mail", domainCards: ["hb-oath", bookCard.id] });
  });

  it("drops homebrew picks the campaign does not offer (archived, Tier 2, no overlay)", () => {
    const picks = guardianState({ primaryWeaponId: "hb-old-axe", armorId: "hb-bark-mail", domainCards: ["hb-gone"] });
    expect(normalizeWizard(picks, opts)).toMatchObject({ primaryWeaponId: null, armorId: "hb-bark-mail", domainCards: [] });
    expect(normalizeWizard(guardianState({ primaryWeaponId: "hb-big-axe" }), opts).primaryWeaponId).toBeNull();
    expect(normalizeWizard(picks, { hopeAndFear: false })).toMatchObject({ primaryWeaponId: null, armorId: null, domainCards: [] });
  });

  it("the gear summary reads the campaign's armor", () => {
    const summary = gearSummary(guardianState({ primaryWeaponId: "hb-iron-axe", armorId: "hb-bark-mail" }), opts);
    expect(summary).toContain("Armor Score 5");
    // Bark Mail 7 / 15, +1 for level 1 and +1 for Stalwart's Unwavering (its foundation).
    expect(summary).toContain("Thresholds 9 / 17");
    expect(gearSummary(guardianState({ primaryWeaponId: broadsword.id, armorId: gambeson.id }), opts)).toContain("Armor Score 4");
  });
});
