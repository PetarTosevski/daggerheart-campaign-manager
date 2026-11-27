/**
 * Map editor draft bar (RB16, bead dcm-5rhs.30, answer F2): when another tab or a co-GM publishes or discards the
 * draft, the history resets and a toast says so ("Draft was published elsewhere" / "Draft was discarded elsewhere").
 * Publish bumps the published map's `updatedAt` in the same snapshot; Discard does not. The tab's own Publish /
 * Discard, and Generate rewriting the draft, show no toast.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { hudToasts } from "@/components/combat-map/hud/toasts/store";

type Status = { draftId: string; mapId: string; since: number; generatedAt?: number } | null;
const server: { status: Status; updatedAt: number } = { status: null, updatedAt: 100 };
const publishCall = vi.fn();

vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(fn);
    if (name === "combatMapDraft:status") return server.status;
    if (name === "combatMaps:list") return [{ _id: "map1", updatedAt: server.updatedAt }];
    return undefined;
  },
  useMutation: () => {
    const call = (...args: unknown[]) => {
      publishCall(...args);
      server.status = null;
      server.updatedAt += 1;
      return Promise.resolve({ published: true });
    };
    return Object.assign(call, { withOptimisticUpdate: () => call });
  },
}));

const { DraftBar, endedElsewhere } = await import("@/components/combat-map/editor/draft-bar");
const { EditorStateProvider } = await import("@/components/combat-map/editor/editor-state");

const reset = vi.fn();
const history = {
  canUndo: false,
  canRedo: false,
  undoLabel: null,
  redoLabel: null,
  notice: null,
  resolve: (id: string) => id,
  perform: () => Promise.resolve(),
  record: () => undefined,
  undo: () => Promise.resolve(false),
  redo: () => Promise.resolve(false),
  reset,
  settled: () => Promise.resolve(),
};

const wrap = (children: ReactNode) => <EditorStateProvider>{children}</EditorStateProvider>;
const bar = () => wrap(<DraftBar campaignId={"c1" as never} mapId={"map1" as never} history={history} />);

const draft = (draftId: string, generatedAt?: number): Status => ({ draftId, mapId: "map1", since: 1, ...(generatedAt === undefined ? {} : { generatedAt }) });
const titles = () => hudToasts.get().map((t) => t.title);

beforeEach(() => {
  hudToasts.reset();
  reset.mockClear();
  publishCall.mockClear();
  server.status = draft("d1");
  server.updatedAt = 100;
});

describe("endedElsewhere", () => {
  const before = { draftRow: "d1", publishedAt: 100 };
  it("published when the map's updatedAt moved, discarded when it did not", () => {
    expect(endedElsewhere(before, { draftRow: null, publishedAt: 101 }, null)).toBe("published");
    expect(endedElsewhere(before, { draftRow: null, publishedAt: 100 }, null)).toBe("discarded");
    expect(endedElsewhere(before, { draftRow: "d2", publishedAt: 101 }, null)).toBe("published");
  });
  it("nothing for no draft before, the same draft, this tab's own end, or an unloaded map list", () => {
    expect(endedElsewhere({ draftRow: null, publishedAt: 100 }, { draftRow: null, publishedAt: 101 }, null)).toBeNull();
    expect(endedElsewhere(before, { draftRow: "d1", publishedAt: 100 }, null)).toBeNull();
    expect(endedElsewhere(before, { draftRow: null, publishedAt: 101 }, "d1")).toBeNull();
    expect(endedElsewhere({ draftRow: "d1", publishedAt: undefined }, { draftRow: null, publishedAt: 101 }, null)).toBeNull();
  });
});

describe("DraftBar: the draft ends elsewhere (F2)", () => {
  it("a publish elsewhere resets the history and shows 'Draft was published elsewhere'", () => {
    const view = render(bar());
    expect(titles()).toEqual([]);
    server.status = null;
    server.updatedAt = 101;
    view.rerender(bar());
    expect(reset).toHaveBeenCalledTimes(1);
    expect(titles()).toEqual(["Draft was published elsewhere"]);
  });

  it("a discard elsewhere resets the history and shows 'Draft was discarded elsewhere'", () => {
    const view = render(bar());
    server.status = null;
    view.rerender(bar());
    expect(reset).toHaveBeenCalledTimes(1);
    expect(titles()).toEqual(["Draft was discarded elsewhere"]);
  });

  it("Generate rewriting the draft resets the history without a toast", () => {
    const view = render(bar());
    server.status = draft("d1", 5);
    view.rerender(bar());
    expect(reset).toHaveBeenCalledTimes(1);
    expect(titles()).toEqual([]);
  });

  it("this tab's own Publish shows no toast", async () => {
    const view = render(bar());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    });
    expect(publishCall).toHaveBeenCalledTimes(1);
    view.rerender(bar());
    expect(server.status).toBeNull();
    expect(titles()).toEqual([]);
  });
});
