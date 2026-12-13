// Plan homebrew HB1 (risk "Bundle"): the overlay modules import no SRD list, and each resolver leaf imports only its own
// list. Walks the value imports (type-only imports are erased and cost no bundle) from each module.
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../../..");
const SRD = "src/lib/srd/";

/** The repo-relative path of a relative import, or null when it is not a .ts source file of the repo. */
function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = resolve(dirname(resolve(ROOT, from)), spec);
  for (const file of [`${base}.ts`, `${base}/index.ts`, base]) {
    if (file.endsWith(".ts") && existsSync(file)) return relative(ROOT, file);
  }
  return null;
}

/** The value imports and re-exports of one file. */
function valueImports(file: string): string[] {
  const text = readFileSync(resolve(ROOT, file), "utf8");
  const specs: string[] = [];
  const pattern = /^\s*(?:import|export)\s+(type\s+)?(?:[^;'"]*?\sfrom\s+)?["']([^"']+)["']/gm;
  for (const m of text.matchAll(pattern)) if (m[1] === undefined && m[2] !== undefined) specs.push(m[2]);
  return specs.flatMap((s) => resolveImport(file, s) ?? []);
}

/** Every repo file reached from `start` through value imports. */
function closure(start: string): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...valueImports(file));
  }
  return seen;
}

const srdFiles = (start: string) => [...closure(start)].filter((f) => f.startsWith(SRD)).sort();

describe("the import graph", () => {
  it("finds what it should (the walker works)", () => {
    expect(srdFiles("src/lib/srd/equipment-index.ts")).toEqual(["src/lib/srd/equipment-index.ts", "src/lib/srd/equipment-tiers.ts", "src/lib/srd/equipment.ts"]);
    expect(srdFiles("src/lib/srd/types.ts")).toEqual(["src/lib/srd/types.ts"]);
  });

  it("overlay, ids, limits and types (and the effects reader and the server loader) import no SRD list", () => {
    for (const file of [
      "src/lib/homebrew/overlay.ts",
      "src/lib/homebrew/ids.ts",
      "src/lib/homebrew/limits.ts",
      "src/lib/homebrew/types.ts",
      "src/lib/homebrew/resolve/effects.ts",
      "src/lib/homebrew/resolve/loot.ts",
      "convex/lib/homebrew.ts",
    ]) {
      expect([file, srdFiles(file)]).toEqual([file, []]);
    }
  });

  it("each resolver leaf imports only its own list", () => {
    // `types.ts` holds the shared types and TRAIT_IDS, no list; every leaf may reach it.
    const only = (prefixes: string[]) => (f: string) => [`${SRD}types.ts`, ...prefixes].some((p) => f.startsWith(p));
    const leaves: Record<string, (f: string) => boolean> = {
      card: only([`${SRD}domain-cards.ts`]),
      "card-effect": only([`${SRD}card-effects/`]),
      feature: only([`${SRD}classes.ts`, `${SRD}subclasses.ts`, `${SRD}heritage.ts`]),
      // The feature effect registry's stance entries read the stance list (src/lib/srd/feature-effects/stances.ts).
      "feature-effect": only([`${SRD}feature-effects/`, `${SRD}stances.ts`]),
      weapon: only([`${SRD}equipment-index.ts`, `${SRD}equipment.ts`, `${SRD}equipment-tiers.ts`]),
      armor: only([`${SRD}equipment-index.ts`, `${SRD}equipment.ts`, `${SRD}equipment-tiers.ts`]),
      adversary: only([`${SRD}adversary-lookup.ts`, `${SRD}adversaries.ts`]),
      "adversary-effects": only([`${SRD}adversary-effects/`]),
    };
    for (const [leaf, allowed] of Object.entries(leaves)) {
      const file = `src/lib/homebrew/resolve/${leaf}.ts`;
      const files = srdFiles(file);
      expect(files.length, file).toBeGreaterThan(0);
      expect([file, files.filter((f) => !allowed(f))]).toEqual([file, []]);
    }
  });
});
