/**
 * Which entry gives a tag or condition its mods (On Fire, Breaking Blow, Chokehold): an instance stores the tag alone, so
 * the riders come from the entry that gives a tag of that name. One reader for a PC's attack (./combatActions.ts,
 * `instanceAttackedRiders`) and the bearer's own riders (./adversaryFeatures.ts, `instanceBearerRiders`; plan homebrew HB21).
 */
import { conditionStepsOf } from "../../src/lib/domain/adversary-effects/run";
import type { Mod } from "../../src/lib/domain/card-effects/types";
import { featureEffectIn } from "../../src/lib/domain/feature-effects/passives";
import { isEmptyOverlay, type HomebrewOverlay } from "../../src/lib/homebrew/overlay";
import { resolveAdversaryEffects } from "../../src/lib/homebrew/resolve/adversary-effects";
import { resolveCardEffect } from "../../src/lib/homebrew/resolve/card-effect";
import { allAdversaryEffects } from "../../src/lib/srd/adversary-effects/index";
import { allCardEffects } from "../../src/lib/srd/card-effects/index";
import { allFeatureEffects } from "../../src/lib/srd/feature-effects/index";

export type TagRiderSource = { kind: "pc"; sourceId: string } | { kind: "adversary"; feature: string };
export type TagRider = { source: TagRiderSource; mods: readonly Mod[] };
/** Which overlay list would replace an SRD entry (plan homebrew HB7), and the entry's id there. */
type TagRiderFrom = TagRider & { list: "cards" | "features" | "adversaries"; id: string };
/** SRD entries only (plan homebrew: a module-level map never holds campaign rows): every entry per tag, in SRD order. */
let TAG_RIDERS: Map<string, TagRiderFrom[]> | null = null;

/** Adds each tag or condition with mods the uses give, once per tag (the first one wins). */
function addTagRiders<T extends TagRider>(map: Map<string, T>, uses: readonly { steps: readonly unknown[] }[], make: (mods: readonly Mod[]) => T): void {
  for (const [name, step] of conditionStepsOf(uses.map((u) => u.steps))) {
    if (step.mods && step.mods.length > 0 && !map.has(name)) map.set(name, make(step.mods));
  }
}

function srdTagRiders(): Map<string, TagRiderFrom[]> {
  if (TAG_RIDERS === null) {
    const map = new Map<string, TagRiderFrom[]>();
    const add = (list: TagRiderFrom["list"], id: string, source: TagRiderSource, uses: readonly { steps: readonly unknown[] }[]) => {
      const own = new Map<string, TagRiderFrom>();
      addTagRiders(own, uses, (mods) => ({ source, mods, list, id }));
      for (const [name, entry] of own) map.set(name, [...(map.get(name) ?? []), entry]);
    };
    for (const e of allCardEffects().values()) add("cards", e.cardId, { kind: "pc", sourceId: e.cardId }, e.uses);
    for (const e of allFeatureEffects().values()) add("features", e.featureId, { kind: "pc", sourceId: e.featureId }, e.uses);
    for (const [id, list] of allAdversaryEffects()) for (const e of list) add("adversaries", id, { kind: "adversary", feature: e.feature }, e.uses);
    TAG_RIDERS = map;
  }
  return TAG_RIDERS;
}

/**
 * Plan homebrew HB7: the tags and conditions with mods the campaign's own cards, features and adversaries give (read per
 * call, never cached). A live replacing row counts under its original's id (the id its holders hold).
 */
function overlayTagRiders(overlay: HomebrewOverlay): Map<string, TagRider> {
  const map = new Map<string, TagRider>();
  const own = (id: string, row: { mode: string; archivedAt?: number; basedOn?: string }) => !(row.mode === "replace" && row.archivedAt === undefined && row.basedOn !== undefined && row.basedOn !== id);
  for (const [id, row] of overlay.cards) if (own(id, row)) addTagRiders(map, resolveCardEffect(overlay, id)?.uses ?? [], (mods) => ({ source: { kind: "pc", sourceId: id }, mods }));
  for (const [id, row] of overlay.features) if (own(id, row)) addTagRiders(map, featureEffectIn(overlay, id)?.uses ?? [], (mods) => ({ source: { kind: "pc", sourceId: id }, mods }));
  for (const id of overlay.adversaries.keys()) for (const e of resolveAdversaryEffects(overlay, id)) addTagRiders(map, e.uses, (mods) => ({ source: { kind: "adversary", feature: e.feature }, mods }));
  return map;
}

/**
 * Finds the first entry (card, PC feature, adversary feature) giving a tag or condition of a name with mods. Plan homebrew
 * HB7: the campaign's own entries first (`overlayTagRiders`), then the SRD's, skipping one the campaign replaces.
 */
export function tagRiders(overlay: HomebrewOverlay): (tag: string) => TagRider | undefined {
  let own: ReadonlyMap<string, TagRider> | null = null;
  return (tag) => {
    if (!isEmptyOverlay(overlay)) own ??= overlayTagRiders(overlay);
    return own?.get(tag) ?? srdTagRiders().get(tag)?.find((e) => !overlay[e.list].has(e.id));
  };
}
