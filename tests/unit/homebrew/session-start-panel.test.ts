// Plan homebrew HB22: the feature editor's effects panel says whether a use that triggers at the start of a session runs by
// itself or waits for the player; a feature without one shows nothing about it.
import { cleanup, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { FeatureEffectsPanel, sessionStartLines } from "@/components/homebrew/features/effects";
import { featureEffect } from "@/lib/srd/feature-effects";

const LUCK = "ancestry:halfling:luckbringer";
const activation = { kind: "auto", trigger: { kind: "timing", at: "sessionStart" } };
const clear = { kind: "clear", to: "selfAndAllies", track: "stress", amount: { kind: "fixed", value: 1 } };
const panel = (uses: readonly object[]) =>
  render(
    createElement(FeatureEffectsPanel, {
      text: JSON.stringify({ ...featureEffect(LUCK)!, uses }),
      featureId: LUCK,
      builtIn: "Luckbringer",
      replacing: true,
      readOnly: true,
      busy: false,
      onSave: async () => true,
    }),
  );

afterEach(cleanup);

describe("the effects panel and session-start uses", () => {
  it("says which run by themselves and which wait, and names the House rule", () => {
    panel([
      { id: "main", name: "Dawn", activation, steps: [clear] },
      { id: "price", name: "Price", activation, costs: [{ kind: "hope", amount: { kind: "fixed", value: 1 } }], steps: [clear] },
    ]);
    const items = within(screen.getByRole("list", { name: "At the start of a session" })).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(["“Dawn” runs by itself when the GM starts a session.", "“Price” waits for the player: it has a cost."]);
    expect(screen.getByTestId("homebrew-session-start")).toHaveTextContent("Session-start effects on Manual");
  });

  it("shows nothing for other uses, and an effect that does not read is no crash", () => {
    panel([{ id: "main", name: "Dawn", activation: { kind: "action" }, steps: [clear] }]);
    expect(screen.queryByTestId("homebrew-session-start")).toBeNull();
    expect(sessionStartLines(null)).toEqual([]);
    expect(sessionStartLines({ uses: [{ activation }] })).toEqual([]);
  });
});
