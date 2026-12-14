// Plan homebrew, tracer HB14: the effect editor, part 2 (src/components/homebrew/effect-editor). A use's form sits in
// sections; dice sit on one row; triggers and the other named parts carry plain help; "only when" conditions are added,
// reordered and removed; a new effect or use starts from a starting point; a feature uses the same panel; the test run
// says what the engine would do and what stays with the GM. docs/tasks/TASK-HB14.md.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { EffectsPanel } from "@/components/homebrew/effect-editor";
import { newEffect } from "@/lib/homebrew/editor/starters";
import { CARD_EFFECTS } from "@/lib/srd/card-effects";
import { FEATURE_EFFECTS } from "@/lib/srd/feature-effects";

const textOf = (id: string) => JSON.stringify(CARD_EFFECTS.get(id));

function renderPanel(id = "vicious-entangle", over: Partial<Parameters<typeof EffectsPanel>[0]> = {}) {
  const onSave = vi.fn(async (text: string) => text.length > 0);
  render(<EffectsPanel text={textOf(id)} cardId={id} readOnly={false} busy={false} onSave={onSave} {...over} />);
  return { onSave, panel: screen.getByTestId("homebrew-effect-editor") };
}

const lastSaved = (onSave: { mock: { calls: [string][] } }) => JSON.parse(onSave.mock.calls.at(-1)?.[0] ?? "{}") as { uses: Record<string, unknown>[] };

describe("the effect editor, part 2", { timeout: 60_000 }, () => {
  it("lays a use out in sections and dice on one row", () => {
    renderPanel();
    const use = screen.getByTestId("hb-fx-item-uses[0]");
    for (const title of ["Name", "When it can be used", "Who it targets", "The roll", "What happens"]) expect(within(use).getByRole("region", { name: title })).toBeInTheDocument();
    const step = screen.getByTestId("hb-fx-item-uses[0].steps[0]");
    const count = within(step).getByRole("group", { name: "Count" });
    expect(within(count).getByRole("combobox", { name: "Count" })).toHaveDisplayValue("Fixed");
    fireEvent.change(within(count).getByRole("spinbutton", { name: "Value" }), { target: { value: "2" } });
    expect(step).toHaveTextContent("Deal 2d8+1 physical damage");
  });

  it("shows a trigger with plain help and edits it", () => {
    renderPanel("i-am-your-shield");
    const use = screen.getByTestId("hb-fx-item-uses[0]");
    const when = within(use).getByRole("region", { name: "When it can be used" });
    expect(when).toHaveTextContent("What sets it off");
    const trigger = within(when).getByRole("group", { name: "Trigger" });
    fireEvent.change(within(trigger).getByRole("combobox", { name: "Trigger: kind" }), { target: { value: "kind:whenAttacked" } });
    expect(within(trigger).getByRole("combobox", { name: "Stage" })).toBeInTheDocument();
  });

  it("adds, reorders and removes the conditions a step runs on", () => {
    const { onSave } = renderPanel();
    const step = screen.getByTestId("hb-fx-item-uses[0].steps[0]");
    const gates = within(step).getByRole("group", { name: "Only when" });
    fireEvent.change(within(gates).getByRole("combobox", { name: "New condition" }), { target: { value: 'lit:"withHope"' } });
    fireEvent.click(within(gates).getByRole("button", { name: "Add condition" }));
    expect(step).toHaveTextContent("on a hit and with Hope");
    fireEvent.click(within(gates).getByLabelText("Move Use 1, step 1, condition 2 up"));
    expect(step).toHaveTextContent("with Hope and on a hit");
    fireEvent.click(within(gates).getByLabelText("Remove Use 1, step 1, condition 2"));
    fireEvent.click(screen.getByText("Save effects"));
    expect(lastSaved(onSave).uses[0].steps).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "damage", when: ["withHope"] })]));
  });

  it("starts a new effect from a starting point, and adds another use from one", () => {
    const { onSave } = renderPanel("x", { text: undefined, cardId: "hb-storm" });
    fireEvent.change(screen.getByRole("combobox", { name: "Start from" }), { target: { value: "heal" } });
    expect(screen.getByText(/clears a Hit Point/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Add effects"));
    expect(screen.getByText("Use 1: Heal")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Start from" }), { target: { value: "passive" } });
    fireEvent.click(screen.getByText("Add starting use"));
    fireEvent.click(screen.getByText("Save effects"));
    const saved = lastSaved(onSave);
    expect(saved).toMatchObject({ cardId: "hb-storm" });
    expect(saved.uses.map((u) => u.id)).toEqual(["heal", "passive"]);
  });

  it("edits a feature through the same panel", () => {
    const entry = FEATURE_EFFECTS.get("class:bard:rally");
    if (!entry) throw new Error("no Rally");
    const head = { featureId: "class:bard:homebrew:chant", source: "class", owner: "bard" } as const;
    const { onSave } = renderPanel("x", { text: JSON.stringify(entry), kind: "feature", hide: ["featureId", "source", "owner", "card"], newDraft: (s) => newEffect(head, s) });
    const panel = screen.getByTestId("homebrew-effect-editor");
    expect(panel).toHaveTextContent("Use 1: Rally");
    expect(within(panel).queryByRole("textbox", { name: "Feature id" })).toBeNull();
    fireEvent.click(screen.getByText("Add starting use"));
    fireEvent.click(screen.getByText("Save effects"));
    expect(lastSaved(onSave)).toMatchObject({ featureId: "class:bard:rally", source: "class", uses: expect.arrayContaining([expect.objectContaining({ id: "attack" })]) });
  });

  it("test-runs the draft with sample dice and says what stays with the GM", async () => {
    renderPanel("book-of-ava");
    const run = screen.getByTestId("homebrew-effect-test-run");
    fireEvent.click(within(run).getByRole("button", { name: "Test run" }));
    const power = await within(run).findByTestId("hb-fx-run-power-push", {}, { timeout: 20_000 });
    expect(power).toHaveTextContent(/Rolls 13 \(Hope 6, Fear 5\): a success with Hope/);
    expect(within(run).getByTestId("hb-fx-run-ice-spike-summon")).toHaveTextContent("Left to the GM and the table:A large ice spike appears within Far range.");

    fireEvent.change(within(run).getByRole("textbox", { name: /Sample dice/ }), { target: { value: "1, 2" } });
    fireEvent.click(within(run).getByRole("button", { name: "Test run" }));
    await vi.waitFor(() => expect(within(run).getByTestId("hb-fx-run-power-push")).toHaveTextContent(/a failure with Fear/), { timeout: 20_000 });

    fireEvent.change(within(run).getByRole("textbox", { name: /Sample dice/ }), { target: { value: "0" } });
    expect(within(run).getByRole("button", { name: "Test run" })).toBeDisabled();
    expect(run).toHaveTextContent("Die values are whole numbers from 1 to 20");
  });
});
