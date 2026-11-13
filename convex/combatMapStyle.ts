import { v } from "convex/values";

import { isSettingId, SETTING_LABEL, SETTINGS } from "../src/lib/sprite-packs/index";
import { appError } from "../src/lib/errors/app-error";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { loadMapAndDraft } from "./lib/combatMapDraft";
import { CELL_TILE_ROWS, MAX_MAP_H, liveCombatMap, loadCombatMap, objectsOnMap } from "./lib/combatMaps";
import { campaignQuery, gmMutation, gmQuery } from "./lib/functions";
import { atLeast } from "./lib/permissions";
import {
  gmSpriteOf,
  gmSpriteValidator,
  keywordSetting,
  mapSpriteRefs,
  playerSpriteOf,
  playerSpriteValidator,
  resolveRefs,
  resolveSetting,
  type GmSprite,
} from "./lib/spriteSources";
import { mapStyleValidator, settingRefValidator, spriteRefValidator, type SettingRef } from "./lib/validators/combatMaps";
import { MAX_PACK_SPRITES, MAX_SPRITE_PACKS } from "./lib/validators/spritePacks";

/**
 * A map's drawing style and setting, and the sprites the client draws it with (plan `.omc/plans/sprite-packs.yaml`,
 * tracer P5).
 *
 * - `setStyle` (GM): Classic or Sprites, one intent (D1: only the map's `style`; a first switch to Sprites also
 *   stores the keyword-picked setting, D7). Maps without `style` are Classic (Q4, E3).
 * - `setSetting` (GM): a built-in setting, a pack of this campaign, or null = "Let Claude choose" (D7, Q3).
 * - `settings` (GM): the Setting picker's options: the built-in settings, the packs that are settings of their own,
 *   and for each pack that extends a built-in setting, that setting (Q3).
 * - `spriteSources` (every member): style, resolved setting and the uploaded sprites the map is drawn with. The GM
 *   gets any map with the setting's packs and every uploaded ref on the map, labelled; a player only the live map
 *   and only the uploaded sprites it references, unlabelled (D10). Built-in sprites come from the static manifest.
 *
 * Draft, then publish (map editor ME5, convex/lib/combatMapDraft.ts): style and setting are the map's drawing settings,
 * not layout edits. The generator reads them from the published map (combatMapGenerate, which writes the published map),
 * so `setStyle` and `setSetting` change the published map and, when the map has a draft, the draft the same way; they
 * never create a draft. `spriteSources` with `draft: true` reads the draft (its objects' sprites).
 */

const now = () => Date.now();

// ---------------------------------------------------------------- validators

/** One Setting picker option for a GM pack: `extends` = the built-in setting it adds to, null = a setting of its own. */
const packSettingValidator = v.object({
  _id: v.id("spritePacks"),
  name: v.string(),
  extends: v.union(v.object({ id: v.string(), label: v.string() }), v.null()),
});

const settingsValidator = v.object({
  builtin: v.array(v.object({ id: v.string(), label: v.string() })),
  packs: v.array(packSettingValidator),
});

const styleOf = (map: Doc<"combatMaps">) => map.style ?? "classic";

const gmSourcesValidator = v.object({
  view: v.literal("gm"),
  mapId: v.id("combatMaps"),
  style: mapStyleValidator,
  /** The setting the map is drawn in (D7): the stored one, else the keyword picker's. */
  setting: settingRefValidator,
  /** Whether the GM picked it (false: Claude or the keyword picker chose, or nothing is stored yet). */
  settingPicked: v.boolean(),
  /** dcm-bxp.86: a pack setting's built-in setting (`extends`), which unreferenced objects and terrains draw from; else null. */
  extends: v.union(v.string(), v.null()),
  /** The setting's uploaded sprites (its own pack, or the packs extending the built-in setting) and every uploaded ref on the map. */
  sprites: v.array(gmSpriteValidator),
});

const playerSourcesValidator = v.object({
  view: v.literal("player"),
  mapId: v.id("combatMaps"),
  style: mapStyleValidator,
  setting: settingRefValidator,
  /** dcm-bxp.86: as the GM's. */
  extends: v.union(v.string(), v.null()),
  /** Only the uploaded sprites the live map references (D10). */
  sprites: v.array(playerSpriteValidator),
});

// ---------------------------------------------------------------- helpers

