import { beforeEach, expect, test } from "@jest/globals";
import { fireEvent, render, within, type RenderResult } from "@testing-library/react-native";
import { useState } from "react";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { bookEffect, effectsTextOf, linkEffects, type FeatureEffectEntry } from "../../../../../src/lib/adversaries/custom";
import { adversaryEffects } from "../../../../../src/lib/srd/adversary-effects";
import { AdversaryEffect } from "../../../src/features/homebrew/effect-editor";

// Plan homebrew PH2: the effect of one adversary feature, held by the block's editor (tracer PH3 mounts it per feature).

beforeEach(() => {
  resetMotionTest();
});

const BEAR = JSON.stringify(adversaryEffects("bear"));
const FEATURES = adversaryEffects("bear").map(({ feature }) => ({ name: feature }));
const BITE = FEATURES.findIndex(({ name }) => name === "Bite");

/** The block's editor as PH3 will be: it links effects to features and shows the text it would save. */
function Block({ report, effects = BEAR }: { report: (text: string | undefined) => void; effects?: string }) {
  const [links, setLinks] = useState(() => linkEffects(FEATURES, effects) ?? []);
  function change(entry: FeatureEffectEntry | null) {
    const rest = links.filter(({ feature }) => feature !== BITE);
    const next = entry === null ? rest : links.length === rest.length ? [...rest, { feature: BITE, entry }] : links.map((link) => (link.feature === BITE ? { ...link, entry } : link));
    setLinks(next);
    report(effectsTextOf(next, FEATURES));
  }
  return <AdversaryEffect adversaryId="bear" book={bookEffect("bear", "Bite")} entry={links.find(({ feature }) => feature === BITE)?.entry} feature="Bite" onChange={change} />;
}

const forms = (screen: RenderResult) => within(screen.getByTestId("effect-forms"));

async function press(screen: RenderResult, ...names: (string | RegExp)[]) {
  for (const name of names) await fireEvent.press(forms(screen).getByRole("button", { name }));
}

type Entry = { feature: string; uses: { steps: Record<string, unknown>[] }[] };
const biteOf = (text: string | undefined) => (JSON.parse(text ?? "[]") as Entry[]).find(({ feature }) => feature === "Bite");

test("an on-hit condition is edited with the adversary forms; the block's other effects do not move", async () => {
  let text: string | undefined = BEAR;
  const screen = await render(<Block report={(next) => (text = next)} />);
  await fireEvent.press(screen.getByRole("button", { name: "Edit the effect of Bite" }));
  expect(forms(screen).getByRole("header", { name: "Effect of Bite" })).toBeTruthy();
  // The ids the block sets are not shown, and starting points are card uses.
  expect(forms(screen).queryByLabelText("Adversary id")).toBeNull();
  expect(forms(screen).queryByRole("button", { name: "Add a starting use" })).toBeNull();
  await press(screen, /^Use 1/, /^Step 2/);
  expect(forms(screen).getByText("Use 1, step 2")).toBeTruthy();
  await fireEvent.press(forms(screen).getByRole("radio", { name: "Vulnerable" }));
  const before = biteOf(BEAR);
  expect(biteOf(text)?.uses[0].steps[1]).toEqual({ ...before?.uses[0].steps[1], condition: { kind: "standard", condition: "vulnerable" } });
  expect((JSON.parse(text ?? "[]") as Entry[]).filter(({ feature }) => feature !== "Bite")).toEqual((JSON.parse(BEAR) as Entry[]).filter(({ feature }) => feature !== "Bite"));

  await press(screen, "Back to Use 1: main", "Add a step to Steps");
  await fireEvent.changeText(forms(screen).getByLabelText("Search"), "summon");
  await press(screen, "Summon");
  await fireEvent.changeText(forms(screen).getByLabelText("Label"), "Cubs");
  await press(screen, "Back to Effect of Bite, the whole effect", /^Try it/, "Run it");
  expect(forms(screen).getByText("Left to the GM and the table")).toBeTruthy();
  expect(forms(screen).getByText("Summons 1 Cubs")).toBeTruthy();
});

test("a wrong value is named without the list's own index, and opens its step", async () => {
  const screen = await render(<Block report={() => undefined} />);
  await fireEvent.press(screen.getByRole("button", { name: "Edit the effect of Bite" }));
  await press(screen, /^Use 1/, /^Step 1/);
  await fireEvent.changeText(forms(screen).getByLabelText("Roll, Dice, Plus, Value"), "500");
  await press(screen, "Back to Use 1: main", "Back to Effect of Bite", "Done with the effect");
  await fireEvent.press(screen.getByRole("button", { name: /^Use 1, step 1 \(/ }));
  expect(forms(screen).getByRole("header", { name: "Step 1" })).toBeTruthy();
});

test("a feature without an effect gets an empty one or the book's; removing it takes it from the block", async () => {
  let text: string | undefined;
  const screen = await render(<Block effects="[]" report={(next) => (text = next)} />);
  await fireEvent.press(screen.getByRole("button", { name: "Use the book’s effect for Bite" }));
  expect(biteOf(text)).toEqual(biteOf(BEAR));
  await fireEvent.press(screen.getByRole("button", { name: "Remove the effect of Bite" }));
  expect(text).toBeUndefined();
  await fireEvent.press(screen.getByRole("button", { name: "Add an effect to Bite" }));
  expect(JSON.parse(text ?? "[]")).toEqual([{ adversaryId: "bear", feature: "Bite", uses: [] }]);
  await press(screen, "Add a use to Uses");
  expect(biteOf(text)?.uses).toHaveLength(1);
});
