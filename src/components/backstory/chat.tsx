"use client";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { screenQuery } from "@/lib/zoom-media.mjs";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { BackstoryMessageView } from "../../../convex/backstory";
import { Composer } from "./composer";
import { ANSWER_LABEL, STOPPED, THINKING, YOU } from "./copy";
import { MiniEmblem } from "./emblem";
import { isLocalMessage, sendFailure, storedErrorText } from "./model";
import { askLocally, stopLocally } from "./optimistic";
import { Toolbar } from "./toolbar";

/** Messages per page of history (newest first from the server). */
const PAGE = 40;

type Props = {
  campaignId: Id<"campaigns">;
  conversationId: Id<"backstoryConversations">;
  isCreator: boolean;
  disabled: string | null;
  left: string | null;
  disclosure: string | null;
  /** The app owner's read-only view: no composer. */
  readOnly: boolean;
  onNew: () => void;
};

/** One conversation: its options, its messages (shown oldest first) and, for its player, the composer. */
export function ConversationPane({ campaignId, conversationId, isCreator, disabled, left, disclosure, readOnly, onNew }: Props) {
  const conversation = useQuery(api.backstory.getConversation, { campaignId, conversationId });
  const history = usePaginatedQuery(api.backstory.listMessages, { campaignId, conversationId }, { initialNumItems: PAGE });
  const ask = useMutation(api.backstory.ask).withOptimisticUpdate((store, args) => askLocally(store, args));
  const stop = useMutation(api.backstory.stop).withOptimisticUpdate((store, args) => stopLocally(store, args, conversationId));
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ text: string; full: boolean } | null>(null);

  if (conversation === undefined || history.status === "LoadingFirstPage") {
    return (
      <p role="status" className="lk-muted lk-loading">
        Loading…
      </p>
    );
  }

  const writable = conversation.mine && !readOnly;
  const newest = history.results[0];
  const replying = newest?.role === "assistant" && inFlight(newest) ? newest : null;

  const send = async (message: string) => {
    setNotice(null);
    setSending(true);
    try {
      await ask({ campaignId, conversationId, message });
      return true;
    } catch (error) {
      setNotice(sendFailure(error));
      return false;
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Toolbar campaignId={campaignId} conversation={conversation} isCreator={isCreator} disabled={disabled} answering={replying !== null} />
      <Stream
        messages={[...history.results].reverse()}
        author={conversation.mine ? YOU : conversation.playerName}
        canLoadMore={history.status === "CanLoadMore"}
        onLoadMore={() => history.loadMore(PAGE)}
        onRetry={writable && disabled === null && !sending ? (message) => void send(message) : undefined}
      />
      {writable ? (
        <Composer
          disabled={disabled}
          left={left}
          disclosure={disclosure}
          streaming={replying !== null}
          sending={sending}
          onSend={send}
          onStop={
            replying && !isLocalMessage(replying._id)
              ? () => {
                  setNotice(null);
                  stop({ campaignId, answerId: replying._id }).catch((error: unknown) => setNotice(sendFailure(error)));
                }
              : undefined
          }
          notice={notice}
          onNew={onNew}
        />
      ) : null}
    </>
  );
}

function inFlight(message: BackstoryMessageView): boolean {
  return message.status === "pending" || message.status === "streaming";
}

function Stream({
  messages,
  author,
  canLoadMore,
  onLoadMore,
  onRetry,
}: {
  messages: BackstoryMessageView[];
  author: string;
  canLoadMore: boolean;
  onLoadMore: () => void;
  onRetry?: (message: string) => void;
}) {
  const log = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const seen = useRef<string | undefined>(undefined);
  // Only shows the 'Jump to latest' button; set from the scroll handler, never from an effect.
  const [away, setAway] = useState(false);
  const last = messages[messages.length - 1];

  // On a phone the page is taller than the screen (backstory.css): a conversation opens at its end, where the newest
  // message and the message box are and the floating buttons cover neither.
  useEffect(() => {
    if (typeof window.matchMedia !== "function" || !window.matchMedia(screenQuery("(max-width: 760px)")).matches) return;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
  }, []);

  // A new message brings the log to its end; a growing reply is followed only while the reader is at the end. DOM only.
  useLayoutEffect(() => {
    const el = log.current;
    if (!el) return;
    if (seen.current !== last?._id) stuck.current = true;
    seen.current = last?._id;
    if (stuck.current) el.scrollTop = el.scrollHeight;
  }, [last?._id, last?.text.length, last?.status]);

  return (
    <div className="lk-streamwrap">
      <div
        ref={log}
        className="lk-stream"
        role="log"
        aria-live="polite"
        aria-label="Conversation"
        // The list scrolls and may hold nothing focusable: the keyboard needs a way in.
        tabIndex={0}
        onScroll={(event) => {
          const el = event.currentTarget;
          const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          stuck.current = atEnd;
          setAway(!atEnd);
        }}
      >
        {canLoadMore ? (
          <BrandButton variant="neutral" size="sm" className="self-center" onClick={onLoadMore}>
            Show earlier messages
          </BrandButton>
        ) : null}
        {messages.map((message, index) => {
          if (message.role === "player") {
            return (
              <div key={message._id} className="lk-q">
                <span className="lk-who">{author}</span>
                <div className="lk-qb">{message.text}</div>
              </div>
            );
          }
          const before = messages[index - 1];
          const retry = onRetry && message === last && before?.role === "player" ? () => onRetry(before.text) : undefined;
          return <Reply key={message._id} message={message} onRetry={retry} />;
        })}
      </div>
      {away ? (
        <BrandButton
          variant="neutral"
          className="lk-jump"
          onClick={() => {
            const el = log.current;
            if (!el) return;
            el.scrollTop = el.scrollHeight;
          }}
        >
          Jump to latest
        </BrandButton>
      ) : null}
    </div>
  );
}

/** The row while a reply has no text yet. */
export function Thinking() {
  return (
    <div className="lk-a">
      <MiniEmblem />
      <div className="lk-thinking">
        <span className="lk-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span role="status">{THINKING}</span>
      </div>
    </div>
  );
}

/** One reply, as plain text (never Markdown or HTML): it grows while it streams, and may end stopped or failed. */
function Reply({ message, onRetry }: { message: BackstoryMessageView; onRetry?: () => void }) {
  if (inFlight(message) && message.text === "") return <Thinking />;
  const failed = message.status === "error";
  return (
    <article className="lk-a" aria-label={ANSWER_LABEL} aria-busy={inFlight(message) || undefined}>
      <MiniEmblem />
      <div className={failed ? "lk-ab lk-ab-error" : "lk-ab"}>
        {message.text ? <p>{message.text}</p> : null}
        {message.status === "stopped" ? <span className="lk-retried">{STOPPED}</span> : null}
        {failed ? <span className="lk-cardnote">{storedErrorText(message.errorCode)}</span> : null}
        {failed && onRetry ? (
          <div className="lk-acts">
            <BrandButton variant="neutral" ink onClick={onRetry}>
              Try again
            </BrandButton>
          </div>
        ) : null}
      </div>
    </article>
  );
}
