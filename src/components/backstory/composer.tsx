"use client";

import { useId, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { sendsOnKey } from "@/lib/lorekeeper/composer-model";

import { COMPOSER_GROUP, COMPOSER_LABEL, COMPOSER_PLACEHOLDER, NEW_CONVERSATION } from "./copy";
import { counterText, MESSAGE_MAX } from "./model";

export type ComposerProps = {
  /** Why no message can be sent (not set up, a limit), or null. */
  disabled: string | null;
  /** "N messages left today", once loaded. */
  left: string | null;
  /** The line about what the GM is told, for players of a campaign that checks the GM's notes. */
  disclosure: string | null;
  /** A reply is on its way here: Send becomes Stop. */
  streaming: boolean;
  sending: boolean;
  /** Sends a message; resolves false when it was refused (the draft comes back). */
  onSend: (message: string) => Promise<boolean>;
  /** Absent until the server has written the reply (Stop waits, disabled). */
  onStop?: () => void;
  notice: { text: string; full: boolean } | null;
  onNew: () => void;
};

/** The message box: Enter sends, Shift+Enter starts a new line. While sending is off, its reason comes first. */
export function Composer({ disabled, left, disclosure, streaming, sending, onSend, onStop, notice, onNew }: ComposerProps) {
  const [draft, setDraft] = useState("");
  const counterId = useId();
  const noticeId = useId();
  const counter = counterText(draft.length);
  const blocked = disabled !== null || streaming || sending;

  const send = async () => {
    const message = draft.trim();
    if (message === "" || blocked) return;
    setDraft("");
    const sent = await onSend(message);
    if (!sent) setDraft((now) => (now === "" ? draft : now));
  };

  return (
    <div className="lk-compose" role="group" aria-label={COMPOSER_GROUP} data-blocked={disabled !== null ? "" : undefined}>
      {disabled !== null ? (
        <div id={noticeId} className="lk-notice" role="alert">
          {disabled}
        </div>
      ) : notice ? (
        <div id={noticeId} className="lk-notice" role="alert">
          <span>{notice.text}</span>
          {notice.full ? (
            <BrandButton variant="neutral" size="sm" onClick={onNew}>
              {NEW_CONVERSATION}
            </BrandButton>
          ) : null}
        </div>
      ) : null}
      <div className="lk-inrow">
        <textarea
          className="lk-in bs-in"
          rows={2}
          placeholder={COMPOSER_PLACEHOLDER}
          aria-label={COMPOSER_LABEL}
          aria-describedby={[counter ? counterId : null, disabled !== null || notice ? noticeId : null].filter(Boolean).join(" ") || undefined}
          maxLength={MESSAGE_MAX}
          value={draft}
          disabled={disabled !== null}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (!sendsOnKey({ key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing })) return;
            event.preventDefault();
            void send();
          }}
        />
        {streaming ? (
          <BrandButton variant="cancel" className="flex-none" disabled={!onStop} onClick={onStop}>
            Stop
          </BrandButton>
        ) : (
          <BrandButton variant="confirm" className="flex-none" disabled={blocked} onClick={() => void send()}>
            Send
          </BrandButton>
        )}
      </div>
      <div className="bs-foot">
        {disclosure ? <p>{disclosure}</p> : null}
        <span className="bs-footnums">
          {counter ? (
            <span id={counterId} aria-live="polite">
              {counter}
            </span>
          ) : null}
          {left ? <span>{left}</span> : null}
        </span>
      </div>
    </div>
  );
}
