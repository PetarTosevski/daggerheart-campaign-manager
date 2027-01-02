// Plan ai-switch (user 2027-01-02): the AI section of Campaign settings, and what goes from the website while the
// campaign keeps AI off: nav items, the Combat Map's pill, the sheet's link, the Scribe tab, Furnish, settings sections.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CampaignAiProvider } from "@/lib/campaign-ai";
import { AI_TEXT } from "@/lib/config/ai-text";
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
