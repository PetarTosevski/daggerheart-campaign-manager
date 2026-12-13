/**
 * D8 Manual (bead dcm-jh6d.68, dcm-jh6d.69; CB p.208): the tracker card's Defeated button, and
 * the map tokens' optimistic HP mark (the HUD stat block's: defeated-button-hud.test.tsx). Convex is mocked.
 */
import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { OptimisticLocalStore } from "convex/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { InstanceCard } from "@/components/adversaries/tracker/instance-card";
import type { TrackerActions, TrackerInstance } from "@/components/adversaries/tracker/use-tracker";
import { useTokenActions, type TokenView } from "@/components/combat-map/tokens/use-tokens";
import type { CombatMapSummary } from "@/components/combat-map/slots";
import type { DamageRules } from "@/lib/domain/encounters/damage";

import type { Id } from "../../convex/_generated/dataModel";

const updaters: Record<string, (store: unknown, args: unknown) => void> = {};
const functionName = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);

vi.mock("convex/react", () => ({
  useQuery: () => undefined,
  useMutation: (ref: unknown) =>
    Object.assign(async () => null, {
      withOptimisticUpdate: (fn: (store: unknown, args: unknown) => void) => {
        updaters[functionName(ref)] = fn;
        return async () => null;
      },
    }),
}));

afterEach(() => {
  for (const k of Object.keys(updaters)) delete updaters[k];
});

describe("the tracker card's Defeated button", () => {
  const instance = (over: Partial<TrackerInstance> = {}) =>
    ({
      _id: "i-bear",
      label: "Bear",
      tier: 1,
      type: "Bruiser",
      hp: 7,
      stress: 0,
      defeated: false,
      stats: { difficulty: 14, major: 9, severe: 17, hpMax: 7, stressMax: 2 },
      conditions: [],
      tags: [],
      spotlights: 0,
      spotlightTurn: 0,
      ...over,
    }) as unknown as TrackerInstance;
  const show = (over: Partial<TrackerInstance>, modes: DamageRules) => {
    const markDefeated = vi.fn(async () => undefined);
    render(<InstanceCard instance={instance(over)} rules={null} gmTurn={1} modes={modes} selected={false} onSelect={() => undefined} actions={{ markDefeated } as unknown as TrackerActions} />);
    return markDefeated;
  };
  const button = () => screen.queryByRole("button", { name: "Mark Bear defeated" });

  it("Manual at the last HP: 'Last HP' and the button, which marks this adversary defeated", () => {
    const markDefeated = show({}, { adversaryDefeated: "manual" });
    expect(screen.getByText("Last HP")).toBeInTheDocument();
    fireEvent.click(button()!);
    expect(markDefeated).toHaveBeenCalledExactlyOnceWith("i-bear");
  });

  it.each([
    ["Book", {}, {}],
    ["an HP left", { hp: 6 }, { adversaryDefeated: "manual" }],
    ["already defeated", { defeated: true }, { adversaryDefeated: "manual" }],
    ["a Minion group", { minionCount: 7 }, { adversaryDefeated: "manual" }],
  ] as [string, Partial<TrackerInstance>, DamageRules][])("no button: %s", (_name, over, modes) => {
    show(over, modes);
    expect(button()).toBeNull();
  });
});

describe("the map token's optimistic HP mark (use-tokens.ts)", () => {
  const campaignId = "c1" as Id<"campaigns">;
  /** The Bear's token after the optimistic update of one more HP on 6 of 7. */
  function mark(modes: DamageRules | undefined) {
    renderHook(() => useTokenActions(campaignId, { w: 20, h: 20 } as CombatMapSummary));
    const token = { _id: "tk", kind: "adversary", instanceId: "i-bear", stats: { hp: 6, hpMax: 7, stress: 0, stressMax: 2, conditions: [], down: false } } as unknown as TokenView;
    let written: TokenView[] = [];
    const store = {
      getAllQueries: (ref: unknown) => (functionName(ref) === "combatTokensReads:list" ? [{ args: {}, value: [token] }] : []),
      getQuery: (ref: unknown) => (functionName(ref) === "ruleSettings:get" && modes ? { modes } : undefined),
      setQuery: (_ref: unknown, _args: unknown, value: TokenView[]) => {
        written = value;
      },
    } as unknown as OptimisticLocalStore;
    updaters["encounterTracking:markHp"]!(store, { instanceId: "i-bear", delta: 1 });
    return written[0]!.stats;
  }

  it("Book, and before the modes are loaded: the last HP greys the token at once", () => {
    expect(mark({ adversaryDefeated: "book" })).toMatchObject({ hp: 7, down: true });
    expect(mark(undefined)).toMatchObject({ hp: 7, down: true });
  });

  it("Manual: the last HP is marked and the token stays up", () => {
    expect(mark({ adversaryDefeated: "manual" })).toMatchObject({ hp: 7, down: false });
  });
});
