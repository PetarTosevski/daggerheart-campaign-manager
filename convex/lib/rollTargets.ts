/**
 * The dice box's optional target picker (dcm-vx5n; user 2026-12-27; docs/tasks/TASK-CLOAKED-DICE-BOX.md): the enemies a PC
 * may say an action roll is made at. The same enemies the Attack bar offers: on the live map, of a running encounter,
 * standing, and seen by the character. A picked target changes no die: it is named in the roll's row, and a Cloaked PC's
 * roll that is not an attack asks the GM "Does <name>'s Cloaked end?" (user 2026-10-31; `openCloakPrompt`).
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { appError } from "../../src/lib/errors/app-error";
import { MAX_CLOAK_PROMPT_TARGETS } from "./cloakPrompts";
import { liveCombatMap } from "./combatMaps";
import { adversariesSeenNow, loadScene, viewOf } from "./combatVision";

/** An enemy token's encounter instance, when it can be attacked: an enemy-side adversary token of a running encounter, not defeated. */
export async function enemyInstance(ctx: QueryCtx, campaignId: Id<"campaigns">, token: Doc<"combatTokens">): Promise<{ instance: Doc<"encounterAdversaries">; encounter: Doc<"encounters"> } | null> {
  if (token.side !== "enemy") return null;
  return adversaryInstance(ctx, campaignId, token);
}

/** An adversary token's encounter instance whatever its side (a GM ally too), when it is of a running encounter and standing. */
export async function adversaryInstance(ctx: QueryCtx, campaignId: Id<"campaigns">, token: Doc<"combatTokens">): Promise<{ instance: Doc<"encounterAdversaries">; encounter: Doc<"encounters"> } | null> {
  if (token.ref.kind !== "adversary") return null;
  const instance = await ctx.db.get("encounterAdversaries", token.ref.adversaryId);
  if (instance === null || instance.campaignId !== campaignId || instance.defeated) return null;
  const encounter = await ctx.db.get("encounters", instance.encounterId);
  if (encounter === null || encounter.campaignId !== campaignId || encounter.status !== "running") return null;
  return { instance, encounter };
}

export type RollTarget = { tokenId: Id<"combatTokens">; name: string; encounterId: Id<"encounters"> };
export type RollTargets = { mapId: Id<"combatMaps">; tokenId: Id<"combatTokens">; targets: RollTarget[] };

/** The enemies `character` sees now, with its own token and the live map; null without a live map or a token on it. */
export async function rollTargets(ctx: QueryCtx, campaign: Doc<"campaigns">, character: Doc<"characters">): Promise<RollTargets | null> {
  const map = await liveCombatMap(ctx, campaign._id);
  if (map === null) return null;
  const scene = await loadScene(ctx, campaign, map);
  const viewer = viewOf(scene, character);
  if (viewer === null) return null;
  const seen = new Set(adversariesSeenNow(scene, character, scene.tokens.map((t) => t._id)));
  const targets: RollTarget[] = [];
  for (const token of scene.tokens) {
    if (!seen.has(token._id)) continue;
    const linked = await enemyInstance(ctx, campaign._id, token);
    if (linked !== null) targets.push({ tokenId: token._id, name: linked.instance.label, encounterId: linked.encounter._id });
  }
  return { mapId: map._id, tokenId: scene.tokens[viewer.index]!._id, targets };
}

/** The picked targets of an action roll, checked against what the character sees now (COMBAT_TARGET_INVALID); null for none. */
export async function pickedRollTargets(ctx: QueryCtx, campaign: Doc<"campaigns">, character: Doc<"characters">, kind: "action" | "reaction", tokenIds: readonly Id<"combatTokens">[]): Promise<RollTargets | null> {
  if (tokenIds.length === 0) return null;
  const wanted = new Set(tokenIds);
  if (kind !== "action" || wanted.size > MAX_CLOAK_PROMPT_TARGETS) throw appError("COMBAT_TARGET_INVALID");
  const all = await rollTargets(ctx, campaign, character);
  const targets = all?.targets.filter((t) => wanted.has(t.tokenId)) ?? [];
  if (all === null || targets.length !== wanted.size) throw appError("COMBAT_TARGET_INVALID");
  return { ...all, targets };
}
