import { ConvexError } from "convex/values";

import { actionLogMessages } from "./actionLog";
import { adminMessages } from "./admin";
import { adversaryActionMessages } from "./adversaryActions";
import { authMessages } from "./auth";
import { backstoryMessages } from "./backstory";
import { classFeatureMessages } from "./classFeatures";
import { combatActionMessages } from "./combatActions";
import { combatFeatureMessages } from "./combatFeatures";
import { combatMapMessages } from "./combatMap";
import { commonMessages } from "./common";
import { configMessages } from "./config";
import { deathMessages } from "./death";
import { diceMessages } from "./dice";
import { encounterMessages } from "./encounters";
import { homebrewMessages } from "./homebrew";
import { levelUpMessages } from "./levelUp";
import { lorekeeperMessages } from "./lorekeeper";
import { noteMessages } from "./notes";
import { overseerMessages } from "./overseer";
import { photoImportMessages } from "./photoImport";
import { restMessages } from "./rests";
import { ruleMessages } from "./rules";
import { sessionMessages } from "./sessions";
import { spotlightMessages } from "./spotlight";
import { spritePackMessages } from "./spritePacks";
import { witherMessages } from "./wither";

/**
 * Every error code a Convex function may throw, shared by server and client.
 * Common codes come from `common.ts`; the rest are each domain's codes, which
 * move into their own `as const` module as each domain is converted. A D5
 * module's new code joins this union by itself (`keyof typeof` its module).
 */
export type AppErrorCode =
  | keyof typeof commonMessages
  | keyof typeof authMessages
  | keyof typeof actionLogMessages
  | keyof typeof diceMessages
  | keyof typeof levelUpMessages
  | keyof typeof restMessages
  | keyof typeof deathMessages
  | keyof typeof witherMessages
  | keyof typeof classFeatureMessages
  | keyof typeof photoImportMessages
  | keyof typeof encounterMessages
  | keyof typeof combatMapMessages
  | keyof typeof combatActionMessages
  | keyof typeof combatFeatureMessages
  | keyof typeof adversaryActionMessages
  | keyof typeof sessionMessages
  | keyof typeof spritePackMessages
  | keyof typeof spotlightMessages
  | keyof typeof noteMessages
  | keyof typeof overseerMessages
  | keyof typeof lorekeeperMessages
  | keyof typeof backstoryMessages
  | keyof typeof configMessages
  | keyof typeof adminMessages
  | keyof typeof ruleMessages
  | keyof typeof homebrewMessages
  | "IDEMPOTENCY_MISMATCH"
  | "NAME_TAKEN"
  | "OBJECTIVE_LIMIT"
  | "ECHO_RANGE"
  | "FEAR_RANGE"
  | "COUNTDOWN_RULE"
  | "DOOM_RULE"
  | "EXTRA_RULE"
  | "TIME_RULE"
  | "TRACKER_RULE"
  | "WEEK_RULE"
  | "CHARACTER_CORRUPT"
  | "CODEX_CORRUPT"
  | "MAP_CORRUPT"
  | "TRACKER_CORRUPT";

/**
 * What a cost refusal was short of (dcm-bxp.99.32.2; board CmpBlocked "Wall Walk costs 1 Hope. You have 0."): the
 * resource, what the use needs of it and what the payer `have`s to pay with. For a resource a cost marks (Stress, HP,
 * Armor slots) `have` is the free room on the track; for one it spends (Hope, tokens, Fear, gold, Favor, Focus) it is
 * the amount held (0 while a flag such as Ravenous forbids spending Hope). Held dice read as `tokens`.
 */
export type ShortfallResource = "hope" | "stress" | "hp" | "armor" | "tokens" | "fear" | "gold" | "favor" | "focus";
export type Shortfall = { resource: ShortfallResource; need: number; have: number };

/**
 * The one payload shape of every `ConvexError` (CF13). The client shows `message` when present. `shortfall`
 * (dcm-bxp.99.32.2, widened, optional) rides on CARD_COST_UNPAID, FEATURE_COST_UNPAID, NOT_ENOUGH_FEAR and
 * NOT_ENOUGH_HOPE when the server knows the numbers; the client computes it itself otherwise.
 */
export type AppError = { code: AppErrorCode; message?: string; shortfall?: Shortfall };

/**
 * An expected rule violation (Fear out of range, a countdown already done).
 * The Convex wrappers turn it into `ConvexError<AppError>`; any other `Error`
 * is a bug and is rethrown unchanged (CF14).
 */
export class RuleError extends Error {
  constructor(
    readonly code: AppErrorCode,
    message: string,
    /** dcm-bxp.99.32.2: carried onto the `ConvexError` by the wrappers. */
    readonly shortfall?: Shortfall,
  ) {
    super(message);
    this.name = "RuleError";
  }
}

/** Codes with a standard text: the common ones and the sign-in ones. */
const STANDARD_MESSAGES = { ...commonMessages, ...authMessages };

/**
 * A `ConvexError<AppError>` to throw. Without a `message`, a common or sign-in
 * code carries its standard text, so the client can show it as is.
 */
export function appError(code: AppErrorCode, message?: string, shortfall?: Shortfall): ConvexError<AppError> {
  const text = message ?? (STANDARD_MESSAGES as Partial<Record<AppErrorCode, string>>)[code];
  return new ConvexError<AppError>({ code, ...(text === undefined ? {} : { message: text }), ...(shortfall === undefined ? {} : { shortfall }) });
}
