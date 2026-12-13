// @vitest-environment node
// Plan homebrew, tracer HB2: every SRD card, feature and adversary effect entry passes the generated validator through a
// JSON round trip and comes back equal, within the limits and with every reference resolved.
import { describe, expect, it } from "vitest";

import { dryRun, type DryRunUse } from "@/lib/homebrew/effect-schema/dry-run";
import { validateEffect } from "@/lib/homebrew/effect-schema/validate";
import { ADVERSARY_EFFECTS } from "@/lib/srd/adversary-effects";
import { CARD_EFFECTS } from "@/lib/srd/card-effects";
import { FEATURE_EFFECTS } from "@/lib/srd/feature-effects";

const failures = (kind: "card" | "feature" | "adversary", entries: ReadonlyMap<string, unknown>) => {
  const out: string[] = [];
  for (const [id, entry] of entries) {
    const text = JSON.stringify(entry);
    const result = validateEffect(kind, text);
    if (!result.ok) out.push(`${id}: ${result.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
    else expect(result.value).toEqual(JSON.parse(text));
  }
  return out;
};

describe("SRD effect entries through the homebrew validator", () => {
  it("196 cards", () => {
    expect(CARD_EFFECTS.size).toBe(196);
    expect(failures("card", CARD_EFFECTS)).toEqual([]);
  });
  it("277 features", () => {
    expect(FEATURE_EFFECTS.size).toBe(277);
    expect(failures("feature", FEATURE_EFFECTS)).toEqual([]);
  });
  it("267 adversaries", () => {
    expect(ADVERSARY_EFFECTS.size).toBe(267);
    expect(failures("adversary", ADVERSARY_EFFECTS)).toEqual([]);
  });
});

describe("the dry run over every SRD entry", () => {
  it("returns a plan or a runner refusal for every use, never an error", () => {
    const results: DryRunUse[] = [];
    for (const entry of CARD_EFFECTS.values()) results.push(...dryRun("card", entry));
    for (const entry of FEATURE_EFFECTS.values()) results.push(...dryRun("feature", entry));
    for (const entry of ADVERSARY_EFFECTS.values()) results.push(...dryRun("adversary", entry));
    const tally: Record<string, number> = {};
    for (const r of results) tally[r.ok ? "ok" : r.reason] = (tally[r.ok ? "ok" : r.reason] ?? 0) + 1;
    // Measured 2026-12-13: 1,394 run; the rest are refusals the fixture earns (447 requirement, 27 cost, 3 choice, 1 targets).
    expect(tally.error).toBeUndefined();
    expect(tally.ok).toBeGreaterThan(1300);
    expect(Object.keys(tally).every((k) => ["ok", "noUse", "requirement", "exhausted", "cost", "choice", "targets", "spotlight", "confirmFear"].includes(k))).toBe(true);
  });
});
