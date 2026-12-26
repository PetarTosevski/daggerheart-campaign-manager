import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { hasPassiveEffects } from "../../../../../src/lib/domain/characters/derived";
import { getArmor, getWeapon } from "../../../../../src/lib/srd/equipment-index";
import { homebrewId } from "../../../../../src/lib/homebrew/ids";
import { NO_HOMEBREW } from "../../../../../src/lib/homebrew/overlay";
import { HOMEBREW_MODES } from "../../../../../src/lib/homebrew/types";
import { lootOf } from "../../../../../src/components/party/inventory/catalog";
import { api, type Id } from "../../convex";
import { QueryBoundary } from "../../ui/query-boundary";

import { sendFields, useDraft, useWriter, type Writer } from "./draft";
import { EarlierVersions, EntryEditor, HoldersLine, LoadedEntry, VersionList } from "./editor";
import { EffectsPanel } from "./effect-editor";
import { useAccess } from "./gate";
import { GiveLoot } from "./give";
import { ITEM_FIELDS, ITEM_KINDS, itemForm, itemWrites } from "./specs";

type Item = FunctionReturnType<typeof api.homebrewItems.list>["items"][number];

const PASSIVE_NOTE = "This item’s effects have a passive use: only the effects count for Evasion and Armor Score, not a bonus written in the feature text.";

function bookName(item: Item): string | undefined {
  if (item.basedOn === undefined) return undefined;
  if (item.kind === "weapon") return getWeapon(item.basedOn)?.name;
  return item.kind === "armor" ? getArmor(item.basedOn)?.name : lootOf(NO_HOMEBREW, item.basedOn)?.name;
}

/** One homebrew weapon, armor, loot item or consumable: every printed field of its kind, and giving loot. */
export function ItemEditor({ entryId }: { entryId: string }) {
  const { campaignId } = useAccess();
  const data = useQuery(api.homebrewItems.list, { campaignId });
  return (
    <LoadedEntry find={(item) => item._id === entryId} noun="item" rows={data?.items}>
      {(item) => <Editor item={item} key={item._id} />}
    </LoadedEntry>
  );
}

function Editor({ item }: { item: Item }) {
  const { campaignId, readOnly } = useAccess();
  const update = useMutation(api.homebrewItems.update);
  const setMode = useMutation(api.homebrewItems.setMode);
  const archive = useMutation(api.homebrewItems.archive);
  const restore = useMutation(api.homebrewItems.restore);
  const writer = useWriter();
  const saved = itemForm(item);
  const draft = useDraft(saved);
  const entry = { campaignId, entryId: item._id };
  const now = { ...entry, version: item.version };
  const live = item.archivedAt === undefined;
  const replacing = item.mode === "replace" && live;

  return (
    <EntryEditor
      archivedNote="Archived: characters who hold it keep it"
      draft={draft}
      entry={item}
      holders={<Holders campaignId={campaignId} entryId={item._id} />}
      modes={item.basedOn === undefined ? [] : HOMEBREW_MODES}
      note={item.kind !== "loot" && hasPassiveEffects(item) ? PASSIVE_NOTE : undefined}
      onArchive={() => void writer.run(() => archive(now))}
      onMode={(mode) => void writer.run(() => setMode({ ...now, mode }))}
      onRestore={() => void writer.run(() => restore(now))}
      onSave={() =>
        void writer.run(() =>
          sendFields(item.version, itemWrites(item.kind, draft.values, draft.changed), (version, change) => update({ ...entry, version, change }), draft.drop),
        )
      }
      original={bookName(item)}
      saved={saved}
      specs={ITEM_FIELDS[item.kind]}
      versions={
        <EarlierVersions>
          <Versions item={item} writer={writer} />
        </EarlierVersions>
      }
      what={ITEM_KINDS.find((kind) => kind.value === item.kind)?.label ?? item.kind}
      writer={writer}
    >
      {item.kind === "loot" && live ? (
        <QueryBoundary title="Give to characters">
          <GiveLoot lootRef={replacing && item.basedOn !== undefined ? item.basedOn : homebrewId(item.key)} name={item.name} />
        </QueryBoundary>
      ) : null}
      <EffectsPanel
        busy={writer.pending}
        effectId={homebrewId(item.key)}
        kind="feature"
        onSave={async (value) => (await writer.run(() => update({ ...now, change: { field: "effects", value } }))) !== undefined}
        readOnly={readOnly}
        replacing={replacing}
        text={item.effects}
      />
    </EntryEditor>
  );
}

function Holders(args: { campaignId: Id<"campaigns">; entryId: Id<"homebrewItems"> }) {
  return <HoldersLine holders={useQuery(api.homebrewItems.holders, args)} />;
}

function Versions({ item, writer }: { item: Item; writer: Writer }) {
  const { campaignId } = useAccess();
  const args = { campaignId, entryId: item._id };
  const rows = useQuery(api.homebrewItems.revisions, args);
  const restoreVersion = useMutation(api.homebrewItems.restoreVersion);
  return (
    <VersionList
      onRestore={(revision) => void writer.run(() => restoreVersion({ ...args, version: item.version, revision }))}
      rows={rows?.map((row) => ({ ...row, summary: `${row.name}, ${row.detail}` }))}
      writer={writer}
    />
  );
}
