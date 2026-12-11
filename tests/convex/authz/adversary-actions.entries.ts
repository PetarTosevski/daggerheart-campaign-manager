import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Area, Entry, World } from "./harness";

/**
 * Authz matrix: adversaryActions (plan combat-actions, tracer AA2; docs/tasks/TASK-CA-AA2.md). Content checks are in
 * tests/convex/adversary-actions.test.ts, the target / ally / other-player rows in adversary-actions-authz.test.ts.
 *
 * The area's setup gives every world a running encounter with a Bear (SRD) and an open incoming hit on characterA (Ash)
 * from it, Ash being its only responder (the target). So `respond` and `pending` act on a real hit for Ash's player and
 * the GM; another player is refused by `loadCharacter` (edit on the character), as for CA4's `useCard`.
 */
export async function setup(w: World) {
  const campaignId = w.campaignId;
  const characterA = w.characterA;
  const gm = w.users.gm;
  const now = Date.now();
  const ids = await w.t.run(async (ctx) => {
    const encounterId = await ctx.db.insert("encounters", { campaignId, name: "Ambush", status: "running", pcs: 2, adjustments: [], gmTurn: 1, createdAt: now, updatedAt: now, startedAt: now });
    const bear = await ctx.db.insert("encounterAdversaries", {
      campaignId,
      encounterId,
      source: { kind: "srd", adversaryId: "bear" },
      label: "Bear",
      order: 0,
      summoned: false,
      stats: { difficulty: 14, major: 9, severe: 17, hpMax: 7, stressMax: 2 },
      hp: 0,
      stress: 0,
      defeated: false,
      conditions: [],
      tags: [],
      spotlights: 0,
      spotlightTurn: 0,
      updatedAt: now,
    });
    const requestId = await ctx.db.insert("combatRequests", {
      campaignId,
      encounterId,
      kind: "incomingHit",
      status: "open",
      createdBy: gm,
      createdAt: now,
      responses: [],
      payload: {
        schemaVersion: 1,
        kind: "incomingHit",
        attacker: { instanceId: bear, label: "Bear" },
        targetCharacterId: characterA,
        damage: 6,
        damageType: "physical",
        direct: false,
        critical: false,
        groupId: "matrix-group",
        responders: [{ characterId: characterA, role: "target", cardIds: [] }],
      },
    });
    // dcm-bxp.99.32.27: an open GM prompt of a Bear feature use, for `adversaryPrompts.answer`.
    const promptId = await ctx.db.insert("combatRequests", {
      campaignId,
      encounterId,
      kind: "gmPrompt",
      status: "open",
      createdBy: gm,
      createdAt: now,
      responses: [],
      payload: { schemaVersion: 1, kind: "gmPrompt", instanceId: bear, instanceLabel: "Bear", feature: "Bite", prompt: "manual", text: "Bite: apply by hand", groupId: "matrix-group" },
    });
    // RD2 (dcm-bxp.78): a dashboard countdown linked to no instance, for `answerInstanceCountdown` (GM: INVALID past the check).
    const countdownId = await ctx.db.insert("countdowns", {
      campaignId,
      name: "Unlinked",
      description: "",
      category: "other",
      startingValue: 4,
      currentValue: 4,
      status: "active",
      consequence: "",
      createdAt: now,
    });
    return { bear, requestId, promptId, countdownId };
  });
  w.set("bear", ids.bear);
  w.set("requestId", ids.requestId);
  w.set("promptId", ids.promptId);
  w.set("countdownId", ids.countdownId);
}

// Another player answering for, or reading the hits of, characterA is refused by `loadCharacter` (edit).
const NOT_THEIRS = { otherPlayer: "FORBIDDEN" } as const;

const entries: Entry[] = [
  { fn: api.adversaryActions.attack, access: "gm", args: (w) => ({ instanceId: w.ids.bear, targets: [w.characterA] }) },
  { fn: api.adversaryActions.useFeature, access: "gm", args: (w) => ({ instanceId: w.ids.bear, feature: "Bite", targets: [w.characterA] }) },
  {
    fn: api.adversaryActions.respond,
    access: "view",
    args: (w) => ({ requestId: w.ids.requestId as Id<"combatRequests">, characterId: w.characterA, choice: { kind: "noArmor" } }),
    expect: NOT_THEIRS,
  },
  { fn: api.adversaryActions.resolve, access: "gm", args: (w) => ({ requestId: w.ids.requestId }) },
  { fn: api.adversaryActionsReads.pending, access: "view", args: (w) => ({ characterId: w.characterA }), expect: NOT_THEIRS },
  { fn: api.adversaryActionsReads.windows, access: "gm" },
  // AA2c: what a feature use needs (GM only: the stat block's numbers).
  { fn: api.adversaryActions.featureAsk, access: "gm", args: (w) => ({ instanceId: w.ids.bear, feature: "Bite" }) },
  // Rule switches WF (W3 Tier 3): whether adversaries have Dark-Hearted (GM only).
  { fn: api.adversaryActions.darkHearted, access: "gm" },
  { fn: api.adversaryActions.startCountdown, access: "gm", args: (w) => ({ instanceId: w.ids.bear, feature: "Bite" }), okCodes: ["INVALID"] },
  // RD2 (dcm-bxp.78): the "End this countdown?" asks and their Keep / End answer (GM only).
  { fn: api.adversaryActions.instanceCountdownAsks, access: "gm" },
  { fn: api.adversaryActions.answerInstanceCountdown, access: "gm", args: (w) => ({ countdownId: w.ids.countdownId as Id<"countdowns">, end: false }), okCodes: ["INVALID"] },
  // Lanes-2 E7 (dcm-idz): a GM-controlled PC attacks; characterA isn't GM-controlled, so the GM gets INVALID past the check.
  { fn: api.adversaryActions.gmControlledAttack, access: "gm", args: (w) => ({ characterId: w.characterA, targets: [w.ids.bear] }), okCodes: ["INVALID"] },
  // Lanes-2 E7 round 3 (dcm-f70y): a forced standard attack outside the spotlight.
  { fn: api.adversaryActions.forcedAttack, access: "gm", args: (w) => ({ instanceId: w.ids.bear, targets: [w.characterA] }) },
  // Plan lanes-2 E7.4 (dcm-0hlq): a PC escaped named tokens; characterA holds none, so the GM gets INVALID past the check.
  { fn: api.adversaryActions.pcEscape, access: "gm", args: (w) => ({ characterId: w.characterA, name: "bramble" }), okCodes: ["INVALID"] },
  // Plan lanes-2 E7.4 (dcm-wiwi): the party's named tokens (GM only).
  { fn: api.adversaryActions.pcTokens, access: "gm" },
  // Lanes-2 E2.4 (dcm-sk4r): the GM's keyword ask on a hit (the area's hit asks nothing: INVALID past the check).
  { fn: api.hitKeywords.answer, access: "gm", args: (w) => ({ requestId: w.ids.requestId, answer: { keyword: "fire", carries: true } }), okCodes: ["INVALID"] },
  { fn: api.hitKeywordsReads.asks, access: "gm" },
  // dcm-bxp.99.32.27: the stored GM prompts of adversary feature uses (GM only); a row answered by an earlier role is closed.
  { fn: api.adversaryPromptsReads.pending, access: "gm" },
  { fn: api.adversaryPrompts.answer, access: "gm", args: (w) => ({ requestId: w.ids.promptId as Id<"combatRequests">, done: true }), okCodes: ["REQUEST_NOT_OPEN"] },
];

const area: Area = { area: "adversary-actions", setup, entries };

export default area;