/** The campaign's packs (at most MAX_SPRITE_PACKS). */
function packsOf(ctx: QueryCtx, campaignId: Id<"campaigns">): Promise<Doc<"spritePacks">[]> {
  return ctx.db
    .query("spritePacks")
    .withIndex("by_campaign_updated", (q) => q.eq("campaignId", campaignId))
    .take(MAX_SPRITE_PACKS);
}

/** A pack's sprites in order (at most MAX_PACK_SPRITES). */
function spritesOfPack(ctx: QueryCtx, packId: Id<"spritePacks">): Promise<Doc<"spritePackSprites">[]> {
  return ctx.db
    .query("spritePackSprites")
    .withIndex("by_pack_order", (q) => q.eq("packId", packId))
    .take(MAX_PACK_SPRITES);
}

/** A setting ref the GM may store: a built-in setting (not `common`) or a pack of this campaign. */
async function checkSetting(ctx: QueryCtx, campaignId: Id<"campaigns">, setting: SettingRef): Promise<void> {
  if ("builtin" in setting) {
    if (!isSettingId(setting.builtin)) throw appError("SPRITE_SETTING_UNKNOWN");
    return;
  }
  const pack = await ctx.db.get("spritePacks", setting.pack);
  if (pack === null || pack.campaignId !== campaignId) throw appError("SPRITE_PACK_NOT_FOUND");
}

// ---------------------------------------------------------------- mutations

/** GM: draws a map Classic or with Sprites (D1, P3). A first switch to Sprites stores the keyword-picked setting (D7). */
export const setStyle = gmMutation({
  args: { mapId: v.string(), style: mapStyleValidator },
  returns: v.null(),
  handler: async (ctx, { mapId, style }) => {
    const { map, draft } = await loadMapAndDraft(ctx, ctx.campaign._id, mapId);
    for (const row of draft === null ? [map] : [map, draft]) {
      if (styleOf(row) === style && (style === "classic" || row.setting !== undefined)) continue;
      const setting = style === "sprites" && row.setting === undefined ? { setting: keywordSetting(row), settingPicked: false } : {};
      await ctx.db.patch("combatMaps", row._id, { style, ...setting, updatedAt: now() });
    }
    return null;
  },
});

/**
 * GM: the map's setting (D7). A built-in id must be a setting (SPRITE_SETTING_UNKNOWN; `common` is not one), a pack
 * must be this campaign's (SPRITE_PACK_NOT_FOUND). `null` = "Let Claude choose": the keyword picker's setting is
 * stored with `settingPicked: false`, so the map draws at once and the next generation may let Claude choose (P7).
 */
export const setSetting = gmMutation({
  args: { mapId: v.string(), setting: v.union(settingRefValidator, v.null()) },
  returns: v.null(),
  handler: async (ctx, { mapId, setting }) => {
    const { map, draft } = await loadMapAndDraft(ctx, ctx.campaign._id, mapId);
    if (setting !== null) await checkSetting(ctx, ctx.campaign._id, setting);
    const next = setting === null ? { setting: keywordSetting(map), settingPicked: false } : { setting, settingPicked: true };
    for (const row of draft === null ? [map] : [map, draft]) await ctx.db.patch("combatMaps", row._id, { ...next, updatedAt: now() });
    return null;
  },
});

// ---------------------------------------------------------------- queries

/** GM: the Setting picker's options (Q3). */
export const settings = gmQuery({
  args: {},
  returns: settingsValidator,
  handler: async (ctx) => {
    const packs = await packsOf(ctx, ctx.campaign._id);
    packs.sort((a, b) => a.name.localeCompare(b.name));
    return {
      builtin: SETTINGS.map((s) => ({ id: s.id, label: s.label })),
      packs: packs.map((pack) => ({
        _id: pack._id,
        name: pack.name,
        extends: pack.extends !== undefined && isSettingId(pack.extends) ? { id: pack.extends, label: SETTING_LABEL[pack.extends] } : null,
      })),
    };
  },
});

/**
 * Everyone in the campaign: what the client needs to draw a map's sprites. The GM may ask for any map of the
 * campaign; a player only for the live map (COMBAT_MAP_NOT_FOUND otherwise, as for a deleted map) and gets only
 * the uploaded sprites that map references, without labels or packs (D10). `draft` (GM, ME5): the map's draft when it
 * has one (its style, setting and objects; `mapId` stays the published map's); players always get the published map.
 */
