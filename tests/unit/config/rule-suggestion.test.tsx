// CF2 (dcm-jh6d.74): a ruling the Lorekeeper matched to a rule switch shows 'Matches a rule switch: <name> → <mode>' with
// Apply (ruleSettings.set, one field per call, its refusal shown) and Dismiss; nothing without a match or once the
// campaign plays the rule that way.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { useSyncExternalStore } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { errorMessage } from "@/lib/convex-errors";
import type { RuleMatch } from "@/lib/lorekeeper/rule-match";
import { resolveRuleModes, type StoredRuleModes } from "@/lib/rules";

import type { Id } from "../../../convex/_generated/dataModel";

const functionName = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);
const store = new Map<string, unknown>();
const listeners = new Set<() => void>();
let version = 0;
const calls: { name: string; args: Record<string, unknown> }[] = [];
let refuse: Error | null = null;

const keyOf = (ref: unknown, args: unknown) => `${functionName(ref)}:${JSON.stringify(args)}`;
function write(key: string, value: unknown) {
  store.set(key, value);
  version++;
  for (const l of listeners) l();
}

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => {
    useSyncExternalStore(
      (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      () => version,
    );
    return store.get(keyOf(ref, args));
  },
  useMutation: (ref: unknown) => {
    const name = functionName(ref);
    let update: ((s: unknown, args: Record<string, unknown>) => void) | null = null;
    const fake = { getQuery: (q: unknown, a: unknown) => store.get(keyOf(q, a)), setQuery: (q: unknown, a: unknown, value: unknown) => write(keyOf(q, a), value) };
    const run = async (args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (refuse) throw refuse;
      update?.(fake, args);
      return null;
    };
    return Object.assign(run, {
      withOptimisticUpdate: (fn: (s: unknown, args: Record<string, unknown>) => void) => {
        update = fn;
        return run;
      },
    });
  },
}));

const { Rulings } = await import("@/components/config/sections/rules/rulings");

const C1 = "c1" as Id<"campaigns">;
const at = (name: string) => `${name}:${JSON.stringify({ campaignId: C1 })}`;
const setModes = (stored: StoredRuleModes) => write(at("ruleSettings:get"), { modes: resolveRuleModes("witherwild", stored), locked: false, canEdit: true });
const suggest = (match: RuleMatch) => store.set(at("lorekeeperRulings:suggestions"), [{ rulingId: "r1", match }]);
const ruling = (id: string, title: string) => ({ _id: id, title, text: `${title} text.`, sessionN: null, meta: "", fromMessageId: null, pinnedAt: 1, updatedAt: 1 });

beforeEach(() => {
  store.clear();
  calls.length = 0;
  refuse = null;
  store.set(at("lorekeeperRulings:list"), [ruling("r1", "Big hits"), ruling("r2", "Hexes")]);
  store.set(at("lorekeeperRulings:suggestions"), []);
  setModes({});
});

describe("a ruling's rule-switch suggestion", () => {
  it("shows nothing without a match", () => {
    render(<Rulings campaignId={C1} />);
    expect(screen.queryByText(/Matches a rule switch/)).toBeNull();
  });

  it("names the rule and the mode under its ruling; Apply sets the mode and the ruling stays", async () => {
    suggest({ ruleId: "massiveDamage", value: true });
    render(<Rulings campaignId={C1} />);
    const group = screen.getByRole("group", { name: "Matches a rule switch: Massive Damage → On" });
    expect(group.closest("li")).toHaveTextContent("Big hits text.");
    fireEvent.click(within(group).getByRole("button", { name: "Apply Massive Damage → On" }));
    await waitFor(() => expect(calls).toEqual([{ name: "ruleSettings:set", args: { campaignId: C1, change: { key: "massiveDamage", value: true } } }]));
    setModes({ massiveDamage: true });
    await waitFor(() => expect(screen.queryByText(/Matches a rule switch/)).toBeNull());
    expect(screen.getByText("Big hits text.")).toBeInTheDocument();
  });

  it("writes the mode and the number one field per call", async () => {
    suggest({ ruleId: "darkness", value: "difficulty", param: 3 });
    render(<Rulings campaignId={C1} />);
    fireEvent.click(screen.getByRole("button", { name: "Apply Darkness → Dim light: raise the Difficulty (Difficulty raised by 3)" }));
    await waitFor(() => expect(calls.map((c) => c.args.change)).toEqual([{ key: "darkness", value: "difficulty" }, { key: "darknessDifficulty", value: 3 }]));
  });

  it("shows the server's refusal while a session is live and keeps the suggestion", async () => {
    suggest({ ruleId: "massiveDamage", value: true });
    refuse = new ConvexError({ code: "RULES_LOCKED" });
    render(<Rulings campaignId={C1} />);
    fireEvent.click(screen.getByRole("button", { name: /^Apply/ }));
    expect(await screen.findByText(errorMessage(refuse))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Apply/ })).toBeEnabled();
  });

  it("Dismiss hides it", async () => {
    suggest({ ruleId: "massiveDamage", value: true });
    render(<Rulings campaignId={C1} />);
    fireEvent.click(screen.getByRole("button", { name: /^Dismiss/ }));
    await waitFor(() => expect(screen.queryByText(/Matches a rule switch/)).toBeNull());
    expect(calls).toEqual([{ name: "lorekeeperRulings:dismissSuggestion", args: { campaignId: C1, rulingId: "r1" } }]);
  });
});
