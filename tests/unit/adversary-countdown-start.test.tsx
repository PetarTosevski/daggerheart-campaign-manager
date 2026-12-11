/**
 * RD2 (dcm-bxp.78; user answers 2026-10-30): the Start buttons of an adversary feature's countdowns (one per label that
 * has a start; a per-PC one asks which PC first) and the GM's "End this countdown?" (Keep / End), on the Encounter tab
 * and as a Combat Map queue card. Server rules: tests/convex/adversary-countdowns.test.ts.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CountdownStart, InstanceCountdownAsks, perPcCountdown, startableLabels } from "@/components/adversaries/tracker/countdowns";
import { queueItems } from "@/components/combat-map/hud/queue/model";

import type { Id } from "../../convex/_generated/dataModel";

const functionName = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);

const state = vi.hoisted(() => ({
  queries: {} as Record<string, unknown>,
  calls: [] as { name: string; args: Record<string, unknown> }[],
}));

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : state.queries[functionName(ref)]),
  useMutation: (ref: unknown) => {
    const name = functionName(ref);
    const run = async (args: Record<string, unknown>) => {
      state.calls.push({ name, args });
      return name.endsWith("startCountdown") ? { countdownId: "cd1", name: "Empress: Accursed Caress - Mira", startingValue: 5, armed: false } : null;
    };
    return Object.assign(run, { withOptimisticUpdate: () => run });
  },
}));

afterEach(() => {
  cleanup();
  state.calls.length = 0;
  for (const k of Object.keys(state.queries)) delete state.queries[k];
});

const CAMPAIGN = "c1" as Id<"campaigns">;
const EMPRESS = {
  name: "Accursed Caress",
  text: "When the Empress makes a successful standard attack against a PC, you can spend a Fear to activate a Doom Countdown (1d6+1) for that PC. It ticks down when a PC rolls with Fear.",
};
const FLICKERFLY = { name: "Hallucinatory Breath", text: "When the Flickerfly takes damage for the first time, activate the countdown.", countdown: "Countdown (Loop 1d6)" };
const PARTY = [
  { _id: "pc1", corrupt: false, sheet: { name: "Mira" } },
  { _id: "pc2", corrupt: false, sheet: { name: "Oriel" } },
];

describe("startableLabels / perPcCountdown", () => {
  it("lists the labels with a start: loop, decreasing, dice with a bonus, a custom block's number; not a bare Countdown", () => {
    expect(startableLabels(FLICKERFLY)).toEqual(["Countdown (Loop 1d6)"]);
    expect(startableLabels({ text: "", countdown: "Countdown (Decreasing 8)" })).toEqual(["Countdown (Decreasing 8)"]);
    expect(startableLabels(EMPRESS)).toEqual(["Doom Countdown (1d6+1)"]);
    expect(startableLabels({ text: "", countdown: 4 })).toEqual(["Countdown (4)"]);
    expect(startableLabels({ text: "activate a countdown with a value equal to the number of PCs.", countdown: "Countdown" })).toEqual([]);
  });

  it("a countdown started for that PC is per-PC", () => {
    expect(perPcCountdown(EMPRESS.text)).toBe(true);
    expect(perPcCountdown(FLICKERFLY.text)).toBe(false);
  });
});

describe("CountdownStart", () => {
  it("a per-PC countdown starts for the picked PC (the hit target first)", async () => {
    state.queries["charactersReads:listByCampaign"] = PARTY;
    render(<CountdownStart campaignId={CAMPAIGN} instanceId="i1" feature={EMPRESS} defaultPc="pc1" buttonClass="b" />);
    expect((screen.getByLabelText("Accursed Caress: for which PC") as HTMLSelectElement).value).toBe("pc1");
    fireEvent.click(screen.getByRole("button", { name: "Start Doom Countdown (1d6+1)" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Started Empress: Accursed Caress - Mira at 5");
    expect(state.calls).toEqual([
      { name: "adversaryActions:startCountdown", args: expect.objectContaining({ campaignId: CAMPAIGN, instanceId: "i1", feature: "Accursed Caress", label: "Doom Countdown (1d6+1)", characterId: "pc1" }) },
    ]);
  });

  it("a per-PC countdown with no PC picked cannot start", () => {
    state.queries["charactersReads:listByCampaign"] = PARTY;
    render(<CountdownStart campaignId={CAMPAIGN} instanceId="i1" feature={EMPRESS} buttonClass="b" />);
    expect(screen.getByRole("button", { name: "Start Doom Countdown (1d6+1)" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Accursed Caress: for which PC"), { target: { value: "pc2" } });
    expect(screen.getByRole("button", { name: "Start Doom Countdown (1d6+1)" })).toBeEnabled();
  });

  it("a countdown for no one has no PC pick and sends its label", () => {
    render(<CountdownStart campaignId={CAMPAIGN} instanceId="i1" feature={FLICKERFLY} buttonClass="b" />);
    expect(screen.queryByLabelText("Hallucinatory Breath: for which PC")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start Countdown (Loop 1d6)" }));
    expect(state.calls[0]?.args).toMatchObject({ feature: "Hallucinatory Breath", label: "Countdown (Loop 1d6)" });
    expect(state.calls[0]?.args).not.toHaveProperty("characterId");
  });

  it("with only the feature's name (a queue prompt) one Start for its first countdown, the PC optional", () => {
    state.queries["charactersReads:listByCampaign"] = PARTY;
    render(<CountdownStart campaignId={CAMPAIGN} instanceId="i1" feature={{ name: "Accursed Caress" }} buttonClass="b" />);
    expect(screen.getByRole("button", { name: "Start countdown" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Start countdown" }));
    expect(state.calls[0]?.args).not.toHaveProperty("label");
  });
});

describe("End this countdown?", () => {
  it("lists each ask; End and Keep answer it", () => {
    state.queries["adversaryActions:instanceCountdownAsks"] = [{ countdownId: "cd1", name: "Flickerfly: Hallucinatory Breath", reason: "defeated" }];
    render(<InstanceCountdownAsks campaignId={CAMPAIGN} buttonClass={() => "b"} />);
    expect(screen.getByRole("group", { name: "End Flickerfly: Hallucinatory Breath?" })).toHaveTextContent("Flickerfly was defeated.");
    fireEvent.click(screen.getByRole("button", { name: "End" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(state.calls.map((c) => [c.name, c.args.countdownId, c.args.end])).toEqual([
      ["adversaryActions:answerInstanceCountdown", "cd1", true],
      ["adversaryActions:answerInstanceCountdown", "cd1", false],
    ]);
  });

  it("nothing shows without asks", () => {
    state.queries["adversaryActions:instanceCountdownAsks"] = [];
    const { container } = render(<InstanceCountdownAsks campaignId={CAMPAIGN} buttonClass={() => "b"} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("the Combat Map queue gets one card per ask, after the stored requests", () => {
    const items = queueItems({
      gmPrompts: [{ requestId: "r1", instanceId: "i1", instanceLabel: "Empress", feature: "Accursed Caress", prompt: "countdown", text: "Countdown Doom: start", createdAt: 5 }],
      countdownAsks: [{ countdownId: "cd1", name: "Empress: Accursed Caress - Mira", reason: "removed" }],
    });
    expect(items.map((i) => [i.kind, i.key])).toEqual([
      ["gmPrompt", "r1"],
      ["countdownAsk", "countdown:cd1"],
    ]);
  });
});
