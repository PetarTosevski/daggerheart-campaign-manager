/**
 * X1 Manual (bead dcm-jh6d.69; CB p.106): the GM's queue card that records the death move made at the table
 * (`GmDeathRecord`). Convex is mocked.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GmDeathRecord } from "@/components/combat-map/hud/queue/death-record";

import type { CharacterView } from "../../convex/characters";

const calls: Record<string, unknown>[] = [];
let state: unknown;
let answer: () => Promise<unknown> = async () => null;

vi.mock("convex/react", () => ({
  useQuery: () => state,
  useMutation: () => async (args: Record<string, unknown>) => {
    calls.push(args);
    return answer();
  },
}));

afterEach(() => {
  calls.length = 0;
  state = undefined;
});

const ASH = { _id: "ch-ash", sheet: { name: "Ash", level: 1 } } as unknown as CharacterView;
const record = () => screen.getByRole("button", { name: "Record the death move" });

describe("GmDeathRecord", () => {
  it("shows nothing while loading or when no move is the GM's to record", () => {
    const { container, rerender } = render(<GmDeathRecord character={ASH} />);
    expect(container).toBeEmptyDOMElement();
    state = { awaitingMove: true };
    rerender(<GmDeathRecord character={ASH} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("records the picked move for the character, then shows the outcome until Done", async () => {
    state = { gmRecord: true };
    answer = async () => ({ awaitingGm: false, hopeDie: null, fearDie: null, scarred: false, entryId: "log1" });
    const { rerender } = render(<GmDeathRecord character={ASH} />);
    expect(screen.getByText("Ash marked their last Hit Point")).toBeInTheDocument();
    expect(record()).toBeDisabled();
    const avoid = screen.getByRole("button", { name: "Avoid Death" });
    fireEvent.click(avoid);
    expect(avoid).toHaveAttribute("aria-pressed", "true");
    await act(async () => {
      fireEvent.click(record());
    });
    expect(calls).toEqual([{ characterId: "ch-ash", move: "avoidDeath", idempotencyKey: expect.any(String) }]);

    state = {};
    rerender(<GmDeathRecord character={ASH} />);
    expect(screen.getByRole("status")).not.toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByTestId("hud-death-record-outcome")).toBeNull();
  });

  it("keeps the card and shows the error when the server refuses", async () => {
    state = { gmRecord: true };
    answer = async () => {
      throw new Error("offline");
    };
    render(<GmDeathRecord character={ASH} />);
    fireEvent.click(screen.getByRole("button", { name: "Blaze of Glory" }));
    await act(async () => {
      fireEvent.click(record());
    });
    expect(screen.getByRole("alert")).not.toBeEmptyDOMElement();
    expect(screen.getByTestId("hud-death-record")).toBeInTheDocument();
  });
});
