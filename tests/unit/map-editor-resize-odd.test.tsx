/**
 * Map editor resize dialog (RB16, bead dcm-5rhs.30, answer E5): a centre-anchored change by an odd number of columns
 * or rows asks where the extra square goes (Left / Right, Above / Below), defaults to right / below, and Resize sends
 * the sides of the pick.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { CombatMapLayout } from "../../convex/combatMaps";

const perform = vi.fn((label: string, calls: readonly unknown[]) => (void label, void calls, Promise.resolve()));

vi.mock("@/components/combat-map/editor/area-tools", () => ({
  useAreaEdits: () => ({ walls: [], perform }),
}));

const { ResizeMap } = await import("@/components/combat-map/editor/resize-dialog");

beforeAll(() => {
  // jsdom has no showModal/close.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

beforeEach(() => perform.mockClear());

const layout = { _id: "map1", w: 30, h: 20, objects: [], areas: [], cells: [] } as unknown as CombatMapLayout;

function open() {
  render(<ResizeMap campaignId={"c1" as never} layout={layout} />);
  fireEvent.click(screen.getByTestId("combat-resize-open"));
  return screen.getByTestId("combat-resize-dialog");
}

function setSize(dialog: HTMLElement, w: number, h: number) {
  fireEvent.change(within(dialog).getByLabelText("Width"), { target: { value: String(w) } });
  fireEvent.change(within(dialog).getByLabelText("Height"), { target: { value: String(h) } });
}

const sentSides = () => (perform.mock.calls[0]?.[1] as { sides: unknown }[])[0]?.sides;

describe("resize dialog: odd centred change (E5)", () => {
  it("asks nothing for an even change", () => {
    const dialog = open();
    setSize(dialog, 36, 24);
    expect(within(dialog).queryByTestId("combat-resize-odd-x")).toBeNull();
    expect(within(dialog).queryByTestId("combat-resize-odd-y")).toBeNull();
  });

  it("offers both sides on each odd axis, defaulting to right / below, and applies the default", () => {
    const dialog = open();
    setSize(dialog, 35, 23);
    const x = within(dialog).getByTestId("combat-resize-odd-x");
    const y = within(dialog).getByTestId("combat-resize-odd-y");
    expect(within(x).getByLabelText("Left")).not.toBeChecked();
    expect(within(x).getByLabelText("Right")).toBeChecked();
    expect(within(y).getByLabelText("Above")).not.toBeChecked();
    expect(within(y).getByLabelText("Below")).toBeChecked();
    fireEvent.click(within(dialog).getByRole("button", { name: "Resize" }));
    expect(sentSides()).toEqual({ left: 2, top: 1, right: 3, bottom: 2 });
  });

  it("applies the picked sides", () => {
    const dialog = open();
    setSize(dialog, 35, 23);
    fireEvent.click(within(within(dialog).getByTestId("combat-resize-odd-x")).getByLabelText("Left"));
    fireEvent.click(within(within(dialog).getByTestId("combat-resize-odd-y")).getByLabelText("Above"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Resize" }));
    expect(sentSides()).toEqual({ left: 3, top: 2, right: 2, bottom: 1 });
  });

  it("asks only for the odd axis, and not with a corner anchor", () => {
    const dialog = open();
    setSize(dialog, 35, 24);
    expect(within(dialog).getByTestId("combat-resize-odd-x")).toBeInTheDocument();
    expect(within(dialog).queryByTestId("combat-resize-odd-y")).toBeNull();
    fireEvent.click(within(dialog).getByRole("radio", { name: "top left" }));
    expect(within(dialog).queryByTestId("combat-resize-odd-x")).toBeNull();
  });
});
