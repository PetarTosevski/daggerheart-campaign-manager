// Plan homebrew HB16: the custom adversary editor with homebrew on. A copy says whether it replaces its original; each
// feature's effect is edited with it (forms loaded on the click, with an error and a working "Try again"), follows a
// rename, goes with a removed feature, and is saved in the same write as the features, with the block's version; a broken
// effect or dice text is refused in words before anything is sent. Also the block's homebrew controls and the library's
// entry. Convex is mocked. docs/tasks/TASK-HB16.md.
import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CustomEditor, type EditorTarget } from "@/components/adversaries/custom/editor";
import { AdversaryEditor, CopyAdversary } from "@/components/homebrew/adversaries";
import { HomebrewControls } from "@/components/homebrew/adversaries/controls";
import type { CampaignBlock } from "@/components/homebrew/adversaries/use-campaign-adversaries";
import { fromSrd, validateCustom } from "@/lib/adversaries/custom";
import { ADVERSARIES } from "@/lib/srd/adversaries";

import type { Id } from "../../../convex/_generated/dataModel";

const state = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, calls: [] as { name: string; args: Record<string, unknown> }[], failures: 0 }));

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : state.answers[getFunctionName(ref)]),
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => async (args: Record<string, unknown>) => {
    state.calls.push({ name: getFunctionName(ref), args });
    return { customId: "new1", version: 2 };
  },
}));

// Saving changed effects loads the validator first: slow on a busy machine.
configure({ asyncUtilTimeout: 30_000 });

const campaignId = "k1" as Id<"campaigns">;
const { basedOn, ...BEAR } = fromSrd(ADVERSARIES.find((a) => a.id === "bear")!);
const NAMES = BEAR.features.map((f) => f.name);
const ROW = { ...validateCustom(BEAR), _id: "c1", _creationTime: 1, campaignId, basedOn, key: "bear", mode: "beside", schemaVersion: 1, version: 4, createdAt: 1, updatedAt: 1 } as unknown as CampaignBlock;

