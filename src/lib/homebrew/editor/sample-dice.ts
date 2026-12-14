// The test run's sample dice (plan homebrew, tracer HB14): the values the GM types ("6, 5, 3") and the dice that come
// up as them. Kept apart from ./test-run.ts so the editor shows and checks the dice field without loading the runners.
// Shared with the phone (PH2). Pure: no imports besides the dice type.

import type { Rng } from "../../domain/dice/index";

/** The sample dice a test run starts with: the dry run's cycle (6 / 5 with Hope first: a hit against Difficulty 12). */
export const SAMPLE_DICE: readonly number[] = [6, 5, 3, 2, 4, 1, 5, 3];

/** "6, 5, 3" -> [6, 5, 3]; anything that is not a whole number from 1 to 20 is refused with a message. */
export function parseDice(text: string): { ok: true; dice: number[] } | { ok: false; message: string } {
  const parts = text.split(/[\s,]+/).filter((p) => p !== "");
  if (parts.length === 0) return { ok: false, message: "Give at least one die value." };
  if (parts.length > 40) return { ok: false, message: "At most 40 die values." };
  const dice = parts.map(Number);
  if (dice.some((d) => !Number.isInteger(d) || d < 1 || d > 20)) return { ok: false, message: "Die values are whole numbers from 1 to 20, separated by commas." };
  return { ok: true, dice };
}

/** Dice that come up as `values`, in order and again, each folded into its die's size (a 6 on a d4 is a 2). */
export function sampleRng(values: readonly number[]): Rng {
  const cycle = values.length > 0 ? values : SAMPLE_DICE;
  let i = 0;
  return (sides: number) => ((cycle[i++ % cycle.length] - 1) % sides) + 1;
}
