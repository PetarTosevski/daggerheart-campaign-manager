// RB4 (dcm-r5g7, user answer M1 2026-11-14; docs/tasks/TASK-RB4.md): the HUD's "Draw an area" form defaults the owner to
// the GM, even with PC tokens on the map; picking a PC still sends its id. convex/react is replaced by the results held
// here; mutations are recorded.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../convex/_generated/dataModel";
import type { CombatPageState } from "../../../src/components/combat-map/slots";

let results: Record<string, unknown> = {};
let calls: { name: string; args: Record<string, unknown> }[] = [];

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : results[getFunctionName(ref as never)]),
  useMutation: (ref: unknown) => {
    const name = getFunctionName(ref as never);
    const fn = async (args: Record<string, unknown>) => {
      calls.push({ name, args });
      return null;
    };
    return Object.assign(fn, { withOptimisticUpdate: () => fn });
  },
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ campaignId: "c1" }) }));

const { HudAreas, setAreasOpen } = await import("../../../src/components/combat-map/hud/areas");
const { GM_OWNER } = await import("../../../src/components/combat-map/map-view/area-overlay");
const { cancelAreaPick, finishAreaPick } = await import("../../../src/components/combat-map/map-view/area-pick");

const CAMPAIGN = "c1" as Id<"campaigns">;
const MAP = { _id: "m1" as Id<"combatMaps">, name: "Forest Camp", live: true, source: "generated", w: 30, h: 20 } as CombatPageState["map"];
const STATE: CombatPageState = { campaignId: CAMPAIGN, role: "gm", mode: "play", map: MAP, selectedTokenId: null, onSelectToken: () => {}, previewCharacterId: null, onPreview: () => {} };

beforeEach(() => {
  calls = [];
  results = {
    "combatAreas:list": [],
    "combatTokensReads:list": [
      { _id: "t-vex", kind: "pc", characterId: "ch-vex", name: "Vex" },
      { _id: "t-moss", kind: "pc", characterId: "ch-moss", name: "Moss" },
    ],
  };
});

afterEach(() => {
  act(() => {
    cancelAreaPick();
    setAreasOpen(false);
  });
});

async function drawAt(x: number, y: number) {
  fireEvent.click(screen.getByRole("button", { name: "Pick on the map" }));
  await act(async () => finishAreaPick({ x, y }));
}

describe("Draw an area: the owner (M1)", () => {
  it("defaults to the GM with PC tokens on the map, and the draw sends no characterId", async () => {
    act(() => setAreasOpen(true));
    render(createElement(HudAreas, { state: STATE }));
    const owner = screen.getByLabelText("Belongs to");
    expect(owner).toHaveValue(GM_OWNER);
    expect([...(owner as HTMLSelectElement).options].map((o) => o.text)).toEqual(["Vex", "Moss", "GM"]);
    await drawAt(4, 5);
    const draw = calls.find((c) => c.name === "combatAreaEdits:draw");
    expect(draw?.args).toMatchObject({ campaignId: CAMPAIGN, mapId: "m1", label: "Dark Cloud", shape: "circle", at: { x: 4, y: 5 } });
    expect(draw?.args).not.toHaveProperty("characterId");
  });

  it("a picked PC is sent as the owner", async () => {
    act(() => setAreasOpen(true));
    render(createElement(HudAreas, { state: STATE }));
    fireEvent.change(screen.getByLabelText("Belongs to"), { target: { value: "ch-moss" } });
    expect(screen.getByLabelText("Belongs to")).toHaveValue("ch-moss");
    await drawAt(2, 2);
    expect(calls.find((c) => c.name === "combatAreaEdits:draw")?.args).toMatchObject({ characterId: "ch-moss" });
  });
});
