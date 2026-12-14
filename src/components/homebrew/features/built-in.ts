// The 13 features that run on built-in code (plan homebrew, Q4 a): the engine's class-feature and session-feature
// hooks (src/lib/domain/class-features, src/lib/domain/session-features) run them, not their effect entries. Their
// text is editable; their steps stay read-only until HB17 can switch the built-in part off for a campaign. Pure (no
// React): convex/homebrewFeatures.ts refuses an effects write on a copy of one of them with the same list.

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

/** Whether a homebrew feature copies one of the 13 built-in features (its steps are read-only until HB17). */
export function isBuiltInCopy(basedOn: string | undefined): boolean {
  return basedOn !== undefined && BUILT_IN_FEATURES.has(basedOn);
}
