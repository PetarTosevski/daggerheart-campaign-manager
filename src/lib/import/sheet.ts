// Builds the stored sheet from a reviewed photo-import draft, with the rules
// checks the server applies (the review screen runs the same checks to keep
// Save disabled). Pure: no framework imports, relative imports only.

import type { MulticlassSpellcastMode } from "../domain/characters/spellcast";
import { unlockLevel } from "../domain/level-up/index";
import { assertEquipment, assertSource as assertSourceRule } from "../equipment-rules";
import { RuleError } from "../errors/app-error";
import { NO_HOMEBREW, type HomebrewOverlay } from "../homebrew/overlay";
import { getAncestry, getClass, getCommunity, getSubclass, type Source } from "../srd/index";
import type { CharacterSheetInput } from "../validation/characters";
import { importAdvancements } from "./advancements";
import { importDraftSchema, type ImportDraft } from "./draft";
import { importCard } from "./homebrew";

/** The most domain cards in a loadout (CB 101: "a maximum of five active domain cards"). */
const LOADOUT_MAX = 5;

function refuse(message: string): never {
  throw new RuleError("PHOTO_IMPORT_RULE", message);
}

function assertSource(source: Source, allowExpansion: boolean, what: string) {
  assertSourceRule(source, allowExpansion, what, "PHOTO_IMPORT_RULE");
}

/**
 * The sheet for a reviewed draft at any level. Checks the class, subclass,
 * heritage and domain cards (from the class's domains, at or below the level),
 * equipment through the shared rules (src/lib/equipment-rules.ts, the same
 * ones the server applies), and marked HP and Stress
 * within their maximums. PI1: the ticked advancements become the sheet's
 * advancements, trait marks, subclass rank, multiclass and Combo Die as
 * levelling up in the app would have made them, and the card count must be
 * exactly what the level and ticks allow (`importAdvancements`; its first
 * problem is the refusal). Throws a `ZodError` for a malformed draft and a
 * `RuleError` (PHOTO_IMPORT_RULE) for a rules problem. `multiclassSpellcast`: the campaign's house rule (dcm-jh6d.72;
 * off Book, a multiclass without an original Spellcast trait may have picked any trait). `overlay` (plan homebrew HB20):
 * the campaign's cards, weapons and armor by the same rules; an archived one, or a replacing copy's own `hb-` id, is
 * refused like an unknown one.
 */
