// Resolver leaf: card effects (plan homebrew, architecture 5). The overlay first, then the SRD effect registry.
// Imports only the card effect tables.

import type { CardEffect } from "../../domain/card-effects/types";
import { cardEffect } from "../../srd/card-effects";
import type { HomebrewOverlay } from "../overlay";
import { entryEffectsOf } from "./effects";

/**
 * The effect entry of card `id` in this campaign. A campaign row answers with its own effects (under the asked id), or
 * with none when it has no effect data or its text does not read (the card then shows its text and runs nothing).
 */
export function resolveCardEffect(overlay: HomebrewOverlay, id: string): CardEffect | undefined {
  const row = overlay.cards.get(id);
  if (row === undefined) return cardEffect(id);
  const entry = entryEffectsOf(row);
  return entry === null ? undefined : ({ ...entry, cardId: id } as unknown as CardEffect);
}
