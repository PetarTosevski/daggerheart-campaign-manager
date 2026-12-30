/**
 * The fixed directions the checker may choose from (plan backstory-assistant, BS1). The checker reads the GM's secrets
 * and answers with one id of this list, never with words of its own that reach the player: the talker gets only the
 * sentence written here. Keep every sentence neutral, so a direction says nothing about why it was picked.
 */
export const STEERS = {
  family: "A good next question could be about the character's family, or the people who raised them.",
  home: "A good next question could be about the place where the character grew up.",
  recentYears: "A good next question could be about what the character did in the last few years.",
  debts: "A good next question could be about someone the character owes, or someone they fear.",
  beliefs: "A good next question could be about what the character believes in, or stopped believing in.",
  leaving: "A good next question could be about why the character left home.",
  party: "A good next question could be about how the character met someone in the party.",
  loss: "A good next question could be about something or someone the character lost.",
  ambition: "A good next question could be about what the character wants most.",
  loosen: "Invite the player to keep one detail of their story open or less certain, as something to find out in play.",
} as const satisfies Record<string, string>;

export type SteerId = keyof typeof STEERS;
/** `none`: no direction, the talker chooses its own question. */
export type Steer = SteerId | "none";

export const STEER_IDS = Object.keys(STEERS) as SteerId[];

export function isSteerId(value: unknown): value is SteerId {
  return typeof value === "string" && Object.hasOwn(STEERS, value);
}

/** The fixed sentence of a steer, or null for `none`. */
export function steerSentence(steer: Steer): string | null {
  return steer === "none" ? null : STEERS[steer];
}
