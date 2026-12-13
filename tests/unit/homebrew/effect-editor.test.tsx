// Plan homebrew, tracer HB11: the effect editor's forms (src/components/homebrew/effect-editor). A card's uses and
// steps show as forms with one-line summaries (never JSON); a die, an amount and a nested step are edited in place;
// steps are added, duplicated, removed and reordered with buttons and with Alt+Arrow keys; a refused value keeps Save
// off and names what to fix; the read-only view has no controls to change anything. docs/tasks/TASK-HB11.md.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { EffectsPanel } from "@/components/homebrew/effect-editor";
import { CARD_EFFECTS } from "@/lib/srd/card-effects";

const textOf = (id: string) => JSON.stringify(CARD_EFFECTS.get(id));

function renderPanel(id = "vicious-entangle", over: Partial<Parameters<typeof EffectsPanel>[0]> = {}) {
  const onSave = vi.fn(async (text: string) => text.length > 0);
  render(<EffectsPanel text={textOf(id)} cardId={id} readOnly={false} busy={false} onSave={onSave} {...over} />);
  return { onSave, panel: screen.getByTestId("homebrew-effect-editor") };
}

const saved = (onSave: { mock: { calls: [string][] } }) => JSON.parse(onSave.mock.calls.at(-1)?.[0] ?? "{}") as { uses: { steps: Record<string, unknown>[] }[] };

// Whole cards render as forms in jsdom; a loaded machine needs more than the default 15 s.
describe("the effect editor", { timeout: 60_000 }, () => {
  it("shows uses and steps as forms with summaries, never as JSON", () => {
    const { panel } = renderPanel();
    expect(panel).toHaveTextContent("Use 1: Vicious Entangle");
    expect(panel).toHaveTextContent("Deal 1d8+1 physical damage to the targets, on a hit");
    expect(panel).toHaveTextContent("Restrained temporarily (the targets), on a hit");
    expect(panel).not.toHaveTextContent('"kind"');
    expect(within(panel).queryByRole("textbox", { name: /JSON/ })).toBeNull();
    expect(screen.getByText("Save effects")).toBeDisabled();
  });

  it("edits a die in place and saves the new text", () => {
    const { onSave } = renderPanel();
    const step = screen.getByTestId("hb-fx-item-uses[0].steps[0]");
    fireEvent.change(within(step).getByRole("combobox", { name: "Die" }), { target: { value: "lit:12" } });
    expect(step).toHaveTextContent("Deal 1d12+1 physical damage");
    fireEvent.click(screen.getByText("Save effects"));
    const roll = saved(onSave).uses[0].steps[0].roll as { dice: { sides: number } };
    expect(roll.dice.sides).toBe(12);
  });

  it("edits a nested step inside an optional add-on", () => {
    renderPanel();
    const nested = screen.getByTestId("hb-fx-item-uses[0].steps[2].steps[0]");
    fireEvent.change(within(nested).getByRole("combobox", { name: "Duration" }), { target: { value: 'lit:"scene"' } });
    expect(nested).toHaveTextContent("Restrained for the scene (picked creatures)");
  });

  it("adds, duplicates, removes and reorders steps with buttons and the keyboard", () => {
    const { onSave } = renderPanel();
    const steps = () => within(screen.getByTestId("hb-fx-item-uses[0]")).getAllByRole("list", { name: "Steps" })[0];
    const stepsBox = steps().parentElement as HTMLElement;
    fireEvent.change(within(stepsBox).getAllByRole("combobox", { name: "New step" }).at(-1) as HTMLElement, { target: { value: "kind:markStress" } });
    fireEvent.click(within(stepsBox).getAllByRole("button", { name: "Add step" }).at(-1) as HTMLElement);
    expect(within(steps()).getAllByRole("listitem").filter((li) => li.parentElement === steps())).toHaveLength(4);
    expect(screen.getByTestId("hb-fx-item-uses[0].steps[3]")).toHaveTextContent("Mark 1 Stress (you)");

    fireEvent.click(screen.getByLabelText("Move Use 1, step 4 up"));
    expect(screen.getByTestId("hb-fx-item-uses[0].steps[2]")).toHaveTextContent("Mark 1 Stress");
    fireEvent.keyDown(screen.getByLabelText("Move Use 1, step 3 up"), { key: "ArrowUp", altKey: true });
    expect(screen.getByTestId("hb-fx-item-uses[0].steps[1]")).toHaveTextContent("Mark 1 Stress");

    fireEvent.click(screen.getByLabelText("Duplicate Use 1, step 2"));
    expect(screen.getByTestId("hb-fx-item-uses[0].steps[2]")).toHaveTextContent("Mark 1 Stress");
    fireEvent.click(screen.getByLabelText("Remove Use 1, step 1"));
    fireEvent.click(screen.getByText("Save effects"));
    expect(saved(onSave).uses[0].steps.map((s) => s.kind)).toEqual(["markStress", "markStress", "condition", "optional"]);
  });

  it("adds and duplicates a use", () => {
    const { onSave } = renderPanel();
    fireEvent.click(screen.getByLabelText("Duplicate Use 1"));
    fireEvent.click(screen.getByText("Add use"));
    expect(screen.getByText("Use 3: New use")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Save effects"));
    expect(saved(onSave).uses.map((u) => (u as unknown as { id: string }).id)).toEqual(["main", "main-2", "use"]);
  });

  it("keeps Save off while a value is refused and says what to fix next to the field and above Save", () => {
    renderPanel();
    const step = screen.getByTestId("hb-fx-item-uses[0].steps[0]");
    const plus = within(step).getAllByRole("spinbutton", { name: "Value" })[1];
    fireEvent.change(plus, { target: { value: "500" } });
    expect(screen.getByText("Save effects")).toBeDisabled();
    expect(plus).toHaveAttribute("aria-invalid", "true");
    expect(step).toHaveTextContent("Must be a whole number from -100 to 100.");
    expect(screen.getByTestId("homebrew-effect-issues")).toHaveTextContent("Use 1 “Vicious Entangle”, step 1 (Deal 1d8+500 physical damage to the targets, on a hit), Roll, Dice, Plus, Value: Must be a whole number");
    fireEvent.click(screen.getByText("Discard changes"));
    expect(screen.queryByTestId("homebrew-effect-issues")).toBeNull();
  });

  it("opens nested saves, choices and checks", () => {
    renderPanel("death-grip");
    expect(screen.getAllByTestId("homebrew-effect-editor")[0]).toHaveTextContent(/Choose: /);
    cleanup();
    renderPanel("arcane-reflection");
    expect(screen.getByTestId("homebrew-effect-editor")).toHaveTextContent(/Roll .*d\d+ and check it/);
  });

  it("starts effects for a card without any", () => {
    const { onSave } = renderPanel("x", { text: undefined, cardId: "hb-storm" });
    fireEvent.click(screen.getByText("Add effects"));
    fireEvent.click(screen.getByText("Add use"));
    fireEvent.click(screen.getByText("Save effects"));
    expect(JSON.parse(onSave.mock.calls[0][0])).toEqual({ cardId: "hb-storm", uses: [{ id: "use", name: "New use", activation: { kind: "action" }, steps: [] }] });
  });

  it("shows the read-only view without anything to change", () => {
    renderPanel("vicious-entangle", { readOnly: true });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getAllByRole("combobox").every((c) => (c as HTMLSelectElement).disabled)).toBe(true);
  });
});
