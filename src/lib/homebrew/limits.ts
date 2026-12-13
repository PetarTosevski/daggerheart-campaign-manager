// Homebrew caps (plan homebrew, risk "Reads"). Pure; imports no SRD list. The per-row cap on effect text is HB2's
// (`EFFECT_LIMITS.bytes`, ./effect-schema/limits.ts), not repeated here.

import { EFFECT_LIMITS, utf8Bytes } from "./effect-schema/limits";

export { utf8Bytes };

export const HOMEBREW_LIMITS = {
  /** Rows per homebrew table and campaign (archived rows count: holders keep them). */
  rowsPerTable: 100,
  /** Bytes (UTF-8) of one row's `effects` text: HB2's cap. */
  effectsBytesPerRow: EFFECT_LIMITS.bytes,
  /** Bytes (UTF-8) of `effects` text over one table of one campaign. */
  effectsBytesPerTable: 400 * 1024,
  /** Older versions kept per entry (`homebrewRevisions`). */
  revisionsPerEntry: 10,
} as const;
