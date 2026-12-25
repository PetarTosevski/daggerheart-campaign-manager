// Pure display helpers for the Party roster and the character sheet (ported from
// reference/designs/project/Party.dc.html). The dashboard's party cards read only
// ./party-display-tiles and take their text from the server (SW4).

import { DOMAINS } from "@/lib/srd/domains";
import { ANCESTRIES, COMMUNITIES } from "@/lib/srd/heritage";
import type { DomainId } from "@/lib/srd/types";
import type { CharacterSheet } from "@/lib/validation/characters";

// NB3: the portrait helpers live in ./portrait-source, so the campaign shell's avatar (on every campaign route) loads
// them without the ancestry, community and subclass lists below. Re-exported here for the existing importers.
export { fitWithin, portraitAncestryId, portraitSource, type PortraitSource } from "./portrait-source";
// SW4: the resource tiles live in ./party-display-tiles, so the dashboard loads them without the lists below.
export { applyResourceDelta, resourceTiles, segments, TILE_ART, tileLook, type Resource, type Tile, type TileKey } from "./party-display-tiles";

// CL9: SRD leaf modules, not the @/lib/srd barrel (its helpers close over every list, domain cards and all tiers).
const getAncestry = (id: string) => ANCESTRIES.find((a) => a.id === id);
const getCommunity = (id: string) => COMMUNITIES.find((c) => c.id === id);
const getDomain = (id: string) => DOMAINS.find((d) => d.id === id);

/** Domain emblems from the Party board (`.dom-<domain>` classes), as design asset ids. */
export const DOMAIN_ICONS: Readonly<Record<string, string>> = {
  arcana: "dbed3c9d6a72831c3c1947f041778474",
  blade: "3269197f5cbf0e70936015d2d16cbbcb",
  bone: "6b9a054e5e6a373f1ff6f54c4e337612",
  codex: "851048dfc8fa331e4cd77c16c40a4167",
  grace: "da4640f852b6ab28b37e87f8910caff9",
  midnight: "00781088d1823e6e9800092acb9e2152",
  sage: "903ded076fded425a8adcea4c91e1173",
  splendor: "d5deed750bc84bc6862cdd8853d4a282",
  valor: "37376d440b57ebf60e14f9cdc002e754",
  dread: "43e1316c00829c7caebd8ca07c094984",
};

const FALLBACK_BANNER = "#5b2b2b";

/** The class banner: the two domain colours with the board's faint rings. */
export function domainBanner(domains: readonly DomainId[]): string {
  const [a, b] = [domains[0], domains[1] ?? domains[0]].map((d) => (d && getDomain(d)?.color) || FALLBACK_BANNER);
  return [
    "radial-gradient(circle at 84% 50%, rgba(255, 255, 255, 0.10) 0 16%, transparent 17%)",
    "radial-gradient(circle at 84% 50%, transparent 0 24%, rgba(255, 255, 255, 0.08) 25% 27%, transparent 28%)",
    "radial-gradient(circle at 70% 20%, transparent 0 9%, rgba(255, 255, 255, 0.07) 10% 11%, transparent 12%)",
    "radial-gradient(ellipse at 50% 120%, rgba(0, 0, 0, 0.35), transparent 60%)",
    `linear-gradient(100deg, ${a} 0%, ${a} 34%, ${b} 66%, ${b} 100%)`,
  ].join(", ");
}

type Heritage = Pick<CharacterSheet, "ancestry" | "communityId">;

/**
 * "Elf", "Elf / Orc" (or the mixed heritage's name), "Shapeshifter (Elf form)": the one ancestry label of
 * the roster and the sheet (dcm-bxp.15; src/app/.../party/[characterId]/sheet-helpers.ts re-exports it).
 */
export function ancestryLabel(ancestry: CharacterSheet["ancestry"]): string {
  const name = (id: string) => getAncestry(id)?.name ?? id;
  if (ancestry.kind === "single") return name(ancestry.id);
  if (ancestry.kind === "mixed") return ancestry.name.trim() || `${name(ancestry.first)} / ${name(ancestry.second)}`;
  return `Shapeshifter (${name(ancestry.form)} form)`;
}

/** "Dwarf · Ridgeborne". */
export function heritageLine(sheet: Heritage): string {
  return [ancestryLabel(sheet.ancestry), getCommunity(sheet.communityId)?.name].filter(Boolean).join(" · ");
}

export type Owner = { ownerId: string; mine: boolean };
export type Table = { gm: { userId: string; name: string }; players: readonly { userId: string; name: string }[] };

/** The owner badge: "Unassigned" while the GM holds it, else "Yours" or the player's name. */
export function ownerLabel(character: Owner, table: Table | undefined): string {
  if (table && character.ownerId === table.gm.userId) return "Unassigned";
  if (character.mine) return "Yours";
  const player = table?.players.find((p) => p.userId === character.ownerId);
  return player?.name ?? (table ? "Former player" : "…");
}
