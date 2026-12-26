import { api } from "../../../convex/_generated/api";
import { fromSrd } from "../../../src/lib/adversaries/custom";
import { ADVERSARIES } from "../../../src/lib/srd/adversaries";
import type { Area, Entry, Outcome, Role, World } from "./harness";
import { freshKey } from "./synth";

/**
 * Authz matrix: homebrew adversaries (plan homebrew HB5; docs/tasks/TASK-HB5.md). `customAdversaries.setMode` / `archive`
 * / `restore` / `makeHomebrew` (HB16) and `encounterTracking.updateNumbers` are GM wrappers like the rest of the adversary area (player, other
 * player and edit grantee FORBIDDEN, outsider NOT_FOUND). The world turns the `homebrew` switch on for everyone and holds
 * one homebrew copy of the Bear (beside) in a running encounter. Writes name version 1; a second allowed role on a shared
 * world may meet the version the first one moved (HOMEBREW_CHANGED still means "access granted").
 */

const BEAR = ADVERSARIES.find((a) => a.id === "bear")!;

const GM_ONLY: Partial<Record<Role, Outcome>> = { otherPlayer: "FORBIDDEN", grantee: "FORBIDDEN" };
const gm = (entry: Omit<Entry, "access">): Entry => ({ access: "gm", ...entry, expect: { ...GM_ONLY, ...entry.expect } });

async function setup(w: World) {
  await w.t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
  const { campaignId } = w;
  const as = w.as("gm");
  const { basedOn, ...adversary } = fromSrd(BEAR);
  const { customId } = await as.mutation(api.customAdversaries.create, { campaignId, adversary, basedOn, mode: "beside", idempotencyKey: freshKey() });
  const { encounterId } = await as.mutation(api.encounters.create, { campaignId, name: "Den", idempotencyKey: freshKey() });
  const { instanceIds } = await as.mutation(api.encounters.addAdversary, { campaignId, encounterId, source: { kind: "custom", customId }, count: 1, summoned: false, idempotencyKey: freshKey() });
  await as.mutation(api.encounters.start, { campaignId, encounterId });
  w.use("customAdversaries", customId);
  w.use("encounterAdversaries", instanceIds[0]!);
  w.set("customId", customId);
  w.set("instanceId", instanceIds[0]!);
}

const entry = (w: World) => ({ customId: w.ids.customId!, version: 1 });
const okCodes = ["HOMEBREW_CHANGED"];

const area: Area = {
  area: "homebrew-adversaries",
  setup,
  entries: [
    gm({ fn: api.customAdversaries.setMode, args: (w) => ({ ...entry(w), mode: "beside" }), okCodes }),
    gm({ fn: api.customAdversaries.archive, args: entry, okCodes }),
    gm({ fn: api.customAdversaries.restore, args: entry, okCodes }),
    // HB16: a block that is homebrew already comes back as it is.
    gm({ fn: api.customAdversaries.makeHomebrew, args: (w) => ({ customId: w.ids.customId! }) }),
    gm({ fn: api.encounterTracking.updateNumbers, args: (w) => ({ instanceId: w.ids.instanceId! }) }),
  ],
};

export default area;
