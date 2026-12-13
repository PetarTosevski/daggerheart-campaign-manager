/**
 * D8 Manual (bead dcm-jh6d.68, dcm-jh6d.69; CB p.208): the HUD stat block's "Last HP" line with its Defeated button.
 * Convex is mocked; the block's other parts are tests/unit/hud/statblock-panel.test.tsx.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PickProvider } from "@/components/combat-map/hud/pick";
import { useFearAsk, useGmActs } from "@/components/combat-map/hud/statblock/acts";
import { StatBlockPanel } from "@/components/combat-map/hud/statblock/panel";
import { HudProvider } from "@/components/combat-map/hud/state";
import type { CombatPageState } from "@/components/combat-map/slots";

import type { Id } from "../../convex/_generated/dataModel";

const queries: Record<string, unknown> = {};
const calls: { name: string; args: Record<string, unknown> }[] = [];
const functionName = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : queries[functionName(ref)]),
  useMutation: (ref: unknown) => {
    const run = async (args: Record<string, unknown>) => {
      calls.push({ name: functionName(ref), args });
      return null;
    };
    return Object.assign(run, { withOptimisticUpdate: () => run });
  },
}));
vi.mock("@/components/combat-map/actions/adversary/sight", () => ({ useLiveSight: () => null }));

const CAMPAIGN = "c1" as Id<"campaigns">;
const TOKEN = "tk-lt" as Id<"combatTokens">;
const STATE = {
  campaignId: CAMPAIGN,
  role: "gm",
  mode: "play",
  map: { _id: "m1", name: "Camp", live: true, source: "generated", w: 30, h: 20 },
  selectedTokenId: null,
  onSelectToken: () => {},
  previewCharacterId: null,
  onPreview: () => {},
} as unknown as CombatPageState;

function Harness() {
  const fear = useFearAsk();
  const acts = useGmActs(CAMPAIGN, fear.ask);
  return <StatBlockPanel state={STATE} tokenId={TOKEN} acts={acts} ask={fear.ask} onClose={() => {}} />;
}

/** The Lieutenant's block with `hp` of 6 marked, under the campaign's D8 mode. */
function show(hp: number, adversaryDefeated: "book" | "manual") {
  queries["combatTokensReads:list"] = [{ _id: TOKEN, kind: "adversary", instanceId: "in-lt", name: "Lieutenant", side: "enemy", x: 14, y: 10, size: 1, face: 0, sub: "", portrait: null, canMove: true, mine: false, stats: null }];
  queries["encounters:list"] = { active: [{ _id: "enc1", status: "running", name: "Camp" }], ended: [], moreEnded: false };
  queries["encounters:get"] = {
    encounter: { _id: "enc1", gmTurn: 1 },
    instances: [
      {
        _id: "in-lt",
        source: { kind: "srd", adversaryId: "jagged-knife-lieutenant" },
        label: "Lieutenant",
        name: "Jagged Knife Lieutenant",
        type: "Leader",
        tier: 1,
        stats: { difficulty: 13, major: 7, severe: 14, hpMax: 6, stressMax: 3 },
        hp,
        stress: 0,
        defeated: false,
        conditions: [],
        tags: [],
        spotlights: 0,
        spotlightTurn: 1,
      },
    ],
  };
  queries["campaigns:fear"] = 5;
  queries["combatEffects:fearEnds"] = [];
  queries["ruleSettings:get"] = { modes: { adversaryDefeated } };
  render(
    <HudProvider>
      <PickProvider>
        <Harness />
      </PickProvider>
    </HudProvider>,
  );
}

beforeEach(() => {
  calls.length = 0;
});

describe("the HUD stat block's Defeated button", () => {
  it("Manual at the last HP: the button marks the adversary defeated", () => {
    show(6, "manual");
    expect(screen.getByTestId("hud-statblock-last-hp")).toHaveTextContent("Last HP");
    fireEvent.click(screen.getByRole("button", { name: "Mark Lieutenant defeated" }));
    expect(calls).toEqual([{ name: "encounterTracking:markDefeated", args: expect.objectContaining({ campaignId: CAMPAIGN, instanceId: "in-lt" }) }]);
  });

  it.each([
    ["Book", 6, "book"],
    ["an HP left", 5, "manual"],
  ] as const)("no button: %s", (_name, hp, mode) => {
    show(hp, mode);
    expect(screen.getByTestId("hud-statblock-body")).toBeInTheDocument();
    expect(screen.queryByTestId("hud-statblock-last-hp")).toBeNull();
  });
});
