"use client";

import { useAttackPicker } from "../pick-attack";
import type { HudPartProps } from "../state";
import { hudButtonClass } from "../ui";

/**
 * The Attack tab: H3.2's weapon attack picker (`useAttackPicker`). "Weapon attack" opens the picking panel (weapon
 * tiles, roll chips, riders), which takes the bottom of the screen while it is open; a forced attack waiting on you
 * opens with its target locked. Disabled with the picker's reason while it loads or without a weapon.
 */
export function PhoneAttackTab({ state }: HudPartProps) {
  const attack = useAttackPicker(state);
  return (
    <div className="hud-ph-attack">
      <button type="button" className={hudButtonClass("primary")} disabled={!attack.ready} aria-describedby={attack.reason ? "hud-ph-attack-why" : undefined} data-testid="hud-phone-attack" onClick={() => attack.open()}>
        Weapon attack
      </button>
      {attack.reason ? (
        <p id="hud-ph-attack-why" className="hud-ph-muted">
          {attack.reason}
        </p>
      ) : (
        <p className="hud-ph-muted">Pick the weapon, your target and any riders, then roll.</p>
      )}
      {attack.forced.length > 0 ? (
        <ul className="hud-ph-forced" aria-label="Forced attacks">
          {attack.forced.map((f) => (
            <li key={f.requestId}>
              <button type="button" className={hudButtonClass()} disabled={!attack.ready} onClick={() => attack.open({ forcedRequestId: f.requestId })}>
                {f.feature}: attack {f.targets.map((t) => t.name).join(", ")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
