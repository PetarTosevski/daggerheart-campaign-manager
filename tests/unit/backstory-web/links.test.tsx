// Plan backstory-assistant BS3, outside the page: the "Need help planning a backstory?" link, the nav entry with the
// GM's count, the campaign switch and the owner's daily limit.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../convex/_generated/dataModel";
import type { CampaignSummary } from "../../../convex/campaigns";
import { TABLE_SETTING_DEFAULTS } from "@/lib/config/campaign-settings";

vi.mock("convex/react", async () => (await import("./fake-convex")).convexReact);
vi.mock("next/navigation", () => ({ usePathname: () => "/campaigns/c1/backstory", useParams: () => ({ campaignId: "c1" }) }));

const { fake, resetFake } = await import("./fake-convex");
const { BackstoryLink } = await import("@/components/backstory/link");
const { CampaignNav } = await import("@/components/app-bar/nav");
const { BackstoryCard } = await import("@/components/admin/lorekeeper/backstory-card");
const { LorekeeperSection, LORE_TEXT } = await import("@/components/config/sections/lorekeeper");

const CAMPAIGN = "c1" as Id<"campaigns">;

beforeEach(() => resetFake({ "features:mine": { backstory: true }, "backstoryFlags:count": 0 }));

describe("the link", () => {
  it("opens the page in a new tab, and goes with the feature", () => {
    const view = render(<BackstoryLink about="draft" />);
    const link = screen.getByRole("link", { name: /^Need help planning a backstory\?\s*\(opens in a new tab\)$/ });
    expect(link).toHaveAttribute("href", "/campaigns/c1/backstory?about=draft");
    expect(link).toHaveAttribute("target", "_blank");
    view.unmount();
    resetFake({ "features:mine": { backstory: false } });
    render(<BackstoryLink about="draft" />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("the nav entry", () => {
  const nav = (isGm: boolean) => render(<CampaignNav campaignId={CAMPAIGN} isGm={isGm} variant="header" />);

  it("counts the open clashes for a GM only", () => {
    fake.queries["backstoryFlags:count"] = 3;
    const gm = nav(true);
    expect(screen.getByRole("link", { name: /^The Weaver\s*\(3 to look at\)$/ })).toHaveAttribute("aria-current", "page");
    gm.unmount();
    fake.broken.add("backstoryFlags:count");
    nav(false);
    expect(screen.getByRole("link", { name: "The Weaver" })).toBeInTheDocument();
  });

  it("shows no zero, and 100 as 100+", () => {
    const none = nav(true);
    expect(screen.getByRole("link", { name: "The Weaver" })).toBeInTheDocument();
    none.unmount();
    fake.queries["backstoryFlags:count"] = 100;
    nav(true);
    expect(screen.getByText("100+")).toBeInTheDocument();
  });

  it("is hidden while the feature is off, and stays when the switch can't be read", () => {
    resetFake({ "features:mine": { backstory: false } });
    const off = nav(true);
    expect(screen.queryByRole("link", { name: /The Weaver/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Lorekeeper" })).toBeInTheDocument();
    off.unmount();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fake.broken.add("features:mine");
    nav(false);
    expect(screen.getByRole("link", { name: "The Weaver" })).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});

describe("the campaign switch", () => {
  const section = () => render(<LorekeeperSection campaign={{ _id: CAMPAIGN, name: "Test", settings: { ...TABLE_SETTING_DEFAULTS } } as unknown as CampaignSummary} />);

  it("is on by default and writes its one field", async () => {
    section();
    const toggle = screen.getByRole("switch", { name: LORE_TEXT.backstory.label });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await act(async () => void fireEvent.click(toggle));
    expect(fake.calls).toEqual([{ name: "campaignSettings:set", args: { campaignId: "c1", change: { key: "backstorySecrets", value: false } } }]);
  });

  it("goes with the feature", () => {
    fake.queries["features:mine"] = { backstory: false };
    section();
    expect(screen.queryByRole("switch", { name: LORE_TEXT.backstory.label })).toBeNull();
  });
});

describe("the owner's daily limit", () => {
  it("saves a whole number from 1 to 500 and refuses others", async () => {
    fake.queries["adminBackstory:settings"] = { dailyMessages: 40, defaultDailyMessages: 40 };
    render(<BackstoryCard />);
    const input = screen.getByLabelText("Weaver messages per person per day");
    expect(input).toHaveValue("40");
    for (const bad of ["0", "501", "many", ""]) {
      fireEvent.change(input, { target: { value: bad } });
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Save" })));
      expect(screen.getByRole("alert")).toHaveTextContent("Give a whole number from 1 to 500.");
    }
    expect(fake.calls).toEqual([]);
    fireEvent.change(input, { target: { value: "60" } });
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(fake.calls).toEqual([{ name: "adminBackstory:setDailyLimit", args: { dailyMessages: 60 } }]);
    expect(input).toHaveValue("60");
    expect(screen.getByText("Saved.")).toBeInTheDocument();
  });
});
