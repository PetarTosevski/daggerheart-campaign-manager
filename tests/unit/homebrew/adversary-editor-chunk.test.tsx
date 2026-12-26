// Plan homebrew HB16: the effect forms load on the click that opens them. A failed load says so with "Try again", and the
// retry asks for the chunk again (SW3's rule: no next/dynamic or React.lazy for something with a retry).
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";

import { EffectsField, useEffectForms } from "@/components/homebrew/adversaries/effects-field";

const chunk = vi.hoisted(() => ({ requests: 0 }));

vi.doMock("@/components/homebrew/adversaries/feature-effects", () => {
  chunk.requests += 1;
  if (chunk.requests <= 2) throw new Error("Failed to load chunk");
  return { FeatureEffectsPanel: () => <p>The forms</p> };
});

function Host() {
  const forms = useEffectForms();
  const [open, setOpen] = useState(false);
  return <EffectsField feature="Bite" entry={{ feature: "Bite", uses: [] }} book={undefined} open={open} onOpen={setOpen} onChange={() => {}} forms={forms} />;
}

it("shows an error, and Try again asks for the chunk again until the forms open", async () => {
  render(<Host />);
  expect(chunk.requests).toBe(0);
  fireEvent.click(screen.getByRole("button", { name: "Edit effect" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("The effect editor failed to load.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(chunk.requests).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("The forms")).toBeInTheDocument();
  expect(chunk.requests).toBe(3);
});
