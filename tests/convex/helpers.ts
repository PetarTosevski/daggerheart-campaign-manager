import { getFunctionName } from "convex/server";
import { vi } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { storedSheet } from "../../convex/lib/characterSheet";
import type { CharacterSheetInput } from "../../src/lib/validation/characters";
import { makeTest } from "./setup";

export const GM_EMAIL = "gm@example.com";
export const OTHER_EMAIL = "other@example.com";

/**
 * Deprecated no-op kept so the many test files that call it still compile:
 * sign-up is open, so no test needs an allowlist. Delete the calls over time.
 */
export function useAllowlist(emails?: string) {
  void emails;
}

export function errorData(error: unknown): unknown {
  return (error as { data?: unknown }).data;
}

/** The error code from a ConvexError carrying either a string or `{ code }`. */
export function errorCode(error: unknown): unknown {
  const data = errorData(error);
  return typeof data === "object" && data !== null ? (data as { code?: unknown }).code : data;
}

let keys = 0;
export const key = () => `key-${++keys}`;

/** The player acts the GM hands the spotlight back before (`handingBack`): every non-reaction act S2 can refuse. */
const PLAYER_ACTS = new Set([
  "combatActions:attack",
  "combatCards:useCard",
  "combatFeatures:useFeature",
  "rolls:actionRoll",
  "rolls:manualRoll",
  "rolls:tagTeam",
  "combatTokens:move",
  "characters:moveCard",
]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any convex-test client (its mutation is generic).
type MutationClient = { mutation: (...args: any[]) => Promise<any> };

/**
 * S2 (plan rule-switches RS2): a roll with Fear or a failure hands the spotlight to the GM, and in a running encounter
 * players then wait (SPOTLIGHT_WITH_GM). For tests about something else that act again right after such a roll: the
 * returned client is `client`, except that before each player act (`PLAYER_ACTS`) the GM hands the spotlight to the
 * party (`combatSpotlight.handToParty`, nothing when nobody holds it). Waiting itself: rules-spotlight-wait.test.ts.
 */
export function handingBack<C extends MutationClient>(client: C, gm: MutationClient, campaignId: Id<"campaigns">): C {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop !== "mutation") return Reflect.get(target, prop, receiver) as unknown;
      return async (ref: Parameters<typeof getFunctionName>[0], ...rest: unknown[]) => {
        if (PLAYER_ACTS.has(getFunctionName(ref))) await gm.mutation(api.combatSpotlight.handToParty, { campaignId, idempotencyKey: key() });
        return target.mutation(ref, ...rest);
      };
    },
  });
}

/** The modules whose mutations edit a combat map's draft (map editor ME5). */
// MF1: combatVision.setObjectLight is an edit too (it writes the draft).
const DRAFT_EDIT_MODULES = ["combatMapEdit:", "combatMapWalls:", "combatVision:setObjectLight"];

/**
 * Map editor ME5: edits go to a draft that players see only after Publish. For tests about an edit's effect on the
 * published map (vision, movement, what players read): the returned client is the GM's `gm`, except that after each
 * successful edit (`DRAFT_EDIT_MODULES`) every draft is published. Drafts themselves: combat-map-draft.test.ts.
 */
export function publishingDrafts<C extends MutationClient>(gm: C, t: Pick<ReturnType<typeof makeTest>, "run">): C {
  return new Proxy(gm, {
    get(target, prop, receiver) {
      if (prop !== "mutation") return Reflect.get(target, prop, receiver) as unknown;
      return async (ref: Parameters<typeof getFunctionName>[0], ...rest: unknown[]) => {
        const result: unknown = await target.mutation(ref, ...rest);
        const name = getFunctionName(ref);
        if (DRAFT_EDIT_MODULES.some((module) => name.startsWith(module))) {
          const drafts = await t.run(async (ctx) =>
            (await ctx.db.query("combatMaps").collect()).flatMap((m) => (m.draftOf === undefined ? [] : [{ campaignId: m.campaignId, mapId: m.draftOf }])),
          );
          for (const draft of drafts) await target.mutation(api.combatMapDraft.publish, draft);
        }
        return result;
      };
    },
  });
}

