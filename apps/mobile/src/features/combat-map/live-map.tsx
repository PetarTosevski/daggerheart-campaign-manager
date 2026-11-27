import { useQuery } from "convex/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { dimLightBadge } from "../../../../../src/lib/domain/combat-map/light";
import { FOG_PAD_SQUARES } from "../../../../../src/lib/domain/combat-map/vision";

import { api, type Id } from "../../convex";
import { colors } from "../../theme/colors";
import { type } from "../../theme/fonts";
import { radius, space } from "../../theme/spacing";

import type { CombatMapLayout, CombatPlayerView } from "./contract";
import { doorAt, doorSlop } from "./doors";
import { CombatMapStage } from "./map-canvas";
import { useDoorSwitch } from "./play/use-door-switch";
import type { MapToken } from "./tokens-layer";
import type { MapHandlers } from "./use-map-view";
import { useMapWalls } from "./use-walls";
import { useExploredSync, useFogMasks, useSeenSync, useStoredExplored, type ViewOk } from "./vision-sync";

type LiveMapProps = { campaignId: Id<"campaigns">; layout: CombatMapLayout };

const NO_TOKENS: readonly MapToken[] = [];

/** A finger that travels less than this (screen points) between down and up is a tap, not a pan (as the editor's). */
export const DOOR_TAP_PT = 8;
/** How long a door notice (out of reach, a failed switch) stays over the map. */
export const DOOR_NOTICE_MS = 3000;
/** The website's out-of-reach note on a door (vision-layer.tsx `OUT_OF_REACH`). */
const OUT_OF_REACH = "Move next to it";

/**
 * A tap on a door on the live map (RB17, answer D1): the same switch as the Doors section (`useDoorSwitch`: same
 * reach, same mutation, shown at once). A tap on no listed door, and every drag or pinch, leave the map to pan and
 * zoom. A door out of reach is not switched; a brief notice says why, as the section's disabled chip does. Offline
 * (writes off) a tap does nothing, as the section's chips are disabled. The GM's map uses it too (RB20): the server
 * lists every door to the GM, always in reach, as on the website. With `enabled` false (the GM's fog brush or a PC
 * preview owns the map) there are no handlers, so the map only pans and zooms.
 */
export function useDoorTaps(campaignId: Id<"campaigns">, mapId: string | null, enabled = true) {
  const doors = useDoorSwitch(campaignId, mapId);
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  function show(text: string | null) {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setNotice(text);
    if (text !== null) timer.current = setTimeout(() => setNotice(null), DOOR_NOTICE_MS);
  }

  const handlers: MapHandlers | undefined =
    mapId === null || !enabled
      ? undefined
      : (toSquare) => ({
          onDragEnd: (p, moved) => {
            if (moved >= DOOR_TAP_PT) return;
            const at = toSquare(p.x, p.y);
            // Screen points per square at the live zoom, from the same conversion (one point to the right).
            const squarePt = 1 / Math.abs(toSquare(p.x + 1, p.y).x - at.x);
            const id = doorAt(doors.objectDoors, doors.wallDoors, at.x, at.y, doorSlop(squarePt));
            const entry = id === null ? undefined : doors.list.find((d) => d.id === id);
            if (!entry || !doors.writes) return;
            if (!entry.reach) {
              show(`${entry.name}: out of reach. ${OUT_OF_REACH}.`);
              return;
            }
            show(null);
            void doors.toggle(entry).then((failed) => {
              if (failed !== null) show(failed);
            });
          },
        });

  return { handlers, notice };
}

/**
 * A player's map: their character's view (R11) with fog, explored areas and the "seen" writes the website makes
 * (dcm-gdzi.11, dcm-gdzi.12), the M3 Darkness dim-light badge (rule switches; Book until the rules load), and a tap on
 * a door switches it (RB17).
 */
export function PlayerLiveMap({ campaignId, layout, view }: LiveMapProps & { view: CombatPlayerView }) {
  const ok: ViewOk | null = view.state === "ok" && view.mapId === layout._id ? view : null;
  const stored = useStoredExplored(campaignId, ok);
  const masks = useFogMasks(ok, stored.mask);
  useExploredSync(campaignId, ok, masks, stored.mask, stored.loaded);
  useSeenSync(campaignId, ok);
  // The published runs; an unrevealed secret door comes as a plain wall (ME4), so it is drawn as one.
  const walls = useMapWalls(campaignId, layout._id, false);
  const darkness = useQuery(api.ruleSettings.get, { campaignId })?.modes.darkness ?? "book";
  const tokens = useMemo(() => (ok ? [...ok.pcs, ...ok.others] : NO_TOKENS), [ok]);
  const badge = ok === null ? null : ok.light === "night" ? "Night: light sources matter" : dimLightBadge(ok.light, darkness);
  const doorTaps = useDoorTaps(campaignId, ok === null ? null : layout._id);

  return (
    <CombatMapStage
      fog={masks}
      handlers={doorTaps.handlers}
      label={`Battle map ${layout.name}`}
      layout={layout}
      overlay={
        <>
          {badge ? (
            <View pointerEvents="none" style={styles.badge} testID="combat-light-badge">
              <Text style={styles.badgeText}>{badge}</Text>
            </View>
          ) : null}
          <DoorNotice notice={doorTaps.notice} />
        </>
      }
      pad={FOG_PAD_SQUARES}
      tokens={tokens}
      walls={walls}
    />
  );
}

/** A door tap's notice (out of reach, a failed switch) over the bottom of the map; nothing without one. */
export function DoorNotice({ notice }: { notice: string | null }) {
  if (!notice) return null;
  return (
    <View pointerEvents="none" style={styles.notice} testID="combat-door-notice">
      <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.badgeText}>
        {notice}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    backgroundColor: "rgba(11, 18, 20, 0.85)",
    borderRadius: radius.pill,
    left: space[2],
    paddingHorizontal: space[3],
    paddingVertical: space[1],
    position: "absolute",
    top: space[2],
    maxWidth: "60%",
  },
  notice: {
    alignSelf: "center",
    backgroundColor: "rgba(11, 18, 20, 0.9)",
    borderRadius: radius.pill,
    bottom: space[2],
    maxWidth: "90%",
    paddingHorizontal: space[3],
    paddingVertical: space[1],
    position: "absolute",
  },
  badgeText: {
    color: colors.parchment,
    fontFamily: type.sans.fontFamily,
    fontSize: 12,
  },
});
