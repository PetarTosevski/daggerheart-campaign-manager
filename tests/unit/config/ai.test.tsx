// Plan ai-switch (user 2027-01-02): the AI section of Campaign settings, and what goes from the website while the
// campaign keeps AI off: nav items, the Combat Map's pill, the sheet's link, the Scribe tab, Furnish, settings sections.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CampaignAiProvider } from "@/lib/campaign-ai";
import { AI_TEXT, WEAVER_TEXT } from "@/lib/config/ai-text";
import { TABLE_SETTING_DEFAULTS } from "@/lib/config/campaign-settings";

import type { Id } from "../../../convex/_generated/dataModel";
import type { CampaignSummary } from "../../../convex/campaigns";

const C1 = "c1" as Id<"campaigns">;
const calls: { name: string; args: unknown }[] = [];
let refuse: Error | null = null;
const results: Record<string, unknown> = {};
const functionName = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : results[functionName(ref)]),
  useMutation: (ref: unknown) => {
    const run = async (args: unknown) => {
      calls.push({ name: functionName(ref), args });
      if (refuse) throw refuse;
      return null;
    };
    return Object.assign(run, { withOptimisticUpdate: () => run });
  },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/campaigns/c1",
  useParams: () => ({ campaignId: "c1" }),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));
vi.mock("@convex-dev/auth/react", () => ({ useAuthActions: () => ({ signOut: () => Promise.resolve() }) }));

const { AiSection } = await import("@/components/config/sections/ai");
const { WeaverSection } = await import("@/components/config/sections/weaver");
const { AiOffNotice } = await import("@/components/config/ai-off");
const { sectionsFor } = await import("@/components/config/slots");
const { CampaignNav, CombatAppBarFrame, LOREKEEPER_PILL_LABEL } = await import("@/components/app-bar");
const { BackstoryLink } = await import("@/components/backstory/link");
const { FurnishSetting } = await import("@/components/combat-map/settings/furnish-setting");
const { journalTabsFor, parseTab } = await import("@/components/journal/slots");

const campaign = (aiEnabled: boolean) =>
  ({ _id: C1, name: "The Witherwild", role: "gm", settings: { ...TABLE_SETTING_DEFAULTS, aiEnabled } }) as unknown as CampaignSummary;
const inCampaign = (aiEnabled: boolean, children: ReactNode) => render(<CampaignAiProvider settings={{ aiEnabled }}>{children}</CampaignAiProvider>);

beforeEach(() => {
  calls.length = 0;
  refuse = null;
  for (const name of Object.keys(results)) delete results[name];
  Object.assign(results, { "features:mine": { backstory: true }, "lorekeeper:available": true, "combatMaps:list": [], "combatMapFurnish:settings": { scope: "objects" } });
  window.history.replaceState(null, "", "/campaigns/c1");
});

