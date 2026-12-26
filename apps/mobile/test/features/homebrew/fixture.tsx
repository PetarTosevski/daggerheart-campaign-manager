import type { ReactElement } from "react";

import type {
  HomebrewAdversaryRow,
  HomebrewArmorRow,
  HomebrewBase,
  HomebrewCardRow,
  HomebrewContent,
  HomebrewFeatureRow,
  HomebrewWeaponRow,
} from "../../../../../src/lib/homebrew/types";
import { featureEffect } from "../../../../../src/lib/srd/feature-effects";
import { api } from "../../../src/convex";
import { CampaignProvider, CampaignScreen } from "../../../src/shell/campaign-provider";
import { OfflineFrame } from "../../../src/shell/offline";
import { fn } from "../../harness";
import { campaignSummary } from "../../harness/records";

/** Homebrew rows as `homebrew.content` sends them (plan homebrew HB19), and a campaign that holds them. */

export const campaignId = "campaign-1";

const base = (key: string, basedOn?: string): HomebrewBase => ({
  key,
  mode: basedOn === undefined ? "beside" : "replace",
  ...(basedOn === undefined ? {} : { basedOn }),
  schemaVersion: 1,
  version: 1,
});

export function cardRow(key: string, basedOn: string | undefined, fields: Partial<HomebrewCardRow> = {}): HomebrewCardRow {
  return { ...base(key, basedOn), name: key, domain: "bone", level: 1, type: "ability", recallCost: 1, text: "Homebrew words.", ...fields };
}

export function featureRow(key: string, basedOn: string | undefined, fields: Partial<HomebrewFeatureRow> = {}): HomebrewFeatureRow {
  return { ...base(key, basedOn), source: "class", name: key, text: "Homebrew words.", ...fields };
}

export function weaponRow(key: string, fields: Partial<HomebrewWeaponRow> = {}): HomebrewWeaponRow {
  return {
    ...base(key),
    kind: "weapon",
    name: key,
    slot: "primary",
    category: "physical",
    tier: 1,
    trait: "agility",
    range: "Melee",
    damage: "d10+2 phy",
    damageType: "physical",
    burden: "one-handed",
    feature: null,
    ...fields,
  };
}

export function armorRow(key: string, basedOn: string | undefined, fields: Partial<HomebrewArmorRow> = {}): HomebrewArmorRow {
  return { ...base(key, basedOn), kind: "armor", name: key, tier: 1, baseThresholds: { major: 7, severe: 15 }, baseScore: 5, feature: null, ...fields };
}

/** A live copy of a built-in feature: `own` gives it new steps, `book` keeps the book's (a text-only edit). */
export function builtInCopy(basedOn: string, name: string, steps: "book" | "own"): HomebrewFeatureRow {
  const book = featureEffect(basedOn);
  if (book === undefined) throw new Error(`no effects for ${basedOn}`);
  const own = {
    ...book,
    uses: [{ id: "main", name, activation: { kind: "action" }, steps: [{ kind: "gainHope", to: "self", amount: { kind: "fixed", value: 1 } }] }],
  };
  return featureRow(basedOn.replace(/[^a-z]+/g, "-"), basedOn, {
    source: basedOn.split(":")[0] as HomebrewFeatureRow["source"],
    name,
    effects: JSON.stringify(steps === "book" ? book : own),
  });
}

export function adversaryRow(key: string, basedOn: string | undefined, fields: Partial<HomebrewAdversaryRow> = {}) {
  return {
    ...base(key, basedOn),
    _id: `custom-${key}`,
    _creationTime: 1,
    campaignId,
    createdAt: 1,
    updatedAt: 1,
    name: key,
    tier: 1,
    type: "Bruiser" as const,
    description: "",
    motives: "",
    difficulty: 13,
    thresholds: { major: 8, severe: 16 },
    hp: 6,
    stress: 2,
    attack: { modifier: 1, name: "Claw", range: "Melee", damage: "1d8+2 phy" },
    experiences: [],
    features: [],
    ...fields,
  };
}

export const NO_CONTENT: HomebrewContent = { cards: [], features: [], items: [] };

export function campaignQueries(role: "gm" | "player", content: Partial<HomebrewContent> | undefined, hasHomebrew = true) {
  return {
    [fn(api.campaigns.get)]: campaignSummary({ _id: campaignId, role, hasHomebrew, options: { hopeAndFear: true } }),
    ...(content === undefined ? {} : { [fn(api.homebrew.content)]: { ...NO_CONTENT, ...content } }),
  };
}

export function inCampaign(ui: ReactElement) {
  return (
    <CampaignProvider campaignId={campaignId}>
      <CampaignScreen>
        <OfflineFrame offline={false}>{ui}</OfflineFrame>
      </CampaignScreen>
    </CampaignProvider>
  );
}
