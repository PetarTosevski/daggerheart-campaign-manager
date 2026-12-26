"use client";

// The types of homebrew the library lists (plan homebrew HB6, HB12b): one record per type with its label, the text of
// an empty list and the components it opens. A new type is one record here and nothing in ./index.tsx:
//
// ```tsx
// { id: "adversary", label: "Adversaries", empty: "…", Copy: CopyAdversary, New: NewAdversary, Editor: editorOf(AdversaryEditor) },
// ```
//
// - `Copy` gets `onCopied` and `New` gets `onCreated`: called with the new entry's id, which opens it. Both are hidden
//   from the owner's read-only view.
// - `Editor` gets the open entry's id. Without one, the type's entries are listed but do not open.
//
// A heavy editor (the effect forms, zod) loads its heavy part with next/dynamic itself, as the present ones do.

import type { ComponentType } from "react";

import type { Id } from "../../../../convex/_generated/dataModel";
import { AdversaryEditor, CopyAdversary, NewAdversary } from "../adversaries";
import { CardEditor, CopyCard, NewCard } from "../cards";
import { CopyFeature, FeatureEditor, NewFeature } from "../features";
import { CopyItem, ItemEditor, NewItem } from "../items";

export type LibraryType = "card" | "feature" | "item" | "adversary";

interface EditorProps<EntryId extends string> {
  campaignId: Id<"campaigns">;
  entryId: EntryId;
  readOnly: boolean;
}

export interface LibraryTypeDef {
  id: LibraryType;
  label: string;
  /** Shown while the campaign has no entry of this type. */
  empty: string;
  Copy?: ComponentType<{ campaignId: Id<"campaigns">; onCopied: (id: string) => void }>;
  New?: ComponentType<{ campaignId: Id<"campaigns">; onCreated: (id: string) => void }>;
  Editor?: ComponentType<EditorProps<string>>;
}

/** An editor of one table's entries as the library calls it: it only ever passes the id of an entry of that type. */
export function editorOf<EntryId extends string>(Editor: ComponentType<EditorProps<EntryId>>): ComponentType<EditorProps<string>> {
  return Editor as unknown as ComponentType<EditorProps<string>>;
}

export const LIBRARY_TYPES: readonly LibraryTypeDef[] = [
  { id: "card", label: "Domain cards", empty: "No homebrew cards yet. Copy one or make a new one to start.", Copy: CopyCard, New: NewCard, Editor: editorOf(CardEditor) },
  { id: "feature", label: "Features", empty: "No homebrew features yet.", Copy: CopyFeature, New: NewFeature, Editor: editorOf(FeatureEditor) },
  { id: "item", label: "Items", empty: "No homebrew items yet.", Copy: CopyItem, New: NewItem, Editor: editorOf(ItemEditor) },
  { id: "adversary", label: "Adversaries", empty: "No homebrew adversaries yet.", Copy: CopyAdversary, New: NewAdversary, Editor: editorOf(AdversaryEditor) },
];
