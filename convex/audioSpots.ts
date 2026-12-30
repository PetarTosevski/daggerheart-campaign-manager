import { v, type Infer } from "convex/values";

import {
  clampSpotCentre,
  clampSpotRadius,
  clampVolume,
  DEFAULT_SPOT_RADIUS,
  MAX_SPOTS_PER_MAP,
  nearestDistance,
  type Point,
  spotGain,
  tokenCentre,
} from "../src/lib/domain/audio/index";
import { appError } from "../src/lib/errors/app-error";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { loadTrack, trackUrl } from "./lib/audio";
import { liveCombatMap, tokensOnMap } from "./lib/combatMaps";
import { campaignQuery, gmMutation, gmQuery } from "./lib/functions";
import { atLeast } from "./lib/permissions";

/**
 * Sounds placed on a combat map (plan .omc/plans/audio-player-v2.yaml, AV4; docs/tasks/TASK-AV4-AUDIO-MAP-SOUNDS.md).
 * The GM puts a track on a published map with a radius and a volume; it loops there. `heard` works out on the server
 * what the caller hears by how far their token stands from each sound, so a player never learns of one out of earshot.
 */

// ---------------------------------------------------------------- loaders

/** The campaign's published map with this id, or null: a bad id, another campaign's map, a deleted one or a draft. */
async function findMap(ctx: QueryCtx, campaignId: Id<"campaigns">, mapId: string): Promise<Doc<"combatMaps"> | null> {
  const id = ctx.db.normalizeId("combatMaps", mapId);
  const map = id === null ? null : await ctx.db.get("combatMaps", id);
  return map === null || map.campaignId !== campaignId || map.draftOf !== undefined ? null : map;
}

async function loadSpot(ctx: QueryCtx, campaignId: Id<"campaigns">, spotId: string): Promise<Doc<"audioSpots">> {
  const id = ctx.db.normalizeId("audioSpots", spotId);
  const spot = id === null ? null : await ctx.db.get("audioSpots", id);
  if (spot === null || spot.campaignId !== campaignId) throw appError("NOT_FOUND", "That sound is gone.");
  return spot;
}

/** A map's placed sounds (at most MAX_SPOTS_PER_MAP, checked on add). */
function spotsOnMap(ctx: QueryCtx, mapId: Id<"combatMaps">): Promise<Doc<"audioSpots">[]> {
  return ctx.db
    .query("audioSpots")
    .withIndex("by_map", (q) => q.eq("mapId", mapId))
    .take(MAX_SPOTS_PER_MAP);
}

// ---------------------------------------------------------------- reads

const spotValidator = v.object({
  _id: v.id("audioSpots"),
  trackId: v.id("audioTracks"),
  name: v.string(),
  x: v.number(),
  y: v.number(),
  radius: v.number(),
  volume: v.number(),
  on: v.boolean(),
});

/**
 * GM: a map's placed sounds with their tracks' names. An unknown, deleted or draft map reads as empty (as
 * `combatTokensReads.list`). A sound left outside a map that has shrunk since reads as on its edge, here and in `heard`.
 */
export const list = gmQuery({
  args: { mapId: v.string() },
  returns: v.array(spotValidator),
  handler: async (ctx, { mapId }): Promise<Infer<typeof spotValidator>[]> => {
    const map = await findMap(ctx, ctx.campaign._id, mapId);
    if (map === null) return [];
    const rows = await Promise.all(
      (await spotsOnMap(ctx, map._id)).map(async (spot) => {
        const track = await ctx.db.get("audioTracks", spot.trackId);
        if (track === null) return null;
        return { _id: spot._id, trackId: track._id, name: track.name, ...clampSpotCentre(spot, map), radius: spot.radius, volume: spot.volume, on: spot.on };
      }),
    );
    return rows.filter((row) => row !== null);
  },
});

const heardValidator = v.object({
  spotId: v.id("audioSpots"),
  trackId: v.id("audioTracks"),
  name: v.string(),
  url: v.string(),
  /** 0 to 1, over 0: the placed sound's volume times the track's, times how near the listener stands. */
  gain: v.number(),
});
export type HeardSpot = Infer<typeof heardValidator>;

/**
 * Every member: the placed sounds the caller hears now on the live map. A player hears with the nearest of their own
 * PC tokens, a GM with the nearest PC token of anyone. Left out: a sound that is off, out of earshot, or whose file is
 * gone. Empty without a live map or a token to hear with.
 */
