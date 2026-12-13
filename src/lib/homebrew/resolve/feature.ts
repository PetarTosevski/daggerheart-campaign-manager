// Resolver leaf: printed class, subclass, ancestry and community features (plan homebrew, architecture 5). The overlay
// first, then the SRD lists the features are printed in (classes, subclasses, heritage). Feature ids as
// src/lib/domain/feature-effects/ids.ts builds them.

import { featureId, parseFeatureId } from "../../domain/feature-effects/ids";
import { CLASSES } from "../../srd/classes";
import { ANCESTRIES, COMMUNITIES } from "../../srd/heritage";
import { SUBCLASSES } from "../../srd/subclasses";
import type { Feature } from "../../srd/types";
import { HOMEBREW_FEATURE_OWNER } from "../ids";
import { markOf, type HomebrewOverlay } from "../overlay";
import type { HomebrewFeatureSource, HomebrewMark } from "../types";

/** A printed feature as the campaign has it; `homebrew` is set when the campaign's row answers. */
export interface ResolvedFeature {
  featureId: string;
  source: HomebrewFeatureSource;
  /** The class, subclass, ancestry or community id; `homebrew` for a beside feature. */
  owner: string;
  name: string;
  text: string;
  homebrew?: HomebrewMark;
}

let byId: ReadonlyMap<string, ResolvedFeature> | undefined;

function add(map: Map<string, ResolvedFeature>, source: HomebrewFeatureSource, owner: string, f: Feature): void {
  const id = source === "hope" ? featureId("hope", owner) : featureId(source, owner, f.name);
  if (!map.has(id)) map.set(id, { featureId: id, source, owner, name: f.name, text: f.text });
}

/** The SRD's printed features by id (built on first use, dcm-uh6r). */
function srdFeature(id: string): ResolvedFeature | undefined {
  if (byId === undefined) {
    const map = new Map<string, ResolvedFeature>();
    for (const c of CLASSES) {
      add(map, "hope", c.id, c.hopeFeature);
      for (const f of c.classFeatures) add(map, "class", c.id, f);
    }
    for (const s of SUBCLASSES) for (const f of [...s.foundation, ...s.specialization, ...s.mastery]) add(map, "subclass", s.id, f);
    for (const a of ANCESTRIES) for (const f of a.features) add(map, "ancestry", a.id, f);
    for (const c of COMMUNITIES) add(map, "community", c.id, c.feature);
    byId = map;
  }
  return byId.get(id);
}

/**
 * The feature `id` means in this campaign: a replacing or beside row (under the asked id, so uses and tokens keep
 * their keys), else the SRD's printed feature.
 */
export function resolveFeature(overlay: HomebrewOverlay, id: string): ResolvedFeature | undefined {
  const row = overlay.features.get(id);
  if (row === undefined) return srdFeature(id);
  const parts = parseFeatureId(id);
  return {
    featureId: id,
    source: row.source,
    owner: parts?.owner ?? HOMEBREW_FEATURE_OWNER,
    name: row.name,
    text: row.text,
    homebrew: markOf(row),
  };
}
