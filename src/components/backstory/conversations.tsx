"use client";

import { useMutation } from "convex/react";
import { Ellipsis } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { Modal } from "@/components/brand/modal";
import { BACKSTORY_LIMITS } from "@/lib/backstory/limits";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { BackstoryConversationView } from "../../../convex/backstory";
import { MINE_EMPTY, MINE_TITLE, NEW_CONVERSATION, SHARED_EMPTY, SHARED_TITLE } from "./copy";
import { shortDate } from "./model";
import { removeLocally, renameLocally } from "./optimistic";

type ConversationId = Id<"backstoryConversations">;

type Props = {
  campaignId: Id<"campaigns">;
  mine: BackstoryConversationView[];
  /** What players share; null for a player, who has no such list. */
  shared: BackstoryConversationView[] | null;
  current: ConversationId | null;
  onPick: (id: ConversationId) => void;
  /** Absent in the app owner's read-only view. */
  onNew?: () => void;
  newDisabled: boolean;
  /** A conversation is about to be deleted: the page stops showing it. */
  onRemoving: (id: ConversationId) => void;
};

/** The conversation list: the caller's own, each with Rename and Delete, and for GMs the ones players share. */
export function Conversations({ campaignId, mine, shared, current, onPick, onNew, newDisabled, onRemoving }: Props) {
  const [menu, setMenu] = useState<ConversationId | null>(null);
  const [dialog, setDialog] = useState<{ kind: "rename" | "delete"; row: BackstoryConversationView } | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const ids = { mine: useId(), shared: useId(), menu: useId() };

  const close = () => {
    setDialog(null);
    (opener.current?.isConnected ? opener.current : newButton.current)?.focus();
  };
  const pick = (row: BackstoryConversationView, meta: string) => (
    <button type="button" className="lk-convos-pick" aria-current={row._id === current ? "true" : undefined} onClick={() => onPick(row._id)}>
      <span className="lk-convos-title">{row.title}</span>
      <span className="lk-convos-meta">
        {meta} · {shortDate(row.lastAt)}
      </span>
    </button>
  );

  return (
    <div className="lk-card">
      {onNew ? (
        <BrandButton ref={newButton} variant="confirm" size="sm" disabled={newDisabled} onClick={onNew}>
          {NEW_CONVERSATION}
        </BrandButton>
      ) : null}
      <section aria-labelledby={ids.mine} className="lk-convos-group">
        <h2 id={ids.mine} className="lk-lbl">
          {MINE_TITLE}
        </h2>
        {mine.length === 0 ? <p className="bs-hint">{MINE_EMPTY}</p> : null}
        <ul>
          {mine.map((row) => {
            const open = menu === row._id;
            return (
              <li
                key={row._id}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || !open) return;
                  setMenu(null);
                  event.currentTarget.querySelector<HTMLElement>("[aria-expanded]")?.focus();
                }}
              >
                <div className="lk-convos-row">
                  {pick(row, row.sharedWithGm ? "Shared with the GM" : "Private")}
                  <BrandButton
                    variant="tool"
                    icon
                    className="flex-none self-center"
                    aria-label={`Options for “${row.title}”`}
                    aria-expanded={open}
                    aria-controls={open ? ids.menu : undefined}
                    onClick={() => setMenu(open ? null : row._id)}
                  >
                    <Ellipsis aria-hidden="true" />
                  </BrandButton>
                </div>
                {open ? (
                  <div id={ids.menu} className="bs-menu" role="group" aria-label={`Options for “${row.title}”`}>
                    {(["rename", "delete"] as const).map((kind) => (
                      <BrandButton
                        key={kind}
                        variant={kind === "rename" ? "neutral" : "danger"}
                        size="sm"
                        onClick={(event) => {
                          opener.current = event.currentTarget;
                          setDialog({ kind, row });
                        }}
                      >
                        {kind === "rename" ? "Rename" : "Delete"}
                      </BrandButton>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
      {shared ? (
        <section aria-labelledby={ids.shared} className="lk-convos-group">
          <h2 id={ids.shared} className="lk-lbl">
            {SHARED_TITLE}
          </h2>
          {shared.length === 0 ? <p className="bs-hint">{SHARED_EMPTY}</p> : null}
          <ul>
            {shared.map((row) => (
              <li key={row._id} className="lk-convos-row">
                {pick(row, row.playerName)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {dialog?.kind === "rename" ? <RenameDialog campaignId={campaignId} row={dialog.row} onDone={close} /> : null}
      {dialog?.kind === "delete" ? <DeleteDialog campaignId={campaignId} row={dialog.row} onRemoving={onRemoving} onDone={close} /> : null}
    </div>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="lk-alert">
      {error}
    </p>
  ) : null;
}

function RenameDialog({ campaignId, row, onDone }: { campaignId: Id<"campaigns">; row: BackstoryConversationView; onDone: () => void }) {
  const rename = useMutation(api.backstory.rename).withOptimisticUpdate((store, args) => renameLocally(store, args));
  const [title, setTitle] = useState(row.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await rename({ campaignId, conversationId: row._id, title });
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onDone} title="Rename this conversation" className="lk-dialog">
      <form className="lk-form" onSubmit={(event) => void save(event)}>
        <label htmlFor={inputId} className="lk-lbl">
          Title
        </label>
        <input id={inputId} className="lk-field" maxLength={BACKSTORY_LIMITS.title} value={title} onChange={(event) => setTitle(event.target.value)} />
        <ErrorLine error={error} />
        <div className="lk-formacts">
          <BrandButton variant="cancel" onClick={onDone}>
            Cancel
          </BrandButton>
          <BrandButton type="submit" variant="confirm" disabled={busy || title.trim() === ""}>
            Save
          </BrandButton>
        </div>
      </form>
    </Modal>
  );
}

function DeleteDialog({
  campaignId,
  row,
  onRemoving,
  onDone,
}: {
  campaignId: Id<"campaigns">;
  row: BackstoryConversationView;
  onRemoving: (id: ConversationId) => void;
  onDone: () => void;
}) {
  const remove = useMutation(api.backstory.removeConversation).withOptimisticUpdate((store, args) => removeLocally(store, args));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    // Before the call: the open conversation's queries would fail the moment the server deletes it.
    onRemoving(row._id);
    try {
      await remove({ campaignId, conversationId: row._id });
      onDone();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onDone} title="Delete this conversation?" className="lk-dialog">
      <p className="lk-dialog-text">“{row.title}” and all its messages are deleted. This can’t be undone. Summaries you saved stay in your journal.</p>
      <ErrorLine error={error} />
      <div className="lk-formacts">
        <BrandButton variant="cancel" onClick={onDone}>
          Cancel
        </BrandButton>
        <BrandButton variant="danger" disabled={busy} onClick={() => void confirm()}>
          Delete
        </BrandButton>
      </div>
    </Modal>
  );
}
