import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { BUILT_IN_FEATURES } from "../../../../../src/lib/domain/class-features/built-in";
import { isBesideFeatureSource } from "../../../../../src/lib/homebrew/ids";
import { NO_HOMEBREW } from "../../../../../src/lib/homebrew/overlay";
import { resolveFeature } from "../../../../../src/lib/homebrew/resolve/feature";
import { HOMEBREW_MODES } from "../../../../../src/lib/homebrew/types";
import { api, type Id } from "../../convex";
import { QueryBoundary } from "../../ui/query-boundary";

import { sendFields, useDraft, useWriter, type Writer } from "./draft";
import { EarlierVersions, EntryEditor, HoldersLine, LoadedEntry, VersionList } from "./editor";
import { EffectsPanel } from "./effect-editor";
import { useAccess } from "./gate";
import { GiveFeature } from "./give";
import { FEATURE_FIELDS, SOURCE_LABEL } from "./specs";

type Feature = FunctionReturnType<typeof api.homebrewFeatures.list>["features"][number];

/** One homebrew feature: name, text, mode, archive, holders, versions, and giving a beside one to characters. */
export function FeatureEditor({ entryId }: { entryId: string }) {
  const { campaignId } = useAccess();
  const data = useQuery(api.homebrewFeatures.list, { campaignId });
  return (
    <LoadedEntry find={(feature) => feature._id === entryId} noun="feature" rows={data?.features}>
      {(feature) => <Editor feature={feature} key={feature._id} />}
    </LoadedEntry>
  );
}

function Editor({ feature }: { feature: Feature }) {
  const { campaignId, readOnly } = useAccess();
  const update = useMutation(api.homebrewFeatures.update);
  const setMode = useMutation(api.homebrewFeatures.setMode);
  const archive = useMutation(api.homebrewFeatures.archive);
  const restore = useMutation(api.homebrewFeatures.restore);
  const writer = useWriter();
  const saved = { name: feature.name, text: feature.text };
  const draft = useDraft(saved);
  const entry = { campaignId, entryId: feature._id };
  const now = { ...entry, version: feature.version };
  const { basedOn } = feature;
  const live = feature.archivedAt === undefined;
  // A Hope feature has no id of its own, so it can only take its original's place.
  const modes = basedOn === undefined || !isBesideFeatureSource(feature.source) ? [] : HOMEBREW_MODES;

  function save() {
    const writes = draft.changed.map((key) => ({ keys: [key], change: { field: key === "name" ? ("name" as const) : ("text" as const), value: draft.values[key] } }));
    return sendFields(feature.version, writes, (version, change) => update({ ...entry, version, change }), draft.drop);
  }

  return (
    <EntryEditor
      archivedNote="Archived: characters who were given it keep it"
      draft={draft}
      entry={feature}
      holders={<Holders campaignId={campaignId} entryId={feature._id} />}
      modes={modes}
      onArchive={() => void writer.run(() => archive(now))}
      onMode={(mode) => void writer.run(() => setMode({ ...now, mode }))}
      onRestore={() => void writer.run(() => restore(now))}
      onSave={() => void writer.run(save)}
      original={basedOn === undefined ? undefined : resolveFeature(NO_HOMEBREW, basedOn)?.name}
      saved={saved}
      specs={FEATURE_FIELDS}
      versions={
        <EarlierVersions>
          <Versions feature={feature} writer={writer} />
        </EarlierVersions>
      }
      what={SOURCE_LABEL[feature.source]}
      writer={writer}
    >
      {feature.mode === "beside" && feature.featureId !== null && live ? (
        <QueryBoundary title="Give to characters">
          <GiveFeature featureId={feature.featureId} name={feature.name} />
        </QueryBoundary>
      ) : null}
      <EffectsPanel
        builtIn={basedOn === undefined ? undefined : BUILT_IN_FEATURES.get(basedOn)}
        busy={writer.pending}
        effectId={basedOn ?? feature.featureId ?? ""}
        kind="feature"
        onSave={async (value) => (await writer.run(() => update({ ...now, change: { field: "effects", value } }))) !== undefined}
        readOnly={readOnly}
        replacing={feature.mode === "replace" && live}
        text={feature.effects}
      />
    </EntryEditor>
  );
}

function Holders(args: { campaignId: Id<"campaigns">; entryId: Id<"homebrewFeatures"> }) {
  return <HoldersLine holders={useQuery(api.homebrewFeatures.holders, args)} />;
}

function Versions({ feature, writer }: { feature: Feature; writer: Writer }) {
  const { campaignId } = useAccess();
  const args = { campaignId, entryId: feature._id };
  const rows = useQuery(api.homebrewFeatures.revisions, args);
  const restoreVersion = useMutation(api.homebrewFeatures.restoreVersion);
  return (
    <VersionList
      onRestore={(revision) => void writer.run(() => restoreVersion({ ...args, version: feature.version, revision }))}
      rows={rows?.map((row) => ({ ...row, summary: row.name }))}
      writer={writer}
    />
  );
}
