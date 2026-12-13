/**
 * The features a sheet holds in a campaign and the Flying effect id. Split out of `./featureRunner` (dcm-uh6r) so the
 * feature drawer (the HUD sheet) does not load the feature runner, the card runner and the vision engine;
 * `./featureRunner` re-exports both.
 */
import { owned, type OwnedFeature } from "../../src/lib/domain/feature-effects/owned";
import type { FeatureSource } from "../../src/lib/domain/feature-effects/types";
import type { HomebrewOverlay } from "../../src/lib/homebrew/overlay";
import { resolveOptions } from "../../src/lib/frames/options";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import type { Doc } from "../_generated/dataModel";

/** The sheet effect the Flying toggle writes (Q16): "a sheet effect until turned off". */
export const FLYING_EFFECT_ID = "flying";

type Campaign = Pick<Doc<"campaigns">, "frameId" | "options">;

/**
 * The features the sheet holds in this campaign (the Hope & Fear option decides H&F content; `overlay`, plan homebrew
 * HB4: the campaign's homebrew from `contentOf`, absent: none). Without an overlay no equipped homebrew item can hold a
 * feature, so no feature has source `item` (the first signature says so for callers that have not got one yet).
 */
export function ownedHere(sheet: CharacterSheet, campaign: Campaign): (OwnedFeature & { source: FeatureSource })[];
export function ownedHere(sheet: CharacterSheet, campaign: Campaign, overlay: HomebrewOverlay | undefined): OwnedFeature[];
export function ownedHere(sheet: CharacterSheet, campaign: Campaign, overlay?: HomebrewOverlay): OwnedFeature[] {
  const hopeAndFear = resolveOptions(campaign.frameId, campaign.options).hopeAndFear;
  return owned(sheet, overlay === undefined ? { hopeAndFear } : { hopeAndFear, overlay });
}