beforeEach(() => {
  state.answers = { "homebrew:library": { enabled: true, entries: [] } };
  state.calls = [];
  HTMLElement.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

const NEW: EditorTarget = { mode: "new", initial: BEAR, basedOn };
const EDIT: EditorTarget = { mode: "edit", customId: "c1" as Id<"customAdversaries">, initial: validateCustom(BEAR), basedOn, version: 4 };
const open = (target: EditorTarget) => render(<CustomEditor campaignId={campaignId} target={target} onClose={() => {}} />);
const feature = (i: number) => screen.getByRole("group", { name: `Feature ${i + 1}` });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save adversary" }));
const effectsOf = (text: unknown) => (JSON.parse(text as string) as { feature: string }[]).map((e) => e.feature);

describe("the adversary editor with homebrew on", () => {
  it("a copy can replace its original, and is created with its effects", async () => {
    open(NEW);
    expect(screen.getByRole("button", { name: "Sits beside Bear" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Replaces Bear" }));
    save();
    await waitFor(() => expect(state.calls).toHaveLength(1));
    const { name, args } = state.calls[0]!;
    expect(name).toBe("customAdversaries:create");
    expect(args).toMatchObject({ basedOn: "bear", mode: "replace" });
    expect((args.adversary as { effects: string }).effects === BEAR.effects).toBe(true);
  });

  it("with homebrew off there is no choice, no effect, and no mode is sent", async () => {
    state.answers = { "homebrew:library": { enabled: false, entries: [] } };
    open(NEW);
    expect(screen.queryByRole("button", { name: "Replaces Bear" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit effect" })).toBeNull();
    save();
    await waitFor(() => expect(state.calls).toHaveLength(1));
    expect(state.calls[0]!.args).not.toHaveProperty("mode");
  });

  it("a renamed feature keeps its effect and a removed one takes it along, in one write that names the version", async () => {
    open(EDIT);
    fireEvent.change(within(feature(0)).getByLabelText("Feature name"), { target: { value: "Old Scars" } });
    fireEvent.click(within(feature(1)).getByRole("button", { name: "Remove feature" }));
    save();
    await waitFor(() => expect(state.calls).toHaveLength(1));
    const { name, args } = state.calls[0]!;
    expect(name).toBe("customAdversaries:update");
    expect(args).toMatchObject({ customId: "c1", version: 4 });
    const patch = args.patch as { features: { name: string }[]; effects: string };
    expect(Object.keys(patch).sort()).toEqual(["effects", "features"]);
    const expected = ["Old Scars", ...NAMES.slice(2)];
    expect(patch.features.map((f) => f.name)).toEqual(expected);
    expect(effectsOf(patch.effects)).toEqual(effectsOf(BEAR.effects).flatMap((n) => (n === NAMES[1] ? [] : [n === NAMES[0] ? "Old Scars" : n])));
  });

  it("opens an effect's forms, adds a use from nothing and refuses to save a broken one in words", async () => {
    open(EDIT);
    fireEvent.click(screen.getByRole("button", { name: "+ Add feature" }));
    const added = feature(NAMES.length);
    fireEvent.change(within(added).getByLabelText("Feature name"), { target: { value: "Roar" } });
    fireEvent.click(within(added).getByRole("button", { name: "Add an effect" }));
    const forms = await within(added).findByTestId("adversary-feature-effects", {}, { timeout: 30_000 });
    fireEvent.click(within(forms).getByRole("button", { name: "Add use" }));
    // An adversary's use starts with its activation, and its step list offers the adversary-only steps.
    const steps = within(forms).getByRole("combobox", { name: "New step" });
    for (const label of ["Summon", "Countdown", "Spotlight"]) expect(within(steps).getByRole("option", { name: label })).toBeInTheDocument();
    fireEvent.change(within(forms).getByLabelText("Id"), { target: { value: "" } });
    fireEvent.change(steps, { target: { value: within(steps).getByRole<HTMLOptionElement>("option", { name: "Summon" }).value } });
    fireEvent.click(within(forms).getByRole("button", { name: "Add step" }));
    // 500 dice are past the validator's limit.
    const countOf = within(forms).getAllByRole("spinbutton");
    fireEvent.change(countOf[0]!, { target: { value: "5000" } });
    expect(within(forms).getByTestId("adversary-feature-effect-issues")).toHaveTextContent("Use 1");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent(/^The effect of Roar: Use 1/);
    expect(state.calls).toHaveLength(0);

    fireEvent.click(within(added).getByRole("button", { name: "Remove effect" }));
    save();
    await waitFor(() => expect(state.calls).toHaveLength(1));
    // The effects did not change after all: only the features are sent.
    expect(Object.keys(state.calls[0]!.args.patch as object)).toEqual(["features"]);
  }, 60_000);

  it("gives back the book's effect to a feature of the same name", async () => {
    const effects = undefined;
    open({ ...EDIT, initial: { ...EDIT.initial, effects } });
    fireEvent.click(within(feature(0)).getByRole("button", { name: "Use the book’s effect" }));
    expect(within(feature(0)).getByRole("button", { name: "Edit effect" })).toBeInTheDocument();
    save();
    await waitFor(() => expect(state.calls).toHaveLength(1));
    expect(effectsOf((state.calls[0]!.args.patch as { effects: string }).effects)).toEqual([NAMES[0]]);
  });

  it("an effect without a feature is shown and can be given to one", async () => {
    // A rename on a screen that does not know effects left the first effect behind.
    const features = EDIT.initial.features.map((f, i) => (i === 0 ? { ...f, name: "Hulk" } : f));
    open({ ...EDIT, initial: { ...EDIT.initial, features } });
    const orphan = screen.getByRole("group", { name: `Effect of ${NAMES[0]}, no feature` });
    fireEvent.change(within(orphan).getByRole("combobox"), { target: { value: "0" } });
    expect(screen.queryByRole("group", { name: `Effect of ${NAMES[0]}, no feature` })).toBeNull();
    save();
    await waitFor(() => expect(state.calls).toHaveLength(1));
    expect(effectsOf((state.calls[0]!.args.patch as { effects: string }).effects)[0]).toBe("Hulk");
  });

  it("takes dice for the attack modifier and a label for a countdown, and refuses other text", async () => {
    open(EDIT);
    const modifier = screen.getByLabelText("Attack modifier");
    fireEvent.change(modifier, { target: { value: "500d6" } });
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent("dice such as +2d4");
    fireEvent.change(modifier, { target: { value: "2d4" } });
    fireEvent.change(within(feature(0)).getByLabelText("Countdown"), { target: { value: "Countdown (Loop 1d6)" } });
    save();
    await waitFor(() => expect(state.calls).toHaveLength(1));
    const patch = state.calls[0]!.args.patch as { attack: { modifier: unknown }; features: { countdown?: unknown }[] };
    expect([patch.attack.modifier, patch.features[0]!.countdown]).toEqual(["+2d4", "Countdown (Loop 1d6)"]);
  });
});

describe("a homebrew adversary's controls", () => {
  it("switches the mode, archives and restores with the version; a block made before homebrew becomes one", async () => {
    const { rerender } = render(<HomebrewControls row={ROW} on />);
    expect(screen.getByText("Homebrew, beside Bear")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Replace the original" }));
    await waitFor(() => expect(state.calls.at(-1)).toEqual({ name: "customAdversaries:setMode", args: { campaignId, customId: "c1", version: 4, mode: "replace" } }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Archive" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(state.calls.at(-1)?.name).toBe("customAdversaries:archive"));

    rerender(<HomebrewControls row={{ ...ROW, archivedAt: 5 }} on />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Restore" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(state.calls.at(-1)?.name).toBe("customAdversaries:restore"));

    rerender(<HomebrewControls row={{ ...ROW, mode: undefined, version: undefined }} on />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Make it homebrew" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Make it homebrew" }));
    await waitFor(() => expect(state.calls.at(-1)).toEqual({ name: "customAdversaries:makeHomebrew", args: { campaignId, customId: "c1" } }));

    // Switched off: a homebrew block says what it is, an old one shows nothing.
    rerender(<HomebrewControls row={ROW} on={false} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the library's adversary entry", () => {
  it("shows the block, marked Homebrew; the read-only view has no write", () => {
    state.answers["customAdversaries:list"] = [ROW];
    const { rerender } = render(<AdversaryEditor campaignId={campaignId} entryId="c1" readOnly={false} />);
    const entry = screen.getByTestId("homebrew-adversary-editor");
    expect(entry).toHaveTextContent("Version 4");
    expect(within(entry).getByRole("article", { name: "Bear stat block" })).toHaveTextContent("Homebrew");
    expect(within(entry).getByRole("button", { name: "Edit Bear" })).toBeInTheDocument();
    rerender(<AdversaryEditor campaignId={campaignId} entryId="c1" readOnly />);
    expect(within(entry).queryByRole("button")).toBeNull();
    rerender(<AdversaryEditor campaignId={campaignId} entryId="gone" readOnly />);
    expect(screen.getByText("This adversary is no longer in the campaign.")).toBeInTheDocument();
  });

  it("copies an SRD adversary through the editor", async () => {
    state.answers["campaigns:get"] = { options: { hopeAndFear: false }, frameId: "witherwild" };
    const onCopied = vi.fn();
    render(<CopyAdversary campaignId={campaignId} onCopied={onCopied} />);
    fireEvent.change(screen.getByLabelText("Find an adversary"), { target: { value: "acid" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy Acid Burrower" }));
    expect(await screen.findByRole("button", { name: "Replaces Acid Burrower" }, { timeout: 30_000 })).toBeInTheDocument();
    save();
    await waitFor(() => expect(onCopied).toHaveBeenCalledWith("new1"));
  }, 60_000);
});
