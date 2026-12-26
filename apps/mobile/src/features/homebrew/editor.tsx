import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";

import type { HomebrewMode } from "../../../../../src/lib/homebrew/types";
import { Button } from "../../ui/button";
import { Empty } from "../../ui/empty";
import { Loading } from "../../ui/loading";
import { QueryBoundary } from "../../ui/query-boundary";

import type { Draft, Form, Writer } from "./draft";
import { PrintedFields } from "./fields";
import { useAccess } from "./gate";
import { FormScroll } from "./keyboard";
import { LeaveGuard } from "./leave";
import { ConflictNotice, WriteNotice } from "./notices";
import type { FieldSpec } from "./specs";
import { styles } from "./styles";
import { MODE_LABEL } from "./types";

const MODE_ACTION: Record<HomebrewMode, string> = { replace: "Replace the original", beside: "Sit beside it" };

/** The fields every entry has, whatever its table. */
type EntryBase = { name: string; mode: HomebrewMode; basedOn?: string; version: number; archivedAt?: number };

/**
 * One entry's screen: what it is, its mode, Archive / Restore, who holds it, its printed fields with one Save, then what
 * the type adds (`children`: giving it, its effects) and its earlier versions. Unsaved text stays through a refusal,
 * another GM's save and a lost connection, and leaving with some asks first.
 */
export function EntryEditor({
  entry,
  what,
  original,
  modes,
  archivedNote,
  specs,
  saved,
  draft,
  writer,
  holders,
  note,
  children,
  versions,
  onSave,
  onMode,
  onArchive,
  onRestore,
}: {
  entry: EntryBase;
  /** "Class feature", "Armor". */
  what: string;
  /** The original's name and place in the book ("Rally, Bard"). */
  original?: string;
  modes: readonly HomebrewMode[];
  archivedNote: string;
  specs: readonly FieldSpec[];
  saved: Form;
  draft: Draft;
  writer: Writer;
  holders: ReactNode;
  note?: string;
  children?: ReactNode;
  versions: ReactNode;
  onSave: () => void;
  onMode: (mode: HomebrewMode) => void;
  onArchive: () => void;
  onRestore: () => void;
}) {
  const { readOnly, writes } = useAccess();
  const archived = entry.archivedAt !== undefined;
  const blocked = !writes || readOnly || writer.pending;
  const typed = draft.changed.length > 0;
  const standing = archived ? archivedNote : entry.basedOn === undefined ? "New, beside the book" : MODE_LABEL[entry.mode];

  return (
    <LeaveGuard unsaved={typed ? "printed fields" : null}>
      <FormScroll>
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.title}>
            {entry.name}
          </Text>
          <Text style={styles.body}>
            {what} · {standing}
            {original === undefined ? "" : ` (${original})`} · Version {entry.version}
          </Text>
          <QueryBoundary title="Who holds it">{holders}</QueryBoundary>
        </View>
        {readOnly ? null : (
          <View style={styles.wrap}>
            {modes
              .filter((mode) => mode !== entry.mode)
              .map((mode) => (
                <Button disabled={blocked} key={mode} onPress={() => onMode(mode)} variant="outline">
                  {MODE_ACTION[mode]}
                </Button>
              ))}
            {archived ? (
              <Button disabled={blocked} onPress={onRestore} variant="outline">
                Restore
              </Button>
            ) : (
              <Button disabled={blocked} onPress={onArchive} variant="danger">
                Archive
              </Button>
            )}
          </View>
        )}
        <View style={styles.card}>
          <Text accessibilityRole="header" style={styles.h2}>
            Printed fields
          </Text>
          <PrintedFields
            after={(spec) => <ConflictNotice draft={draft} saved={saved[spec.key]} spec={spec} />}
            onChange={draft.set}
            readOnly={readOnly}
            specs={specs}
            values={draft.values}
          />
          {note === undefined ? null : <Text style={styles.noticeText}>{note}</Text>}
          <WriteNotice typed={typed} writer={writer} />
          {readOnly ? null : (
            <View style={styles.wrap}>
              <Button disabled={blocked || !typed || draft.conflicts.length > 0} onPress={onSave}>
                {writer.pending ? "Saving…" : "Save changes"}
              </Button>
              {typed ? (
                <Button disabled={writer.pending} onPress={() => draft.drop(draft.changed)} variant="outline">
                  Discard changes
                </Button>
              ) : null}
            </View>
          )}
        </View>
        {children}
        {versions}
      </FormScroll>
    </LeaveGuard>
  );
}

/** The entry the route names, once its type's list has arrived. */
export function LoadedEntry<T>({ rows, find, noun, children }: { rows: readonly T[] | undefined; find: (row: T) => boolean; noun: string; children: (row: T) => ReactNode }) {
  if (rows === undefined) return <Loading label={`Loading the ${noun}`} />;
  const row = rows.find(find);
  if (row === undefined) return <Empty message={`This ${noun} is no longer in the campaign.`} title="Not found" />;
  return <>{children(row)}</>;
}

export function HoldersLine({ holders }: { holders: readonly { name: string; given?: boolean }[] | undefined }) {
  if (holders === undefined) return <Text style={styles.muted}>Looking for characters who hold it…</Text>;
  if (holders.length === 0) return <Text style={styles.muted}>No character holds it.</Text>;
  return <Text style={styles.muted}>Held by {holders.map((holder) => (holder.given === true ? `${holder.name} (given)` : holder.name)).join(", ")}.</Text>;
}

export type VersionRow = { version: number; createdAt: number; summary: string; hasEffects: boolean };

/** Earlier versions behind a button (they are read only once opened). `children` reads the type's own list. */
export function EarlierVersions({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.h2}>
        Earlier versions
      </Text>
      <Button onPress={() => setOpen(!open)} variant="outline">
        {open ? "Hide earlier versions" : "Show earlier versions"}
      </Button>
      {open ? <QueryBoundary title="Earlier versions">{children}</QueryBoundary> : null}
    </View>
  );
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The versions kept, newest first; Restore brings one back as a new version (the current one is kept too). */
export function VersionList({ rows, writer, onRestore }: { rows: readonly VersionRow[] | undefined; writer: Writer; onRestore: (version: number) => void }) {
  const { readOnly, writes } = useAccess();
  if (rows === undefined) return <Loading label="Loading versions" />;
  if (rows.length === 0) return <Text style={styles.muted}>No earlier versions yet.</Text>;
  return (
    <>
      {rows.map((row) => (
        <View key={row.version} style={styles.row}>
          <Text style={styles.body}>
            Version {row.version} · {when(row.createdAt)} · {row.summary}
            {row.hasEffects ? "" : ", no effects"}
          </Text>
          {readOnly ? null : (
            <Button accessibilityLabel={`Restore version ${row.version}`} disabled={!writes || writer.pending} onPress={() => onRestore(row.version)} variant="outline">
              Restore
            </Button>
          )}
        </View>
      ))}
    </>
  );
}