export const heard = campaignQuery({
  need: "view",
  // Exact up to the GM's permission, which decides whose tokens the caller hears with.
  enough: "owner",
  args: {},
  returns: v.array(heardValidator),
  handler: async (ctx): Promise<HeardSpot[]> => {
    const map = await liveCombatMap(ctx, ctx.campaign._id);
    if (map === null) return [];
    const spots = (await spotsOnMap(ctx, map._id)).filter((spot) => spot.on);
    // Before the tokens are read: on a map without sounds, a token's move does not run this again.
    if (spots.length === 0) return [];
    const gm = atLeast(ctx.permission, "owner");
    const ears: Point[] = [];
    for (const token of await tokensOnMap(ctx, map._id)) {
      if (token.ref.kind !== "pc") continue;
      if (!gm) {
        const character = await ctx.db.get("characters", token.ref.characterId);
        if (character === null || character.campaignId !== ctx.campaign._id || character.ownerId !== ctx.user._id) continue;
      }
      ears.push(tokenCentre(token));
    }
    const rows = await Promise.all(
      spots.map(async (spot): Promise<HeardSpot | null> => {
        const near = spotGain(nearestDistance(clampSpotCentre(spot, map), ears), spot.radius);
        if (near === 0) return null;
        const track = await ctx.db.get("audioTracks", spot.trackId);
        if (track === null) return null;
        // In hundredths: finer steps cannot be heard.
        const gain = clampVolume(spot.volume * track.volume * near);
        const url = gain === 0 ? null : await trackUrl(ctx, track);
        return url === null ? null : { spotId: spot._id, trackId: track._id, name: track.name, url, gain };
      }),
    );
    return rows.filter((row) => row !== null);
  },
});

// ---------------------------------------------------------------- writes

/** GM: places a track in the middle of a map, switched on. INVALID past MAX_SPOTS_PER_MAP. */
export const add = gmMutation({
  args: { mapId: v.string(), trackId: v.string() },
  returns: v.object({ spotId: v.id("audioSpots") }),
  handler: async (ctx, { mapId, trackId }) => {
    const campaignId = ctx.campaign._id;
    const map = await findMap(ctx, campaignId, mapId);
    if (map === null) throw appError("NOT_FOUND", "That map is gone.");
    const track = await loadTrack(ctx, campaignId, trackId);
    if ((await spotsOnMap(ctx, map._id)).length >= MAX_SPOTS_PER_MAP) throw appError("INVALID", `A map holds at most ${MAX_SPOTS_PER_MAP} sounds. Remove one first.`);
    const spotId = await ctx.db.insert("audioSpots", {
      campaignId,
      mapId: map._id,
      trackId: track._id,
      x: map.w / 2,
      y: map.h / 2,
      radius: DEFAULT_SPOT_RADIUS,
      volume: 1,
      on: true,
      createdAt: Date.now(),
    });
    return { spotId };
  },
});

/** GM: one change to a placed sound (rule 12): where it is, how far it reaches, how loud it is, or on and off. */
export const update = gmMutation({
  args: {
    spotId: v.string(),
    change: v.union(v.object({ x: v.number(), y: v.number() }), v.object({ radius: v.number() }), v.object({ volume: v.number() }), v.object({ on: v.boolean() })),
  },
  returns: v.null(),
  handler: async (ctx, { spotId, change }) => {
    const spot = await loadSpot(ctx, ctx.campaign._id, spotId);
    if ("x" in change) {
      const map = await findMap(ctx, ctx.campaign._id, spot.mapId);
      if (map === null) throw appError("NOT_FOUND", "That map is gone.");
      await ctx.db.patch("audioSpots", spot._id, clampSpotCentre(change, map));
    } else if ("radius" in change) await ctx.db.patch("audioSpots", spot._id, { radius: clampSpotRadius(change.radius) });
    else if ("volume" in change) await ctx.db.patch("audioSpots", spot._id, { volume: clampVolume(change.volume) });
    else await ctx.db.patch("audioSpots", spot._id, { on: change.on });
    return null;
  },
});

/** GM: takes a placed sound off its map; the track stays in the library. */
export const remove = gmMutation({
  args: { spotId: v.string() },
  returns: v.null(),
  handler: async (ctx, { spotId }) => {
    const spot = await loadSpot(ctx, ctx.campaign._id, spotId);
    await ctx.db.delete("audioSpots", spot._id);
    return null;
  },
});
