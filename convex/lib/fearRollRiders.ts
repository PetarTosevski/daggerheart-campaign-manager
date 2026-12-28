/**
 * Riders on "a PC rolls with Fear" that ask their bearer to pick (plan ready-batch-1228, tracer RB1; bead dcm-a2he).
 * Beguiled (Gobstalker, Tentacle Rays, HF p.75): "when a PC rolls with Fear, a Beguiled PC must mark a Stress or attack a
 * target chosen by the Gobstalker." User answer 2026-12-28: ANY PC's roll with Fear asks every Beguiled PC's player
 * (2026-11-01: the player picks, in a two-half popup; picking the attack opens a forced-attack request).
 *
 * - The data: the condition's `bearerRider` on `pcRollsWithFear` whose first step is a `choose` (no `by`). A rider of
 *   that trigger with any other shape is not run here (none is printed for a PC today).
 * - `planFearRollPicks` (read only): after a PC's action roll with Fear, in a running encounter, one pick per party PC
 *   that carries such a rider (the roller too). No running encounter: none (the condition comes from a fight, and a pick
 *   is closed with its encounter).
 * - `openFearRollPicks`: each pick is an `allyPick` row with one chooser (the bearer) and source `bearer`, in the roll's
 *   actionLog group: the bearer's player or the GM answers it (`allyPicks.answer`); undoing the roll declines it.
 * - `completeBearerPick`: the answer runs the rider's steps on the bearer with the option picked, in the roll's group:
 *   sheet changes (the Stress) in a public row with the sheet before; a `forcedAttack` step opens the V4 `forcedAttack`
 *   request from the adversary that gave the condition, with no locked target (the GM picks it with the player:
 *   "a target chosen by the Gobstalker"). A bearer who no longer carries the condition: declined, nothing applied.
 */
import { run as runCardUse } from "../../src/lib/domain/card-effects/run";
import type { BearerRider, CardUse } from "../../src/lib/domain/card-effects/types";
import type { HomebrewOverlay } from "../../src/lib/homebrew/overlay";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { logAction } from "./actionLog";
import { partyMembers } from "./adversaryHits";
import { actorSheetAfter, cardActor } from "./cardRunner";
import { readSheet, saveSheet } from "./characterSheet";
import { liveCombatMap } from "./combatMaps";
import { closeRequest } from "./combatRequests";
import { runningEncounter } from "./combatTokenViews";
import { rollDie } from "./dice";
import { campaignFearState, gainFear } from "./fear";
import { openForcedAttacks } from "./forcedAttacks";
import { contentOf } from "./homebrew";
import { changed, sheetBearerMods } from "./rolls";
import { ruleMode } from "./ruleModes";
import type { AllyPickPayload } from "./validators/combatRequests";

/** A sheet effect an adversary feature gave: `card:<adversaryId>/<feature>:<n>` (as convex/lib/rolls.ts reads it). */
const ADV_SHEET_EFFECT = /^card:([^/:]+)\/(.+):\d+$/;

type ChooseStep = { kind: "choose"; id: string; label: string; by?: unknown; options: readonly { id: string; label: string }[] };

/** The rider's leading `choose` (its bearer's pick), or null for any other shape. */
function chooseOf(rider: BearerRider): ChooseStep | null {
  const first = rider.steps[0] as { kind?: string; by?: unknown } | undefined;
  return first !== undefined && first.kind === "choose" && first.by === undefined ? (first as unknown as ChooseStep) : null;
}

/** One pick to open: the bearer, the condition, the effect that carries it and the options. */
export type FearRollPick = {
  characterId: Id<"characters">;
  name: string;
  label: string;
  effectId: string;
  /** Who gave the condition, for the row's heading ("Gobstalker"). */
  from: string;
  stepId: string;
  ask: string;
  options: { id: string; label: string }[];
};

