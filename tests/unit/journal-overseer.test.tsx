// Overseer O2 (plan .omc/plans/overseer.yaml): the GM's Journal sub-tab for the desktop notetaker's sessions. The list,
// the session view (transcript with Room / Call, notes, summary, the D10 link), the empty state, Connect notetaker (the
// code shown once, revoke) and the tab helpers that keep Overseer from players.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";

const state = vi.hoisted(() => ({
  queries: {} as Record<string, unknown>,
  lines: [] as unknown[],
  calls: [] as { name: string; args: Record<string, unknown> }[],
  results: {} as Record<string, unknown>,
}));

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown) => state.queries[getFunctionName(ref as never)],
  usePaginatedQuery: () => ({ results: state.lines, status: "Exhausted", loadMore: () => undefined }),
  useMutation: (ref: unknown) => {
    const name = getFunctionName(ref as never);
    return async (args: Record<string, unknown>) => {
      state.calls.push({ name, args });
      return state.results[name] ?? null;
    };
  },
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { OverseerTab, offset } = await import("../../src/components/journal/overseer");
const { journalTabsFor, parseTab } = await import("../../src/components/journal/slots");

const CAMPAIGN = "c1" as Id<"campaigns">;
const started = new Date(2026, 10, 30, 19, 10).getTime();
const SESSION = {
  _id: "o1",
  title: "Ambush at the forest camp",
  profile: "ttrpg-session",
  status: "live" as const,
  startedAt: started,
  linked: { sessionId: "s6", n: 6, title: "Ambush" },
};

function renderTab(selectedId: string | null = null, onSelect = vi.fn()) {
  render(<OverseerTab campaignId={CAMPAIGN} isGm selectedId={selectedId} onSelect={onSelect} />);
  return onSelect;
}

beforeEach(() => {
  state.calls = [];
  state.results = {};
  state.lines = [];
  state.queries = { "overseer:sessions": [], "overseer:connections": [] };
});
afterEach(cleanup);

describe("Overseer tab", () => {
  it("explains how to connect when nothing was recorded yet", () => {
    renderTab();
    expect(screen.getByRole("heading", { name: "No notetaker sessions yet" })).toBeTruthy();
    expect(screen.getByText("Nothing recorded yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Connect notetaker/ })).toBeTruthy();
  });

  it("shows the live session: transcript with Room / Call, notes, the summary placeholder and the D10 link", () => {
    state.queries["overseer:sessions"] = [SESSION, { ...SESSION, _id: "o0", title: "Old one", status: "ended", linked: null }];
    state.queries["overseer:session"] = {
      session: SESSION,
      notes: { version: 3, createdAt: started, sections: [{ key: "npcs", title: "NPCs met", items: [{ text: "The Lieutenant" }] }, { key: "loot", title: "Loot", items: [] }] },
      summary: null,
    };
    state.lines = [
      { _id: "l0", seq: 0, channel: "mic", text: "We set up camp.", startMs: 0, endMs: 900 },
      { _id: "l1", seq: 1, channel: "system", text: "I keep watch.", startMs: 65_000, endMs: 66_000 },
    ];
    const onSelect = renderTab();

    const list = screen.getByRole("list", { name: "Notetaker sessions" });
    const items = within(list).getAllByRole("button");
    expect(items[0]!.getAttribute("aria-current")).toBe("true");
    fireEvent.click(items[1]!);
    expect(onSelect).toHaveBeenCalledWith("o0");

    expect(screen.getByRole("heading", { level: 2, name: /Ambush at the forest camp/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Recorded during Session 6: Ambush/ }).getAttribute("href")).toBe("/campaigns/c1/journal?s=s6&sv=log");

    const transcript = screen.getByRole("list", { name: "Transcript" });
    const rows = within(transcript).getAllByRole("listitem").map((li) => li.textContent);
    expect(rows).toEqual(["0:00RoomWe set up camp.", "1:05CallI keep watch."]);

    expect(screen.getByText("The Lieutenant")).toBeTruthy();
    expect(screen.queryByText("Loot")).toBeNull(); // empty sections are left out
    expect(screen.getByText("Written when the session ends.")).toBeTruthy();
  });

  it("shows the summary on parchment once it arrived", () => {
    state.queries["overseer:sessions"] = [{ ...SESSION, status: "ended", endedAt: started + 3_600_000 }];
    state.queries["overseer:session"] = {
      session: { ...SESSION, status: "ended", endedAt: started + 3_600_000 },
      notes: null,
      summary: { version: 1, createdAt: started, overview: "The party took the camp.", sections: [{ key: "threads", title: "Open threads", items: [{ text: "The Sniper escaped" }] }] },
    };
    renderTab("o1");
    expect(screen.getByText("The party took the camp.")).toBeTruthy();
    expect(screen.getByText("The Sniper escaped")).toBeTruthy();
    expect(screen.getByText("No lines were sent.")).toBeTruthy();
  });

  it("deletes a session after a second confirming click", async () => {
    state.queries["overseer:sessions"] = [SESSION];
    state.queries["overseer:session"] = { session: SESSION, notes: null, summary: null };
    const onSelect = renderTab("o1");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const group = screen.getByRole("group", { name: "Delete this notetaker session" });
    fireEvent.click(within(group).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(onSelect).toHaveBeenCalledWith(null));
    expect(state.calls).toEqual([{ name: "overseer:deleteSession", args: { campaignId: CAMPAIGN, overseerSessionId: "o1" } }]);
  });
});

describe("Connect notetaker", () => {
  it("creates a connection and shows its code once, then lists and revokes connections", async () => {
    state.results["overseer:createConnection"] = { connectionId: "k1", code: "dh1.abc" };
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /Connect notetaker/ }));
    const input = await screen.findByLabelText(/shown only once/);
    expect((input as HTMLInputElement).value).toBe("dh1.abc");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByLabelText(/shown only once/)).toBeNull();
    cleanup();

    state.queries["overseer:connections"] = [
      { _id: "k1", label: "Laptop", createdAt: started, lastUsedAt: started },
      { _id: "k0", label: "Old laptop", createdAt: started, revokedAt: started },
    ];
    renderTab();
    const conns = screen.getByRole("list", { name: "Notetaker connections" });
    expect(within(conns).getAllByRole("button", { name: "Revoke" })).toHaveLength(1);
    fireEvent.click(within(conns).getByRole("button", { name: "Revoke" }));
    await vi.waitFor(() => expect(state.calls.at(-1)).toEqual({ name: "overseer:revokeConnection", args: { campaignId: CAMPAIGN, connectionId: "k1" } }));
    expect(screen.getByRole("button", { name: /Connect another/ })).toBeTruthy();
  });
});

describe("tab helpers", () => {
  it("never give players the Overseer tab", () => {
    expect(journalTabsFor(true)).toEqual(["sessions", "notes", "overseer"]);
    expect(journalTabsFor(false)).toEqual(["sessions", "notes"]);
    expect(parseTab("overseer", true)).toBe("overseer");
    expect(parseTab("overseer", false)).toBe("sessions");
    expect(parseTab("notes", false)).toBe("notes");
  });

  it("formats offsets as m:ss and h:mm:ss", () => {
    expect(offset(0)).toBe("0:00");
    expect(offset(65_400)).toBe("1:05");
    expect(offset(3_909_000)).toBe("1:05:09");
  });
});
