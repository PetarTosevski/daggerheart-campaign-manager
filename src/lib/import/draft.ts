// The photo-import draft (D5 T7): what Claude reads from a paper sheet and the
// GM reviews before anything is saved. Pure: no framework imports, relative
// imports only (bundled into Convex and the client).

import * as z from "../zod";

import { TRAIT_IDS } from "../srd/types";
import { ADVANCEMENT_OPTIONS } from "../validation/character-constants";
import { characterSheetSchema, experienceSchema } from "../validation/characters";
import type { PhotoKind } from "./photo-types";

export { MAX_PHOTOS, PHOTO_KINDS, PHOTO_TYPES, type PhotoKind } from "./photo-types";

/**
 * One ticked advancement box on the paper sheet's level-up page (PI1): the tier (2: levels 2-4, 3: 5-7, 4: 8-10), the
 * option and which of its boxes (0-based; Proficiency and Multiclass have one box that takes both of a level's picks).
 * `targets`: a "traits" tick's two trait ids; an "experiences" tick's two Experiences as their positions in the
 * draft's `experiences` ("0", "2"). Other options carry none: the "domainCard" tick's card is assigned from the
 * imported cards (src/lib/import/advancements.ts).
 */
export const advancementTickSchema = z
  .object({
    tier: z.number().int().min(2).max(4),
    option: z.enum(ADVANCEMENT_OPTIONS),
    slot: z.number().int().min(0).max(2),
    targets: z.array(z.string().min(1).max(80)).max(2).optional(),
  })
  .strict();

export type AdvancementTick = z.infer<typeof advancementTickSchema>;

/** The class a multiclassed character took (CB 110-111), needed with a "multiclass" tick. */
export const importMulticlassSchema = z
  .object({ classId: z.string().min(1), domainId: z.string().min(1), subclassId: z.string().min(1), spellcastTrait: z.enum(TRAIT_IDS).optional() })
  .strict();

/**
 * A reviewed draft: the sheet fields of `characterSheetSchema` a paper sheet
 * shows, at any level. Lists come as plain values; `sheetFromImport` gives
 * them ids. Cross-field rules (SRD ids, tiers, domains) live in
 * `sheetFromImport`, so a draft can parse and still be refused.
 */
export const importDraftSchema = characterSheetSchema
  .pick({
    name: true,
    pronouns: true,
    description: true,
    level: true,
    classId: true,
    subclassId: true,
    ancestry: true,
    communityId: true,
    traits: true,
    evasion: true,
    hpMax: true,
    hp: true,
    stressMax: true,
    stress: true,
    hope: true,
    armorMarked: true,
    proficiency: true,
    primaryWeaponId: true,
    secondaryWeaponId: true,
    armorId: true,
    gold: true,
  })
  .extend({
    hope: z.number().int().min(0).max(6),
    experiences: z.array(experienceSchema.omit({ id: true })).max(12),
    domainCards: z.array(z.string().min(1)).max(40),
    inventory: z.array(z.string().trim().min(1).max(200)).max(60),
    /** PI1: the ticked advancement boxes. Optional so drafts from before PI1 still parse; absent = none ticked. */
    advancementTicks: z.array(advancementTickSchema).max(30).optional(),
    /** PI1: the multiclass, with a "multiclass" tick. */
    multiclass: importMulticlassSchema.optional(),
  })
  .strict();

export type ImportDraft = z.infer<typeof importDraftSchema>;

/** A field Claude read but could not match to the rules data: the field's path and the text it read. */
export type Unmatched = { field: string; text: string };

/**
 * What `photoImport.read` returns: a draft to review (it may not validate yet) and the fields to check. Paths are the
 * draft's ("classId", "hp", "traits.agility", "experiences.1.value"); a whole list is flagged by its name
 * ("experiences", "domainCards", "inventory").
 */
export type PhotoReadResult = {
  draft: ImportDraft;
  /** Fields Claude could not read: the review form shows them empty, in red (PS2). */
  unreadable: string[];
  /** Fields Claude read but is not sure of (messy handwriting): its guess is kept, in red (PS2). */
  uncertain: string[];
  /** Fields whose text matched nothing in the rules data. */
  unmatched: Unmatched[];
  /** True when nothing usable came back (refusal, cut-off or non-JSON reply): every field is unreadable (PS2). */
  blank: boolean;
  /** PI1: what each photo shows, in upload order. */
  photos: { kind: PhotoKind }[];
  /**
   * PI1: the domain cards recognised on card photos (already in `draft.domainCards`), `uncertain` when Claude was not
   * sure of the name. Names that matched nothing are in `unmatched` with the field "photoCards".
   */
  photoCards: { id: string; uncertain: boolean }[];
};
