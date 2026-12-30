"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useId, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { BackstoryConversationView } from "../../../convex/backstory";
import {
  ONLY_YOU,
  OPEN_PAGE,
  PAGE_GONE,
  READ_ONLY,
  SAVE_HINT,
  SAVE_HINT_CREATOR,
  SAVE_SUMMARY,
  SAVED,
  SAVING,
  SHARE_LABEL,
  SHARE_OFF,
  SHARE_ON,
} from "./copy";
import { journalPageHref, sendFailure, shortDateTime, storedErrorText } from "./model";
import { requestSummaryLocally, shareLocally } from "./optimistic";

type Props = {
  campaignId: Id<"campaigns">;
  conversation: BackstoryConversationView;
  /** The campaign's creator has no GM to share with. */
  isCreator: boolean;
  /** Why no message can be sent; a summary counts as one. */
  disabled: string | null;
  /** A reply is on its way: the server would refuse a summary. */
  answering: boolean;
};

/**
 * Above the messages: who can read the conversation and Save summary. On a phone both fold under one button that says
 * whether the conversation is private. A conversation a player shares shows only whose it is.
 */
export function Toolbar(props: Props) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const { conversation } = props;
  if (!conversation.mine) {
    return (
      <div className="bs-bar">
        <p className="bs-reader">
          <b>{conversation.playerName}</b> · {conversation.title}
          <span>{READ_ONLY}</span>
        </p>
      </div>
    );
  }
  return (
    <div className="bs-bar" data-open={open}>
      <BrandButton variant="tool" className="bs-bartoggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((was) => !was)}>
        <span>{conversation.sharedWithGm ? "Shared with the GM" : "Private"} · Options</span>
        <span aria-hidden="true">▾</span>
      </BrandButton>
      <div id={bodyId} className="bs-barbody">
        <Share {...props} />
        <Summary {...props} />
      </div>
    </div>
  );
}

function Share({ campaignId, conversation, isCreator }: Props) {
  const share = useMutation(api.backstory.setSharedWithGm).withOptimisticUpdate((store, args) => shareLocally(store, args));
  const [error, setError] = useState<string | null>(null);
  const hintId = useId();
  const on = conversation.sharedWithGm;
  if (isCreator) return <p className="bs-hint">{ONLY_YOU}</p>;
  return (
    <div className="bs-opt">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-describedby={hintId}
        className="bs-switch"
        onClick={() => {
          setError(null);
          share({ campaignId, conversationId: conversation._id, sharedWithGm: !on }).catch((e: unknown) => setError(errorMessage(e)));
        }}
      >
        <i aria-hidden="true" />
        {SHARE_LABEL}
      </button>
      <p id={hintId} className="bs-hint">
        {on ? SHARE_ON : SHARE_OFF}
      </p>
      {error ? (
        <p role="alert" className="bs-err">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Summary({ campaignId, conversation, isCreator, disabled, answering }: Props) {
  const conversationId = conversation._id;
  const summary = useQuery(api.backstorySummary.status, { campaignId, conversationId });
  const request = useMutation(api.backstorySummary.request).withOptimisticUpdate((store, args) => requestSummaryLocally(store, args));
  const [error, setError] = useState<string | null>(null);
  const hintId = useId();
  const pending = summary?.status === "pending";
  const failed = error ?? (summary?.status === "error" ? storedErrorText(summary.errorCode) : null);
  return (
    <div className="bs-opt">
      <BrandButton
        variant="neutral"
        size="sm"
        className="self-start"
        aria-describedby={hintId}
        disabled={summary === undefined || pending || answering || disabled !== null}
        onClick={() => {
          setError(null);
          request({ campaignId, conversationId }).catch((e: unknown) => setError(sendFailure(e).text));
        }}
      >
        {SAVE_SUMMARY}
      </BrandButton>
      <p id={hintId} className="bs-hint">
        {isCreator ? SAVE_HINT_CREATOR : SAVE_HINT}
      </p>
      <div role="status" className="bs-saved">
        {pending ? SAVING : null}
        {!failed && summary?.status === "done" ? (
          <>
            <span>
              {SAVED} <span className="bs-when">({shortDateTime(summary.at)})</span>
            </span>
            {summary.pageId ? <Link href={journalPageHref(campaignId, summary.pageId)}>{OPEN_PAGE}</Link> : <span className="bs-when">{PAGE_GONE}</span>}
          </>
        ) : null}
      </div>
      {failed && !pending ? (
        <p role="alert" className="bs-err">
          {failed}
        </p>
      ) : null}
    </div>
  );
}
