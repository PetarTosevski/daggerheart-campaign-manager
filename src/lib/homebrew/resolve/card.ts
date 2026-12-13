// Resolver leaf: domain cards (plan homebrew, architecture 5). The overlay first, then the SRD list. Imports only the
// domain card list.

import { DOMAIN_CARDS } from "../../srd/domain-cards";
import type { DomainCard } from "../../srd/types";
import { markOf, type HomebrewOverlay } from "../overlay";
import type { HomebrewMark } from "../types";

/** A card as the campaign has it; `homebrew` is set when the campaign's row answers. */
export type ResolvedCard = DomainCard & { homebrew?: HomebrewMark };

let byId: ReadonlyMap<string, DomainCard> | undefined;

/** The SRD card with this id (built on first use, dcm-uh6r). */
function srdCard(id: string): DomainCard | undefined {
  byId ??= new Map(DOMAIN_CARDS.map((c) => [c.id, c]));
  return byId.get(id);
}

/**
 * The card `id` means in this campaign: a replacing or beside row (under the asked id, so sheets keep theirs), else the
 * SRD card. A copy keeps its original's book and art; a card made from scratch reads as core, without art.
 */
export function resolveCard(overlay: HomebrewOverlay, id: string): ResolvedCard | undefined {
  const row = overlay.cards.get(id);
  if (row === undefined) return srdCard(id);
  const original = row.basedOn === undefined ? undefined : srdCard(row.basedOn);
  return {
    id,
    name: row.name,
    level: row.level,
    domain: row.domain,
    type: row.type,
    recallCost: row.recallCost,
    text: row.text,
    source: original?.source ?? "core",
    art: original?.art ?? null,
    homebrew: markOf(row),
  };
}
