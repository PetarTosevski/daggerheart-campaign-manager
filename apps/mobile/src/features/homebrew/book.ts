import { featureId } from "../../../../../src/lib/domain/feature-effects/ids";
import { NO_HOMEBREW, type HomebrewOverlay } from "../../../../../src/lib/homebrew/overlay";
import { resolveFeature } from "../../../../../src/lib/homebrew/resolve/feature";
import type { HomebrewItemKind } from "../../../../../src/lib/homebrew/types";
import { CLASSES } from "../../../../../src/lib/srd/classes";
import { DOMAIN_CARDS } from "../../../../../src/lib/srd/domain-cards";
import { ARMOR, WEAPONS } from "../../../../../src/lib/srd/equipment";
import { TIERED_ARMOR, TIERED_WEAPONS } from "../../../../../src/lib/srd/equipment-tiers";
import { ANCESTRIES, COMMUNITIES } from "../../../../../src/lib/srd/heritage";
import { LOOT } from "../../../../../src/lib/srd/loot";
import { SUBCLASSES } from "../../../../../src/lib/srd/subclasses";
import { domainName } from "../sheet/catalog";

import { SOURCE_LABEL } from "./specs";

/** One entry of the book a copy can start from, as the copy screen lists it. */
export type BookEntry = {
  id: string;
  name: string;
  detail: string;
  /** The campaign's live copy that stands in for it now, by name. */
  copy?: string;
  /** Its id has no room for a beside copy (a Hope feature). */
  replaceOnly?: true;
};

function cards(overlay: HomebrewOverlay): BookEntry[] {
  return DOMAIN_CARDS.map((card) => ({
    id: card.id,
    name: card.name,
    detail: `Level ${card.level} ${domainName(card.domain)} ${card.type}`,
    copy: overlay.cards.get(card.id)?.name,
  }));
}

function features(overlay: HomebrewOverlay): BookEntry[] {
  const printed: { id: string; of: string }[] = [
    ...CLASSES.flatMap((cls) => [
      { id: featureId("hope", cls.id), of: cls.name },
      ...cls.classFeatures.map((feature) => ({ id: featureId("class", cls.id, feature.name), of: cls.name })),
    ]),
    ...SUBCLASSES.flatMap((sub) =>
      [sub.foundation, sub.specialization, sub.mastery].flat().map((feature) => ({ id: featureId("subclass", sub.id, feature.name), of: sub.name })),
    ),
    ...ANCESTRIES.flatMap((ancestry) => ancestry.features.map((feature) => ({ id: featureId("ancestry", ancestry.id, feature.name), of: ancestry.name }))),
    ...COMMUNITIES.map((community) => ({ id: featureId("community", community.id, community.feature.name), of: community.name })),
  ];
  const seen = new Set<string>();
  return printed.flatMap(({ id, of }) => {
    const book = seen.has(id) ? undefined : resolveFeature(NO_HOMEBREW, id);
    seen.add(id);
    if (book === undefined) return [];
    return [
      {
        id,
        name: book.name,
        detail: `${SOURCE_LABEL[book.source]} · ${of}`,
        copy: overlay.features.get(id)?.name,
        ...(book.source === "hope" ? { replaceOnly: true as const } : {}),
      },
    ];
  });
}

function items(kind: HomebrewItemKind, overlay: HomebrewOverlay): BookEntry[] {
  if (kind === "loot") {
    return LOOT.map((loot) => ({
      id: loot.id,
      name: loot.name,
      detail: `${loot.kind === "consumable" ? "Consumable" : "Loot item"} · ${loot.source === "core" ? "CB" : "HF"} ${loot.page}`,
      copy: overlay.loot.get(loot.id)?.name,
    }));
  }
  if (kind === "armor") {
    return [ARMOR, TIERED_ARMOR].flat().map((armor) => ({ id: armor.id, name: armor.name, detail: `Tier ${armor.tier} armor`, copy: overlay.armor.get(armor.id)?.name }));
  }
  return [WEAPONS, TIERED_WEAPONS]
    .flat()
    .map((weapon) => ({ id: weapon.id, name: weapon.name, detail: `Tier ${weapon.tier} ${weapon.slot} weapon`, copy: overlay.weapons.get(weapon.id)?.name }));
}

/** Everything of one type the book offers to copy, with the campaign's live copies named. */
export function bookEntries(type: "card" | "feature" | HomebrewItemKind, overlay: HomebrewOverlay): BookEntry[] {
  if (type === "card") return cards(overlay);
  if (type === "feature") return features(overlay);
  return items(type, overlay);
}

/** The entries whose name, detail (class, ancestry, tier) or copy's name contains `query`; none without a query. */
export function findInBook(entries: readonly BookEntry[], query: string): BookEntry[] {
  const wanted = query.trim().toLowerCase();
  if (wanted === "") return [];
  return entries.filter((entry) => [entry.name, entry.detail, entry.copy ?? ""].some((text) => text.toLowerCase().includes(wanted)));
}
