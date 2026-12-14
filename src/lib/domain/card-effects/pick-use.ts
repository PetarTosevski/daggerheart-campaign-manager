import type { CardEffect, CardUse } from "./types";

/**
 * The use a play asks for: by id, or the card's action use (else its first). Its own leaf module so client models that
 * only pick a use (drawer/use, pick-feature) don't pull the whole runner into the Combat Map's initial JS (HB15 bundle).
 */
export function pickUse(effect: CardEffect, useId?: string): CardUse | undefined {
  if (useId !== undefined) return effect.uses.find((u) => u.id === useId);
  return effect.uses.find((u) => u.activation.kind === "action") ?? effect.uses[0];
}