export function sheetFromImport(
  input: ImportDraft,
  allowExpansion: boolean,
  newId: () => string = () => crypto.randomUUID(),
  multiclassSpellcast: MulticlassSpellcastMode = "book",
  overlay: HomebrewOverlay = NO_HOMEBREW,
): CharacterSheetInput {
  const draft = importDraftSchema.parse(input);
  const cls = getClass(draft.classId);
  if (!cls) refuse("Choose a class.");
  assertSource(cls.source, allowExpansion, cls.name);
  const sub = getSubclass(draft.subclassId);
  if (!sub || sub.classId !== cls.id) refuse("Choose a subclass of the class.");

  const ancestryIds =
    draft.ancestry.kind === "single"
      ? [draft.ancestry.id]
      : draft.ancestry.kind === "mixed"
        ? [draft.ancestry.first, draft.ancestry.second]
        : [draft.ancestry.form];
  for (const id of ancestryIds) {
    const a = getAncestry(id);
    if (!a) refuse("Choose an ancestry.");
    assertSource(a.source, allowExpansion, a.name);
  }
  if (draft.ancestry.kind === "shapeshifter") assertSource("hope-and-fear", allowExpansion, "Shapeshifter");
  if (draft.ancestry.kind === "mixed" && draft.ancestry.first === draft.ancestry.second) refuse("A mixed ancestry needs two different ancestries.");
  const community = getCommunity(draft.communityId);
  if (!community) refuse("Choose a community.");
  assertSource(community.source, allowExpansion, community.name);

  assertEquipment(
    { level: draft.level, classId: cls.id, subclassId: sub.id, primaryWeaponId: draft.primaryWeaponId, secondaryWeaponId: draft.secondaryWeaponId, armorId: draft.armorId },
    allowExpansion,
    { code: "PHOTO_IMPORT_RULE", overlay },
  );

  const ticks = draft.advancementTicks ?? [];
  const multiclassed = ticks.some((t) => t.option === "multiclass");
  if (multiclassed && !draft.multiclass) refuse("Choose the class you multiclassed into.");
  const multiclass = multiclassed ? draft.multiclass : undefined;
  const reach = { classId: cls.id, multiclass };
  const domains = new Set<string>([...cls.domains, ...(multiclass ? [multiclass.domainId] : [])]);
  for (const id of draft.domainCards) {
    const card = importCard(id, overlay);
    if (!card || !domains.has(card.domain)) refuse(multiclass ? "Domain cards must come from the class's or the multiclass's domains." : "Domain cards must come from the class's domains.");
    // Book reach (CB 110): the class's domains at the level or lower, the multiclass domain at half the level rounded up.
    if ((unlockLevel(reach, card) ?? Infinity) > draft.level) refuse(`${card.name} is a level ${card.level} card.`);
    assertSource(card.source, allowExpansion, card.name);
  }
  if (new Set(draft.domainCards).size !== draft.domainCards.length) refuse("Each domain card can be taken once.");
  if (draft.hp > draft.hpMax) refuse("Marked Hit Points can't exceed the maximum.");
  if (draft.stress > draft.stressMax) refuse("Marked Stress can't exceed the maximum.");

  const experiences = draft.experiences.map((e) => ({ id: newId(), ...e }));
  const advanced = importAdvancements(
    { level: draft.level, classId: cls.id, subclassId: sub.id, ...(multiclass ? { multiclass } : {}), ticks, domainCards: draft.domainCards, experiences },
    allowExpansion,
    multiclassSpellcast,
    overlay,
  );
  if (advanced.problems.length > 0) refuse(advanced.problems[0]!);

  return {
    name: draft.name,
    pronouns: draft.pronouns,
    description: draft.description,
    level: draft.level,
    classId: cls.id,
    subclassId: sub.id,
    ancestry: draft.ancestry,
    communityId: community.id,
    ...(draft.ancestry.kind === "shapeshifter" ? { transformationId: "shapeshifter" } : {}),
    traits: draft.traits,
    traitMarks: advanced.traitMarks,
    advancements: advanced.advancements,
    subclassRank: advanced.subclassRank,
    ...(advanced.multiclass ? { multiclass: advanced.multiclass } : {}),
    ...(advanced.comboDie === undefined ? {} : { classState: { comboDie: advanced.comboDie } }),
    evasion: draft.evasion,
    hpMax: draft.hpMax,
    hp: draft.hp,
    stressMax: draft.stressMax,
    stress: draft.stress,
    hope: draft.hope,
    scars: 0,
    armorMarked: draft.armorMarked,
    proficiency: draft.proficiency,
    primaryWeaponId: draft.primaryWeaponId,
    ...(draft.secondaryWeaponId ? { secondaryWeaponId: draft.secondaryWeaponId } : {}),
    ...(draft.armorId ? { armorId: draft.armorId } : {}),
    inventory: draft.inventory.map((name) => ({ id: newId(), name })),
    gold: draft.gold,
    experiences,
    domainCards: { owned: [...draft.domainCards], loadout: draft.domainCards.slice(0, LOADOUT_MAX) },
    background: [],
    connections: [],
    notes: "",
  };
}

/** The first problem with a draft as a message, or null when it would save. For the review screen. */
export function importProblem(
  draft: ImportDraft,
  allowExpansion: boolean,
  multiclassSpellcast: MulticlassSpellcastMode = "book",
  overlay: HomebrewOverlay = NO_HOMEBREW,
): string | null {
  try {
    // Distinct ids: an "experiences" pick needs two different Experiences (PI2 found one shared id refused every one).
    let next = 0;
    sheetFromImport(draft, allowExpansion, () => `check-${next++}`, multiclassSpellcast, overlay);
    return null;
  } catch (error) {
    if (error instanceof RuleError) return error.message;
    if (error instanceof Error && error.name === "ZodError") {
      const issue = (error as Error & { issues?: { path: PropertyKey[]; message: string }[] }).issues?.[0];
      return issue ? `${issue.path.map(String).join(".") || "draft"}: ${issue.message}` : "Check the sheet.";
    }
    throw error;
  }
}