/** The `pcRollsWithFear` riders with a pick on one sheet, with the effect that carries each. */
function ridersOn(sheet: CharacterSheet, overlay: HomebrewOverlay): { label: string; effectId: string; from: string; rider: BearerRider; choose: ChooseStep }[] {
  const out: { label: string; effectId: string; from: string; rider: BearerRider; choose: ChooseStep }[] = [];
  for (const { label, mod } of sheetBearerMods(sheet, overlay)) {
    if (mod.kind !== "bearerRider" || mod.rider.on !== "pcRollsWithFear") continue;
    const choose = chooseOf(mod.rider);
    const effect = (sheet.effects ?? []).find((e) => (e.text.split("; ")[0] ?? "") === label && ADV_SHEET_EFFECT.test(e.id));
    if (choose === null || effect === undefined || out.some((o) => o.effectId === effect.id)) continue;
    out.push({ label, effectId: effect.id, from: effect.source, rider: mod.rider, choose });
  }
  return out;
}

/** Reads the picks a PC's action roll with Fear opens (none outside a running encounter). Writes nothing. */
export async function planFearRollPicks(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<FearRollPick[]> {
  if ((await runningEncounter(ctx, campaign._id)) === null) return [];
  const overlay = await contentOf(ctx, campaign);
  const out: FearRollPick[] = [];
  for (const m of await partyMembers(ctx, campaign._id)) {
    for (const r of ridersOn(m.sheet, overlay)) {
      out.push({
        characterId: m.character._id,
        name: m.sheet.name,
        label: r.label,
        effectId: r.effectId,
        from: r.from,
        stepId: r.choose.id,
        ask: r.choose.label,
        options: r.choose.options.slice(0, 4).map((o) => ({ id: o.id, label: o.label })),
      });
    }
  }
  return out;
}

/** Opens the planned picks in the roll's group. Returns the rows' ids. */
export async function openFearRollPicks(ctx: MutationCtx, campaign: Doc<"campaigns">, picks: readonly FearRollPick[], row: { groupId: string; actorId: Id<"users"> }): Promise<Id<"combatRequests">[]> {
  if (picks.length === 0) return [];
  const encounter = await runningEncounter(ctx, campaign._id);
  if (encounter === null) return [];
  const live = await liveCombatMap(ctx, campaign._id);
  const ids: Id<"combatRequests">[] = [];
  for (const p of picks) {
    const payload: AllyPickPayload = {
      schemaVersion: 1,
      kind: "allyPick",
      name: p.label.slice(0, 80),
      actorName: p.from.slice(0, 80),
      groupId: row.groupId,
      source: { kind: "bearer", characterId: p.characterId, label: p.label.slice(0, 80), effectId: p.effectId.slice(0, 200) },
      choosers: [{ stepId: p.stepId, chooserId: p.characterId, characterId: p.characterId, name: p.name.slice(0, 80), label: p.ask.slice(0, 200), options: p.options }],
      answers: [],
    };
    ids.push(
      await ctx.db.insert("combatRequests", {
        campaignId: campaign._id,
        encounterId: encounter._id,
        ...(live ? { mapId: live._id } : {}),
        kind: "allyPick",
        status: "open",
        createdBy: row.actorId,
        createdAt: Date.now(),
        responses: [],
        payload,
      }),
    );
  }
  return ids;
}

type BearerRow = Doc<"combatRequests"> & { payload: AllyPickPayload };

/** Closes the pick with nothing applied. The GM's line is undoable, so the roll's group stays undoable with it. */
async function declined(ctx: MutationCtx, row: BearerRow, by: Id<"users">, gmLine?: string): Promise<"declined"> {
  await closeRequest(ctx, row._id, "declined", by);
  if (gmLine) await logAction(ctx, { campaignId: row.campaignId, actorId: by, kind: "combat", visibility: "gm", summary: gmLine.slice(0, 1000), groupId: row.payload.groupId, undoable: true });
  return "declined";
}

/** The bearer's pick, run on their sheet in the roll's group (see the file comment). */
export async function completeBearerPick(ctx: MutationCtx, row: BearerRow, by: Id<"users">): Promise<"resolved" | "declined"> {
  const p = row.payload;
  if (p.source.kind !== "bearer") throw new Error("completeBearerPick: not a bearer pick.");
  const source = p.source;
  const campaign = await ctx.db.get("campaigns", row.campaignId);
  const character = await ctx.db.get("characters", source.characterId);
  if (campaign === null || character === null) return declined(ctx, row, by);
  const sheet = readSheet(character.sheet);
  const overlay = await contentOf(ctx, campaign);
  const found = ridersOn(sheet, overlay).find((r) => r.effectId === source.effectId);
  const answer = p.answers[0];
  // The condition ended before the answer (the Instinct Roll, the GM's hand): nothing left to do.
  if (found === undefined || answer === undefined) return declined(ctx, row, by, `${sheet.name} is no longer ${source.label}: nothing applied`);
  const optionId = answer.options[0]!;
  const optionLabel = found.choose.options.find((o) => o.id === optionId)?.label ?? optionId;
  const use: CardUse = { id: "bearer", name: source.label, activation: { kind: "action" }, steps: found.rider.steps };
  const result = runCardUse({ cardId: `bearer-${source.label}`, uses: [use] } as never, {
    actor: cardActor("self", sheet, "", undefined, ruleMode(campaign, "multiclassSpellcast"), overlay),
    gmFear: (await campaignFearState(ctx, campaign._id)).fear,
    useId: "bearer",
    targets: [],
    rng: rollDie,
    options: { [found.choose.id]: [optionId] },
  });
  if (!result.ok) return declined(ctx, row, by, `${sheet.name}'s ${source.label} pick can't run now: nothing applied`);
  const after = actorSheetAfter(sheet, result.plan, "self", source.label, { rng: rollDie, overlay });
  const sheetChanged = changed(sheet, after);
  if (sheetChanged) await saveSheet(ctx, character._id, after);
  const fear = result.plan.gmFearDelta > 0 ? (await gainFear(ctx, campaign._id, result.plan.gmFearDelta)).gained : 0;
  const forced = result.plan.steps.some((s) => s.kind === "forcedAttack" && s.attackerIds.includes("self"));
  await logAction(ctx, {
    campaignId: row.campaignId,
    characterId: character._id,
    actorId: by,
    kind: "combat",
    visibility: "public",
    summary: `${sheet.name} · ${source.label}: ${optionLabel}${forced ? ` (a target ${p.actorName} chooses)` : ""}`.slice(0, 1000),
    groupId: p.groupId,
    ...(sheetChanged ? { before: sheet } : {}),
    ...(fear !== 0 ? { fearDelta: fear } : {}),
    undoable: true,
  });
  if (forced && row.encounterId !== undefined) {
    const adversaryId = ADV_SHEET_EFFECT.exec(source.effectId)?.[1];
    const feature = ADV_SHEET_EFFECT.exec(source.effectId)?.[2] ?? source.label;
    const instances = await ctx.db
      .query("encounterAdversaries")
      .withIndex("by_encounter_order", (q) => q.eq("encounterId", row.encounterId!))
      .take(200);
    const instance = instances.find((i) => !i.defeated && i.source.kind === "srd" && i.source.adversaryId === adversaryId);
    if (instance !== undefined) {
      // No locked target: the adversary (the GM) chooses it; the player's Attack bar opens on the request.
      await openForcedAttacks(ctx, {
        campaignId: row.campaignId,
        encounterId: row.encounterId,
        ...(row.mapId ? { mapId: row.mapId } : {}),
        createdBy: by,
        groupId: p.groupId,
        instance,
        feature,
        characterIds: [character._id],
        againstIds: [],
        tokens: [],
      });
    } else {
      // The adversary left the fight: the attack is the table's to run.
      await logAction(ctx, { campaignId: row.campaignId, actorId: by, kind: "combat", visibility: "gm", summary: `${sheet.name} must attack a target you choose (${source.label}); ${p.actorName} is not in the encounter, so no request was opened`.slice(0, 1000), groupId: p.groupId, undoable: true });
    }
  }
  await closeRequest(ctx, row._id, "resolved", by);
  return "resolved";
}
