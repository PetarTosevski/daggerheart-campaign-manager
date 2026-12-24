// The 13 features that run on built-in code (plan homebrew, Q4 a; HB17). Pure: bundled into Convex, shared with the
// sheet, the dice box and the phone.
//
// Their effect entries delegate to D5 code (class-features/classes, session-features), and some of that code also runs
// outside the entry: dice-box options (`rollOptions`), prompts after a roll (`afterDualityRoll`), the D5 features panel
// (`classFeatures.use`), session start (Luckbringer's Hope, the moon die) and the Tide tokens a roll places. In a
// campaign whose live replacing copy of one of them has its own steps (its `uses` differ from the book's), that
// built-in part is off and the copy's steps run instead (the feature runner reads the copy under the original id, HB9).
// A text-only edit, a beside copy, an archived copy, or a copy whose steps were set back to the book's leaves it on.
//
// Only the parts that START something switch off. What the built-in version already put on a sheet (a Rally Die, an
// Unstoppable Die, Hexes, Rogue's Dodge, a moon die, Tide tokens) stays until its normal end: the session-end and rest
// clean-ups (`onSessionEnd`, `onRest`, `sessionEndFeatures`) and the D5 actions that end such state keep running.
//
// This module is the light list (no SRD table: the Homebrew page's first load imports it); ./built-in-off.ts decides.

/** The feature ids of the 13 built-in features, with the name the editor shows. */
export const BUILT_IN_FEATURES: ReadonlyMap<string, string> = new Map([
  ["class:bard:rally", "Rally"],
  ["class:wizard:strange-patterns", "Strange Patterns"],
  ["hope:druid", "Evolution"],
  ["class:druid:beastform", "Beastform"],
  ["class:sorcerer:channel-raw-power", "Channel Raw Power"],
  ["class:guardian:unstoppable", "Unstoppable"],
  ["hope:rogue", "Rogue’s Dodge"],
  ["class:witch:hex", "Hex"],
  ["subclass:moon:lunar-phases", "Lunar Phases"],
  ["class:assassin:marked-for-death", "Marked for Death"],
  ["class:brawler:combo-strike", "Combo Strikes"],
  ["ancestry:halfling:luckbringer", "Luckbringer"],
  ["community:seaborne:know-the-tide", "Know the Tide"],
]);

export const LUCKBRINGER_FEATURE = "ancestry:halfling:luckbringer";
export const LUNAR_PHASES_FEATURE = "subclass:moon:lunar-phases";
export const KNOW_THE_TIDE_FEATURE = "community:seaborne:know-the-tide";

/**
 * The D5 keys that START a built-in feature's state, by the feature they belong to: Hope features and class actions
 * (`FeatureMeta.key`), dice-box options (`RollOption.key`) and roll prompts (`RollPrompt.key`). Keys that only end
 * state (`unstoppableHit`, `endUnstoppable`, `clearHexes`) and the Rally Die spend (`rallyDieStress`) are not listed.
 */
export const BUILT_IN_KEYS: Readonly<Record<string, string>> = {
  rally: "class:bard:rally",
  strangePatterns: "class:wizard:strange-patterns",
  strangePatternsBenefit: "class:wizard:strange-patterns",
  evolution: "hope:druid",
  beastform: "class:druid:beastform",
  channelRawPower: "class:sorcerer:channel-raw-power",
  unstoppable: "class:guardian:unstoppable",
  roguesDodge: "hope:rogue",
  hex: "class:witch:hex",
  markedForDeath: "class:assassin:marked-for-death",
  comboStrike: "class:brawler:combo-strike",
};

/** Whether a homebrew feature copies one of the 13 built-in features. */
export function isBuiltInCopy(basedOn: string | undefined): boolean {
  return basedOn !== undefined && BUILT_IN_FEATURES.has(basedOn);
}
