import { ConvexError } from "convex/values";

import { actionLogMessages } from "./errors/actionLog";
import { adminMessages } from "./errors/admin";
import { adversaryActionMessages } from "./errors/adversaryActions";
import { authMessages } from "./errors/auth";
import { campaignMessages } from "./errors/campaigns";
import { characterMessages } from "./errors/characters";
import { classFeatureMessages } from "./errors/classFeatures";
import { codexMessages } from "./errors/codex";
import { combatActionMessages } from "./errors/combatActions";
import { combatFeatureMessages } from "./errors/combatFeatures";
import { combatMapMessages } from "./errors/combatMap";
import { commonMessages } from "./errors/common";
import { configMessages } from "./errors/config";
import { deathMessages } from "./errors/death";
import { diceMessages } from "./errors/dice";
import { encounterMessages } from "./errors/encounters";
import { homebrewMessages } from "./errors/homebrew";
import { levelUpMessages } from "./errors/levelUp";
import { backstoryMessages } from "./errors/backstory";
import { lorekeeperMessages } from "./errors/lorekeeper";
import { mapMessages } from "./errors/maps";
import { noteMessages } from "./errors/notes";
import { overseerMessages } from "./errors/overseer";
import { operationMessages } from "./errors/operations";
import { photoImportMessages } from "./errors/photoImport";
import { restMessages } from "./errors/rests";
import { ruleMessages } from "./errors/rules";
import { sessionMessages } from "./errors/sessions";
import { spotlightMessages } from "./errors/spotlight";
import { spritePackMessages } from "./errors/spritePacks";
import { trackerMessages } from "./errors/trackers";
import { witherMessages } from "./errors/wither";

/** Combines each domain's messages (`src/lib/errors/<domain>.ts`); a code defined twice is a bug. */
export function mergeMessages(...domains: Record<string, string>[]): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const messages of domains) {
    for (const [code, message] of Object.entries(messages)) {
      if (code in merged) throw new Error(`Error code ${code} is defined by two domains.`);
      merged[code] = message;
    }
  }
  return merged;
}

const MESSAGES = mergeMessages(
  commonMessages,
  authMessages,
  campaignMessages,
  operationMessages,
  trackerMessages,
  characterMessages,
  mapMessages,
  codexMessages,
  actionLogMessages,
  diceMessages,
  levelUpMessages,
  restMessages,
  deathMessages,
  witherMessages,
  classFeatureMessages,
  photoImportMessages,
  encounterMessages,
  combatMapMessages,
  combatActionMessages,
  combatFeatureMessages,
  adversaryActionMessages,
  sessionMessages,
  spritePackMessages,
  spotlightMessages,
  noteMessages,
  overseerMessages,
  backstoryMessages,
  lorekeeperMessages,
  configMessages,
  adminMessages,
  ruleMessages,
  homebrewMessages,
);

/**
 * The owner's read-only banner message (config AU5), kept here so a write refused with `READ_ONLY_MODE` explains why
 * in the words the banner shows. `ReadOnlyBanner` (src/components/read-only-banner.tsx) keeps it in step with
 * `appStatus.get`; null while the mode is off or the owner wrote no message.
 */
let readOnlyBannerMessage: string | null = null;

/** Sets the banner message that `errorMessage` adds to `READ_ONLY_MODE` (null or blank: none). */
export function setReadOnlyBannerMessage(message: string | null): void {
  const text = message?.trim() ?? "";
  readOnlyBannerMessage = text === "" ? null : text;
}

/**
 * True while the app owner's read-only view of a campaign is open (config AU7). Writes refuse the owner as an outsider
 * (NOT_FOUND / FORBIDDEN, AD13), so while the view is open those codes read as `OWNER_VIEW_READ_ONLY`'s text.
 * `OwnerViewBanner` (src/components/config/owner-view-banner.tsx) keeps it in step with `campaigns.get`.
 */
let ownerViewOpen = false;
const OWNER_VIEW_CODES = new Set(["NOT_FOUND", "FORBIDDEN", "OWNER_VIEW_READ_ONLY"]);

/** Marks the owner's read-only view open or closed (see `ownerViewOpen`). */
export function setOwnerViewOpen(open: boolean): void {
  ownerViewOpen = open;
}

/** The text for a code: `READ_ONLY_MODE` carries the owner's banner message when there is one. */
function codeMessage(code: string): string {
  const text = MESSAGES[code] ?? "Something went wrong.";
  return code === "READ_ONLY_MODE" && readOnlyBannerMessage !== null ? `${text} ${readOnlyBannerMessage}` : text;
}

/**
 * A message for the GM from an error thrown by a Convex function. Every
 * server error is `ConvexError<AppError>` (`{ code, message? }`, CF13): the
 * message when present, else the code's text.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    const data: unknown = error.data;
    if (typeof data === "object" && data !== null) {
      const { message, code } = data as { message?: unknown; code?: unknown };
      if (ownerViewOpen && typeof code === "string" && OWNER_VIEW_CODES.has(code)) return codeMessage("OWNER_VIEW_READ_ONLY");
      if (typeof message === "string" && message) return message;
      if (typeof code === "string") return codeMessage(code);
    }
  }
  return "Something went wrong. Check your connection and try again.";
}