export async function setupWithCampaign(frameId: "witherwild" | "beast-feast" = "witherwild") {
  const t = makeTest();
  const gmId = await t.run((ctx) => ctx.db.insert("users", { email: GM_EMAIL, emailVerificationTime: 1 }));
  const otherId = await t.run((ctx) => ctx.db.insert("users", { email: OTHER_EMAIL, emailVerificationTime: 1 }));
  const gm = t.withIdentity({ subject: `${gmId}|session` });
  const other = t.withIdentity({ subject: `${otherId}|session` });
  const { campaignId } = await gm.mutation(api.campaigns.create, { frameId, name: "Test", idempotencyKey: key() });
  return { t, gm, other, campaignId };
}

const IMAGE_MAGIC: Record<string, readonly number[]> = {
  "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "image/jpeg": [0xff, 0xd8, 0xff, 0xe0],
  "image/gif": [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
  "image/webp": [0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
};

/**
 * `size` bytes (at least 12) that start with `contentType`'s magic number, so an attached test upload passes the
 * scheduled byte check (CF16, `convex/lib/files.ts`). Other types get zero bytes.
 */
export function imageBytes(contentType = "image/png", size = 64): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(Math.max(size, 12));
  bytes.set(IMAGE_MAGIC[contentType] ?? []);
  return bytes;
}

/** A Blob of `imageBytes(contentType, size)` with that type. */
export const imageBlob = (contentType = "image/png", size = 64) => new Blob([imageBytes(contentType, size)], { type: contentType });

/**
 * Runs `fn` with server dice that count up (1, 2, 3, ...; `rollDie` draws from `crypto.getRandomValues`), so the two
 * Duality Dice always differ: no critical, which about 1 real roll in 12 is (CB p.90) and which hits any Difficulty and
 * raises the damage.
 */
export async function withoutCritical<T>(fn: () => Promise<T>): Promise<T> {
  const real = crypto.getRandomValues.bind(crypto);
  let next = 0;
  const spy = vi.spyOn(crypto, "getRandomValues").mockImplementation(<A extends ArrayBufferView | null>(buf: A): A => {
    if (buf instanceof Uint32Array && buf.length === 1) {
      buf[0] = next++;
      return buf;
    }
    return real(buf as never) as A;
  });
  try {
    return await fn();
  } finally {
    spy.mockRestore();
  }
}

/** A level-1 Warrior as `characterSheetSchema` takes it; the base of `stubSheet`. */
const STUB_SHEET: CharacterSheetInput = {
  name: "Ash",
  pronouns: "",
  description: "",
  level: 1,
  classId: "warrior",
  subclassId: "call-of-the-brave",
  ancestry: { kind: "single", id: "human" },
  communityId: "wildborne",
  traits: { agility: 2, strength: 1, finesse: 1, instinct: 0, presence: 0, knowledge: -1 },
  traitMarks: {},
  evasion: 11,
  hpMax: 6,
  hp: 0,
  stressMax: 6,
  stress: 0,
  hope: 2,
  scars: 0,
  armorMarked: 0,
  proficiency: 1,
  primaryWeaponId: "broadsword",
  inventory: [],
  gold: { handfuls: 1, bags: 0, chest: false },
  experiences: [],
  domainCards: { owned: [], loadout: [] },
  background: [],
  connections: [],
  notes: "",
};

/**
 * A sheet the `characters` table stores (dcm-bxp.28: `characters.sheet` is `storedSheetValidator`, so a test that
 * inserts a character row by hand needs a whole sheet): a level-1 Warrior with `patch` over it, in its stored form.
 */
export function stubSheet(patch: Partial<CharacterSheetInput> = {}) {
  return storedSheet({ ...STUB_SHEET, ...patch });
}