export const spriteSources = campaignQuery({
  need: "view",
  enough: "owner",
  args: { mapId: v.string(), draft: v.optional(v.boolean()) },
  returns: v.union(gmSourcesValidator, playerSourcesValidator),
  handler: async (ctx, { mapId, draft }) => {
    const gm = atLeast(ctx.permission, "owner");
    const found = gm ? await loadMapAndDraft(ctx, ctx.campaign._id, mapId) : null;
    const map = found === null ? await loadCombatMap(ctx, ctx.campaign._id, mapId) : draft === true && found.draft !== null ? found.draft : found.map;
    const publishedId = found === null ? map._id : found.map._id;
    if (!gm) {
      const live = await liveCombatMap(ctx, ctx.campaign._id);
      if (live === null || live._id !== map._id) throw appError("COMBAT_MAP_NOT_FOUND");
    }
    const objects = await objectsOnMap(ctx, map._id);
    const referenced = await resolveRefs(ctx, ctx.campaign._id, mapSpriteRefs(map, objects));
    const { setting, pack, stored, extends: extendsSetting } = await resolveSetting(ctx, map);
    if (!gm) {
      const sprites = [];
      for (const row of referenced.values()) sprites.push(await playerSpriteOf(ctx, row));
      return { view: "player" as const, mapId: map._id, style: styleOf(map), setting, extends: extendsSetting, sprites };
    }
    // The setting's packs: a pack setting is its own pack; a built-in setting gathers the packs that extend it (Q3).
    const packs = pack !== null ? [pack] : (await packsOf(ctx, ctx.campaign._id)).filter((p) => "builtin" in setting && p.extends === setting.builtin);
    const rows = new Map(referenced);
    for (const p of packs) for (const row of await spritesOfPack(ctx, p._id)) rows.set(row._id, row);
    const sprites: GmSprite[] = [];
    for (const row of rows.values()) sprites.push(await gmSpriteOf(ctx, row));
    return {
      view: "gm" as const,
      mapId: publishedId,
      style: styleOf(map),
      setting,
      settingPicked: stored && map.settingPicked === true,
      extends: extendsSetting,
      sprites,
    };
  },
});

/** Painted-cell tiles one layer of a map can hold (the tallest map). */
const MAX_LAYER_TILES = Math.ceil(MAX_MAP_H / CELL_TILE_ROWS);

/** A thumbnail's hand-painted cells (dcm-bxp.97): the painted terrain and texture tiles, with what decodes them. */
const thumbnailValidator = v.object({
  mapId: v.id("combatMaps"),
  tiles: v.array(v.object({ layer: v.union(v.literal("terrain"), v.literal("texture")), tile: v.number(), cells: v.string() })),
  texturePalette: v.array(spriteRefValidator),
  /** As `spriteSources`: a pack setting's built-in setting, else null. */
  extends: v.union(v.string(), v.null()),
});

/**
 * GM: what a Maps card thumbnail draws on top of `combatMaps.list`'s layout (dcm-bxp.97): the map's hand-painted
 * terrain and texture cells (`decodeCells` / `decodeTextureCells` on the client), the texture palette and, for a pack
 * setting, the built-in setting it extends. One subscription per card, so painting one map re-sends only its
 * thumbnail. Null when the map is not (or no longer) one of this campaign's maps. Uploaded textures are not resolved
 * here: the thumbnail draws them as their Classic terrain (as before).
 */
export const thumbnail = gmQuery({
  args: { mapId: v.string() },
  returns: v.union(thumbnailValidator, v.null()),
  handler: async (ctx, { mapId }) => {
    const id = ctx.db.normalizeId("combatMaps", mapId);
    const map = id === null ? null : await ctx.db.get("combatMaps", id);
    if (map === null || map.campaignId !== ctx.campaign._id || map.source === "image") return null;
    const layer = async (name: "terrain" | "texture") => {
      const rows = await ctx.db
        .query("combatMapCells")
        .withIndex("by_map_layer_tile", (q) => q.eq("mapId", map._id).eq("layer", name))
        .take(MAX_LAYER_TILES);
      return rows.map((t) => ({ layer: name, tile: t.tile, cells: t.cells }));
    };
    const sprites = map.style === "sprites";
    const tiles = [...(await layer("terrain")), ...(sprites ? await layer("texture") : [])];
    const extendsSetting = sprites && map.setting !== undefined && "pack" in map.setting ? (await resolveSetting(ctx, map)).extends : null;
    return { mapId: map._id, tiles, texturePalette: sprites ? (map.texturePalette ?? []) : [], extends: extendsSetting };
  },
});
