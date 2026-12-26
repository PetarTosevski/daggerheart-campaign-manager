import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { homebrewId } from "../../../../../src/lib/homebrew/ids";
import { NO_HOMEBREW } from "../../../../../src/lib/homebrew/overlay";
import { resolveCard } from "../../../../../src/lib/homebrew/resolve/card";
import { HOMEBREW_MODES } from "../../../../../src/lib/homebrew/types";
import { api, type Id } from "../../convex";

import { sendFields, useDraft, useWriter, type Writer } from "./draft";
import { EarlierVersions, EntryEditor, HoldersLine, LoadedEntry, VersionList } from "./editor";
import { EffectsPanel } from "./effect-editor";
import { useAccess } from "./gate";
import { CARD_FIELDS, cardForm, cardWrites } from "./specs";

type Card = FunctionReturnType<typeof api.homebrewCards.list>["cards"][number];

/** One homebrew domain card: every printed field, its mode, archive, holders and versions. */
export function CardEditor({ entryId }: { entryId: string }) {
  const { campaignId } = useAccess();
  const data = useQuery(api.homebrewCards.list, { campaignId });
  return (
    <LoadedEntry find={(card) => card._id === entryId} noun="card" rows={data?.cards}>
      {(card) => <Editor card={card} key={card._id} />}
    </LoadedEntry>
  );
}

function Editor({ card }: { card: Card }) {
  const { campaignId, readOnly } = useAccess();
  const update = useMutation(api.homebrewCards.update);
  const setMode = useMutation(api.homebrewCards.setMode);
  const archive = useMutation(api.homebrewCards.archive);
  const restore = useMutation(api.homebrewCards.restore);
  const writer = useWriter();
  const saved = cardForm(card);
  const draft = useDraft(saved);
  const entry = { campaignId, entryId: card._id };
  const now = { ...entry, version: card.version };

  return (
    <EntryEditor
      archivedNote="Archived: characters who hold it keep it"
      draft={draft}
      entry={card}
      holders={<Holders campaignId={campaignId} entryId={card._id} />}
      modes={card.basedOn === undefined ? [] : HOMEBREW_MODES}
      onArchive={() => void writer.run(() => archive(now))}
      onMode={(mode) => void writer.run(() => setMode({ ...now, mode }))}
      onRestore={() => void writer.run(() => restore(now))}
      onSave={() =>
        void writer.run(() =>
          sendFields(card.version, cardWrites(draft.values, draft.changed), (version, change) => update({ ...entry, version, change }), draft.drop),
        )
      }
      original={card.basedOn === undefined ? undefined : resolveCard(NO_HOMEBREW, card.basedOn)?.name}
      saved={saved}
      specs={CARD_FIELDS}
      versions={
        <EarlierVersions>
          <Versions card={card} writer={writer} />
        </EarlierVersions>
      }
      what="Domain card"
      writer={writer}
    >
      <EffectsPanel
        busy={writer.pending}
        effectId={card.basedOn ?? homebrewId(card.key)}
        kind="card"
        onSave={async (value) => (await writer.run(() => update({ ...now, change: { field: "effects", value } }))) !== undefined}
        readOnly={readOnly}
        replacing={card.mode === "replace" && card.archivedAt === undefined}
        text={card.effects}
      />
    </EntryEditor>
  );
}

function Holders(args: { campaignId: Id<"campaigns">; entryId: Id<"homebrewCards"> }) {
  return <HoldersLine holders={useQuery(api.homebrewCards.holders, args)} />;
}

function Versions({ card, writer }: { card: Card; writer: Writer }) {
  const { campaignId } = useAccess();
  const args = { campaignId, entryId: card._id };
  const rows = useQuery(api.homebrewCards.revisions, args);
  const restoreVersion = useMutation(api.homebrewCards.restoreVersion);
  return (
    <VersionList
      onRestore={(revision) => void writer.run(() => restoreVersion({ ...args, version: card.version, revision }))}
      rows={rows?.map((row) => ({ ...row, summary: `${row.name}, level ${row.level}, Recall ${row.recallCost}` }))}
      writer={writer}
    />
  );
}
