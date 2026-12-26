import { weaponDice } from "../../../../../../src/lib/domain/dice";
import { NO_HOMEBREW, type HomebrewOverlay } from "../../../../../../src/lib/homebrew/overlay";
import { resolveWeapon, type ResolvedWeapon } from "../../../../../../src/lib/homebrew/resolve/weapon";
import type { Weapon } from "../../../../../../src/lib/srd/types";

export type WeaponSlot = "primary" | "secondary";

export function damageLabel(weapon: Pick<Weapon, "damage">, proficiency: number): string {
  const dmgType = weapon.damage.trim().split(/\s+/)[1] ?? "";
  try {
    const { dice, flat } = weaponDice(weapon.damage, proficiency);
    return `${dice.map((d) => `${d.count}d${d.sides}`).join("+")}${flat ? `+${flat}` : ""}${dmgType ? ` ${dmgType}` : ""}`;
  } catch {
    return weapon.damage;
  }
}

/**
 * The weapons the character can attack with, primary first, as the campaign has them (plan homebrew HB19). The server
 * resolves the slot's id with the same resolver (`resolveWeapon`), so an id it doesn't know is no weapon there either.
 */
export function attackWeapons(
  sheet: { primaryWeaponId?: string | null; secondaryWeaponId?: string | null },
  overlay: HomebrewOverlay = NO_HOMEBREW,
): { slot: WeaponSlot; weapon: ResolvedWeapon }[] {
  const slots: [WeaponSlot, string | null | undefined][] = [
    ["primary", sheet.primaryWeaponId],
    ["secondary", sheet.secondaryWeaponId],
  ];
  return slots.flatMap(([slot, id]) => {
    const weapon = id ? resolveWeapon(overlay, id) : undefined;
    return weapon ? [{ slot, weapon }] : [];
  });
}
