// SW6, after review: what happens around a part of the Combat Map whose code arrives late or not at all. One retry for
// the whole editor, a reload once retrying is no use, and nothing lost, reopened or refocused behind the viewer's back.
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CombatPageState } from "@/components/combat-map/slots";


const queries: Record<string, unknown> = {};
const functionName = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);
vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : queries[functionName(ref)]),
  useMutation: () => Object.assign(async () => null, { withOptimisticUpdate: () => async () => null }),
}));
// The rules chunk never arrives in this file: only the waiting is under test.
vi.mock("@/components/combat-map/hud/rules-parts", () => new Promise(() => {}));

const { lazyChunk } = await import("@/components/combat-map/lazy-chunk");
const { lazyEditPart } = await import("@/components/combat-map/editor/lazy-edit-part");
const { RulesStatus } = await import("@/components/combat-map/hud/rules-chunk");
const { HudProvider, useHud } = await import("@/components/combat-map/hud/state");
const ring = await import("@/components/combat-map/hud/action-ring/store");
const { hudResults } = await import("@/components/combat-map/hud/result/store");
const { mayTakeFocus, noteOpener } = await import("@/components/combat-map/hud/focus-request");
const { SidePanel } = await import("@/components/combat-map/hud/ui");
const { HudDeath } = await import("@/components/combat-map/hud/death");

const page = (role: "gm" | "player") => ({ campaignId: "c1", role, mode: "play", map: { _id: "m1" }, selectedTokenId: null, previewCharacterId: null }) as unknown as CombatPageState;
const settle = () => act(async () => vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  act(() => {
    ring.resetActionRingForTests();
    hudResults.reset();
  });
  for (const k of Object.keys(queries)) delete queries[k];
});

describe("the editor's parts share one chunk", () => {
  const parts = { Layer: () => <p>the layer</p>, Tools: () => <p>the tools</p> };

  it("one Try again brings back the tools and the map layer; the layer never speaks from under the canvas", async () => {
    const load = vi.fn<() => Promise<typeof parts>>().mockRejectedValue(new Error("offline"));
    const editor = lazyChunk(load);
    const Layer = lazyEditPart("The map editor", editor, (m) => m.Layer, true);
    const Tools = lazyEditPart("The map editor", editor, (m) => m.Tools);
    render(
      <>
        <Layer />
        <Tools />
      </>,
    );
    await settle();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(1);
    load.mockResolvedValue(parts);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(screen.getByText("the layer")).toBeInTheDocument();
    expect(screen.getByText("the tools")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("offers Reload the page only once Try again has failed too", async () => {
    const Tools = lazyEditPart("The map editor", lazyChunk<typeof parts>(async () => Promise.reject(new Error("404"))), (m) => m.Tools);
    render(<Tools />);
    await settle();
    expect(screen.queryByRole("button", { name: "Reload the page" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeInTheDocument();
  });
});

describe("while the HUD's rules parts load", () => {
  const shell = (children: ReactNode = null, role: "gm" | "player" = "player") => (
    <HudProvider>
      <div className="hud-map">
        <span data-testid="bare" />
        <button data-token="t1">Moss</button>
      </div>
      {children}
      <RulesStatus state={page(role)} />
    </HudProvider>
  );

  it("a press on the bare map takes back a ring that was asked for; a press on a token doesn't", () => {
    render(shell());
    act(() => ring.openActionRing("t1"));
    expect(screen.getByTestId("hud-rules-loading")).toHaveTextContent("Loading the actions…");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Moss" }));
    expect(screen.getByTestId("hud-rules-loading")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByTestId("bare"));
    expect(screen.queryByTestId("hud-rules-loading")).toBeNull();
  });

  it("a player's result that lands meanwhile pops up for the GM; what was there before doesn't", () => {
    queries["combatHud:playerResults"] = [{ entryId: "old" }];
    render(shell(null, "gm"));
    const view = (id: string) => ({ id }) as Parameters<typeof hudResults.show>[0];
    act(() => hudResults.fromFeed("c1", [view("new"), view("old")]));
    expect(hudResults.get()).toMatchObject({ kind: "result", view: { id: "new" } });
  });
});

describe("a death move confirmed while the code loaded", () => {
  const seed = (ageMs: number) => {
    queries["charactersReads:listByCampaign"] = [{ _id: "c-moss", mine: false, canEdit: false, corrupt: false, status: "active", updatedAt: 5, sheet: { name: "Moss", level: 1, hp: 6, hpMax: 6, stress: 0, conditions: [] } }];
    queries["feed:list"] = {
      page: [{ _id: "d1", kind: "death", summary: "Moss avoids death.", characterId: "c-moss", at: Date.now() - ageMs, undone: false, roll: { kind: "free", dice: [], modifier: 0, total: 3, outcome: "none", manual: false } }],
      isDone: true,
      continueCursor: "",
    };
  };

  it("still shows after a long wait, and stays history without one", () => {
    seed(60_000);
    const late = render(<HudDeath state={page("player")} waitedMs={45_000} />);
    expect(screen.getByTestId("hud-death-table")).toHaveTextContent("Moss avoids death.");
    late.unmount();
    render(<HudDeath state={page("player")} />);
    expect(screen.queryByTestId("hud-death-table")).toBeNull();
  });
});

describe("focus when a part arrives late", () => {
  function Sheet() {
    const hud = useHud();
    return (
      <>
        <button onClick={() => hud.toggleSheet({ kind: "adversary", tokenId: "t9" as never })}>Open</button>
        <input aria-label="Note" />
      </>
    );
  }
  const panel = <SidePanel open onClose={() => {}} title="Bandit" mayFocus={mayTakeFocus} testId="panel">x</SidePanel>;

  it("goes to the panel while it is still on the opener, and stays in a field the viewer moved to", () => {
    const view = render(<HudProvider><Sheet /></HudProvider>);
    const open = screen.getByRole("button", { name: "Open" });
    act(() => open.focus());
    fireEvent.click(open);
    act(() => screen.getByLabelText("Note").focus());
    view.rerender(<HudProvider><Sheet />{panel}</HudProvider>);
    expect(screen.getByLabelText("Note")).toHaveFocus();
    view.rerender(<HudProvider><Sheet /></HudProvider>);
    expect(screen.getByLabelText("Note")).toHaveFocus();

    act(() => open.focus());
    noteOpener();
    view.rerender(<HudProvider><Sheet />{panel}</HudProvider>);
    expect(screen.getByTestId("panel")).toHaveFocus();
  });
});