describe("Campaign settings: AI", () => {
  it("asks the user's question, lists what goes and what stays, and saves one field", async () => {
    render(<AiSection campaign={campaign(true)} />);
    expect(screen.getByText("We know not everyone is comfortable with AI in their games. Would you like it turned on or off?")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([...AI_TEXT.off]);
    expect(screen.getByText(AI_TEXT.stays)).toBeInTheDocument();
    const toggle = screen.getByRole("switch", { name: AI_TEXT.label });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await act(async () => void fireEvent.click(toggle));
    expect(calls).toEqual([{ name: "campaignSettings:set", args: { campaignId: C1, change: { key: "aiEnabled", value: false } } }]);
  });

  it("shows a refused save", async () => {
    refuse = new ConvexError({ code: "CAMPAIGN_ARCHIVED" });
    render(<AiSection campaign={campaign(false)} />);
    fireEvent.click(screen.getByRole("switch", { name: AI_TEXT.label }));
    await waitFor(() => expect(screen.getByText(/This campaign is archived/)).toBeInTheDocument());
  });

  it("drops the Lorekeeper's settings section while AI is off", () => {
    expect(sectionsFor(campaign(true).settings).map((s) => s.id)).toContain("lorekeeper");
    const off = sectionsFor(campaign(false).settings).map((s) => s.id);
    expect(off).toContain("ai");
    expect(off).not.toContain("lorekeeper");
    expect(off).not.toContain("weaver");
    expect(sectionsFor(campaign(true).settings, { weaver: false }).map((s) => s.id)).not.toContain("weaver");
  });
});

describe("Campaign settings: The Weaver", () => {
  const show = (settings: Partial<CampaignSummary["settings"]> = {}) => {
    results["backstory:appDailyLimit"] = 40;
    return render(<WeaverSection campaign={{ ...campaign(true), settings: { ...TABLE_SETTING_DEFAULTS, ...settings } } as CampaignSummary} />);
  };
  const box = () => screen.getByLabelText(WEAVER_TEXT.daily);
  const press = async (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
  const changes = () => calls.map((c) => (c.args as { change: unknown }).change);

  it("turns The Weaver off, and then shows only its switch", async () => {
    const on = show();
    await act(async () => void fireEvent.click(screen.getByRole("switch", { name: WEAVER_TEXT.enabled.label })));
    expect(changes()).toEqual([{ key: "backstoryEnabled", value: false }]);
    on.unmount();
    show({ backstoryEnabled: false });
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    expect(screen.queryByLabelText(WEAVER_TEXT.daily)).toBeNull();
  });

  it("starts at the app's limit, saves a whole number up to it and refuses others", async () => {
    show();
    expect(box()).toHaveValue("40");
    expect(screen.queryByRole("button", { name: WEAVER_TEXT.useApp })).toBeNull();
    for (const value of ["0", "41", "many", ""]) {
      fireEvent.change(box(), { target: { value } });
      await press(WEAVER_TEXT.save);
      expect(screen.getByRole("alert")).toHaveTextContent(WEAVER_TEXT.dailyBad(40));
    }
    expect(calls).toEqual([]);
    fireEvent.change(box(), { target: { value: "10" } });
    await press(WEAVER_TEXT.save);
    expect(changes()).toEqual([{ key: "backstoryDaily", value: 10 }]);
    expect(screen.getByText(WEAVER_TEXT.saved)).toBeInTheDocument();
  });

  it("goes back to the app's limit, and shows the app's when it is now the lower one", async () => {
    show({ backstoryDaily: 60 });
    expect(box()).toHaveValue("40");
    await press(WEAVER_TEXT.useApp);
    expect(changes()).toEqual([{ key: "backstoryDaily", value: null }]);
  });
});

describe("the website with AI off", () => {
  const links = () => within(screen.getByRole("navigation", { name: "Campaign sections" })).getAllByRole("link").map((a) => a.textContent);

  it("leaves the Lorekeeper and The Weaver out of the nav", () => {
    const on = inCampaign(true, <CampaignNav campaignId={C1} isGm variant="header" />);
    expect(links()).toEqual(expect.arrayContaining(["Lorekeeper", "The Weaver"]));
    on.unmount();
    inCampaign(false, <CampaignNav campaignId={C1} isGm variant="header" />);
    expect(links()).toContain("Journal");
    expect(links()).not.toContain("Lorekeeper");
    expect(links()).not.toContain("The Weaver");
  });

  it("with only The Weaver off, leaves the Lorekeeper in the nav and hides The Weaver and its link", () => {
    render(
      <CampaignAiProvider settings={{ aiEnabled: true, backstoryEnabled: false }}>
        <CampaignNav campaignId={C1} isGm variant="header" />
        <BackstoryLink about="draft" />
      </CampaignAiProvider>,
    );
    expect(links()).toContain("Lorekeeper");
    expect(links()).not.toContain("The Weaver");
    expect(screen.queryByRole("link", { name: /Need help planning/ })).toBeNull();
  });

  it("takes the Lorekeeper pill off the Combat Map's bar", () => {
    const bar = (
      <CombatAppBarFrame campaignId={C1} isGm={false} header={null} onPlayers={() => undefined}>
        <p>the page</p>
      </CombatAppBarFrame>
    );
    const on = inCampaign(true, bar);
    expect(screen.getByRole("button", { name: LOREKEEPER_PILL_LABEL })).toBeInTheDocument();
    on.unmount();
    inCampaign(false, bar);
    expect(screen.queryByRole("button", { name: LOREKEEPER_PILL_LABEL })).toBeNull();
    expect(screen.getByText("the page")).toBeInTheDocument();
  });

  it("hides the backstory link and the furnishing setting", () => {
    const parts = (
      <>
        <BackstoryLink about="draft" />
        <FurnishSetting campaignId={C1} />
      </>
    );
    const on = inCampaign(true, parts);
    expect(screen.getByRole("link")).toBeInTheDocument();
    expect(screen.getByTestId("combat-furnish-setting")).toBeInTheDocument();
    on.unmount();
    inCampaign(false, parts);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByTestId("combat-furnish-setting")).toBeNull();
  });

  it("drops The Scribe's tab, and its address opens Sessions", () => {
    expect(journalTabsFor(true, true)).toContain("overseer");
    expect(journalTabsFor(true, false)).toEqual(["sessions", "notes"]);
    expect(parseTab("overseer", true, false)).toBe("sessions");
  });

  it("tells a GM on an AI page where the switch is, and a player only that it is off", () => {
    const gm = render(<AiOffNotice title="The Lorekeeper" canChange />);
    fireEvent.click(screen.getByRole("button", { name: AI_TEXT.openSettings }));
    expect(window.location.search).toBe("?settings=ai");
    gm.unmount();
    render(<AiOffNotice title="The Lorekeeper" canChange={false} />);
    expect(screen.getByRole("status")).toHaveTextContent(AI_TEXT.offNotice);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
