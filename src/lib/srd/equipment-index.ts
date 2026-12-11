// Weapon and armor lookups over the two equipment files only (RD4b). Pure data: no framework imports, relative imports
// only (bundled into Convex). The `./index` barrel's `getWeapon` / `getArmor` read the same lists; this leaf spares a
// client module the barrel's other lists (domain cards, classes, heritage, art).

import { ARMOR as TIER1_ARMOR, WEAPONS as TIER1_WEAPONS } from "./equipment";
import { TIERED_ARMOR, TIERED_WEAPONS } from "./equipment-tiers";
import type { Armor, Weapon } from "./types";

/** A weapon of any tier (Tier 1 first, as in the barrel's `WEAPONS`). */
export const getWeapon = (id: string): Weapon | undefined => TIER1_WEAPONS.find((w) => w.id === id) ?? TIERED_WEAPONS.find((w) => w.id === id);
/** An armor of any tier (Tier 1 first, as in the barrel's `ARMOR`). */
export const getArmor = (id: string): Armor | undefined => TIER1_ARMOR.find((a) => a.id === id) ?? TIERED_ARMOR.find((a) => a.id === id);
