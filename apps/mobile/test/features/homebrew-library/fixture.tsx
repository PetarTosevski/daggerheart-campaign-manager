import type { ReactElement } from "react";

import type { HomebrewContent } from "../../../../../src/lib/homebrew/types";
import { api } from "../../../src/convex";
import { CampaignProvider } from "../../../src/shell/campaign-provider";
import { OfflineFrame } from "../../../src/shell/offline";
import { fn } from "../../harness";
import { campaignSummary } from "../../harness/records";
import { adversaryRow, armorRow, campaignId, cardRow, featureRow, NO_CONTENT, weaponRow } from "../homebrew/fixture";

/** The GM's Homebrew library as the server sends it (plan homebrew PH1): rows with ids, and what lists them. */

export { campaignId };

type Fields = Record<string, unknown>;
const stored = (id: string, fields: Fields): Fields => ({ _id: id, _creationTime: 1, createdAt: 1, updatedAt: 1, ...fields });

export const card = (fields: Fields = {}) =>
  stored("card-1", { ...cardRow("stand-fast", "get-back-up", { name: "Stand Fast", text: "You stand." }), version: 3, ...fields });

export const feature = (fields: Fields = {}) =>
  stored("feature-1", { ...featureRow("tide-reader", undefined, { name: "Tide Reader", text: "You read the tides." }), featureId: "class:homebrew:tide-reader", ...fields });

export const weapon = (fields: Fields = {}) => stored("weapon-1", { ...weaponRow("moonblade", { name: "Moonblade" }), ...fields });
export const armor = (fields: Fields = {}) => stored("armor-1", { ...armorRow("thick-leather", "leather-armor", { name: "Thick Leather" }), ...fields });
export const loot = (fields: Fields = {}) =>
  stored("loot-1", { key: "moon-draught", mode: "beside", schemaVersion: 1, version: 1, kind: "loot", name: "Moon Draught", lootKind: "consumable", text: "Clear a Stress.", ...fields });

export const adversary = (fields: Fields = {}) => ({ ...adversaryRow("Ash Bear", "bear"), ...fields });

function entry(type: string, row: Fields, detail: string): Fields {
  const { _id, key, name, mode, basedOn, version, archivedAt } = row;
  return { type, entryId: _id, key, name, detail, mode, ...(basedOn === undefined ? {} : { basedOn }), archived: archivedAt !== undefined, version, updatedAt: 1 };
}

export function libraryOf(rows: { cards?: Fields[]; features?: Fields[]; items?: Fields[]; adversaries?: Fields[] }) {
  return {
    enabled: true,
    entries: [
      ...(rows.cards ?? []).map((row) => entry("card", row, "Level 1 Bone ability")),
      ...(rows.features ?? []).map((row) => entry("feature", row, "Class feature")),
      ...(rows.items ?? []).map((row) => entry("item", row, String(row.kind))),
      ...(rows.adversaries ?? []).map((row) => entry("adversary", row, "Tier 1 Bruiser")),
    ],
  };
}

export function campaign(role: "gm" | "player", fields: Fields = {}) {
  return campaignSummary({ _id: campaignId, role, options: { hopeAndFear: true }, ...fields });
}

/** Everything the GM's screens read; `content` is what the campaign's overlay is built from. */
export function gmQueries(extra: Record<string, unknown> = {}, content?: Partial<HomebrewContent>) {
  return {
    [fn(api.campaigns.get)]: campaign("gm", { hasHomebrew: content !== undefined }),
    ...(content === undefined ? {} : { [fn(api.homebrew.content)]: { ...NO_CONTENT, ...content } }),
    [fn(api.homebrew.library)]: libraryOf({ cards: [card()], features: [feature()], items: [weapon(), armor(), loot()], adversaries: [adversary()] }),
    [fn(api.homebrewCards.list)]: { enabled: true, cards: [card()] },
    [fn(api.homebrewCards.holders)]: [],
    [fn(api.homebrewFeatures.list)]: { enabled: true, features: [feature()] },
    [fn(api.homebrewFeatures.holders)]: [],
    [fn(api.homebrewItems.list)]: { enabled: true, items: [weapon(), armor(), loot()] },
    [fn(api.homebrewItems.holders)]: [],
    [fn(api.customAdversaries.list)]: [adversary()],
    [fn(api.charactersReads.listByCampaign)]: [],
    ...extra,
  };
}

/** A route as the campaign layout mounts it, online or off. */
export function mounted(ui: ReactElement, offline = false) {
  return (
    <CampaignProvider campaignId={campaignId}>
      <OfflineFrame offline={offline}>{ui}</OfflineFrame>
    </CampaignProvider>
  );
}
