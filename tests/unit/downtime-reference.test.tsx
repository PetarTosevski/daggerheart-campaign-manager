// Downtime reference (bead dcm-bxp.40, user 2026-10-30): Make a Feast (Beast Feast), Keep Watch (Age of Umbra),
// Tribute (Warlock) and Halt lycanthropy (Andaluria, transformations on) quote the book with the page, only in that
// frame's campaigns / for characters who have the move.
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  campaign: { frameId: "beast-feast", options: { hopeAndFear: false, transformations: false } },
  sheet: { classId: "guardian", multiclass: undefined as { classId: string } | undefined },
}));

vi.mock("convex/react", () => ({ useQuery: () => undefined }));
vi.mock("@/components/party/rest", () => ({ RestPicker: () => null }));
vi.mock("@/app/(gm)/campaigns/[campaignId]/campaign-shell", () => ({ useCampaign: () => state.campaign }));
vi.mock("@/app/(gm)/campaigns/[campaignId]/party/[characterId]/sheet-context", () => ({
  useSheet: () => ({ sheet: state.sheet, slot: { campaignId: "k1", character: { _id: "c1" } } }),
}));

const { DowntimeBox, RestReference } = await import("@/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/downtime");

const ENTRIES = ["Make a Feast:", "Keep Watch:", "Tribute:", "Halt lycanthropy:"];
const shown = () => ENTRIES.filter((name) => screen.queryByText(name) !== null);

describe("Downtime reference: frame and class moves", () => {
  beforeEach(() => {
    state.campaign = { frameId: "beast-feast", options: { hopeAndFear: false, transformations: false } };
    state.sheet = { classId: "guardian", multiclass: undefined };
  });

  it("quotes the four moves with their pages and highlights a pick on either rest", () => {
    render(<RestReference extra={["makeAFeast", "keepWatch", "tribute", "haltLycanthropy"]} picked={{ kind: "short", moves: ["tribute"] }} />);
    expect(shown()).toEqual(ENTRIES);
    expect(screen.getByText("SHORT OR LONG REST")).toBeInTheDocument();
    expect(screen.getByText(/the PCs can contribute any ingredients they’re carrying.*\(CB 278\)$/)).toBeInTheDocument();
    expect(screen.getByText(/you roll your Hope Die and choose whether to replace their roll with yours.*\(CB 289\)$/)).toBeInTheDocument();
    expect(screen.getByText(/show tribute to your patron\. Describe how and gain Favor equal to your Spellcast trait\. \(HF 14\)$/)).toBeInTheDocument();
    expect(screen.getByText(/without using a downtime move to halt their lycanthropy’s progression.*\(HF 153\)$/)).toBeInTheDocument();
    expect(screen.getByText("Tribute:").closest(".dt-entry")).toHaveClass("dt-picked");
    expect(screen.getByText("Keep Watch:").closest(".dt-entry")).not.toHaveClass("dt-picked");
  });

  it("shows no extra block without extra moves", () => {
    render(<RestReference />);
    expect(shown()).toEqual([]);
    expect(screen.queryByText("SHORT OR LONG REST")).toBeNull();
  });

  it("Beast Feast campaigns list Make a Feast only", () => {
    render(<DowntimeBox />);
    expect(shown()).toEqual(["Make a Feast:"]);
  });

  it("Age of Umbra campaigns list Keep Watch only", () => {
    state.campaign = { frameId: "age-of-umbra", options: { hopeAndFear: false, transformations: false } };
    render(<DowntimeBox />);
    expect(shown()).toEqual(["Keep Watch:"]);
  });

  it("Andaluria lists Halt lycanthropy only with transformations on", () => {
    state.campaign = { frameId: "dark-heart-of-andaluria", options: { hopeAndFear: true, transformations: false } };
    const view = render(<DowntimeBox />);
    expect(shown()).toEqual([]);
    view.unmount();
    state.campaign = { frameId: "dark-heart-of-andaluria", options: { hopeAndFear: true, transformations: true } };
    render(<DowntimeBox />);
    expect(shown()).toEqual(["Halt lycanthropy:"]);
  });

  it("Tribute is listed for a Warlock (class or multiclass) while Hope & Fear content is on", () => {
    state.campaign = { frameId: "witherwild", options: { hopeAndFear: true, transformations: false } };
    state.sheet = { classId: "warlock", multiclass: undefined };
    const view = render(<DowntimeBox />);
    expect(shown()).toEqual(["Tribute:"]);
    view.unmount();
    state.sheet = { classId: "guardian", multiclass: { classId: "warlock" } };
    const multi = render(<DowntimeBox />);
    expect(shown()).toEqual(["Tribute:"]);
    multi.unmount();
    state.campaign = { frameId: "witherwild", options: { hopeAndFear: false, transformations: false } };
    render(<DowntimeBox />);
    expect(shown()).toEqual([]);
  });
});
