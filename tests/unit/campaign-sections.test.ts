import { describe, expect, it } from "vitest";

import { navSections } from "@/components/app-bar/nav";
import { CAMPAIGN_SECTIONS, findSection, visibleToPlayers } from "@/lib/campaign-sections";

const slugs = (isGm: boolean, withBackstory = true) => navSections(isGm, { withLorekeeper: true, withBackstory }).map((s) => s.slug);

describe("campaign sections", () => {
  it("lists Backstory last, for players too", () => {
    expect(CAMPAIGN_SECTIONS.at(-1)).toMatchObject({ slug: "backstory", label: "The Weaver" });
    expect(visibleToPlayers(findSection("backstory")!)).toBe(true);
    expect(slugs(false)).toEqual(["", "party", "codex", "world", "combat-map", "journal", "lorekeeper", "backstory"]);
  });

  it("leaves only Backstory out while its switch is off", () => {
    expect(slugs(true, false)).toEqual(CAMPAIGN_SECTIONS.map((s) => s.slug).filter((slug) => slug !== "backstory"));
  });
});
