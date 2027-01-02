"use client";

import "./overseer.css";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { Check, Copy, Link2, Plug, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { journalHref, type JournalPageProps } from "../slots";
import { Card, Chip, Parchment, SlotBoundary } from "../ui";

/**
 * The Overseer sub-tab, shown as "The Scribe" (plan `.omc/plans/overseer.yaml`, O2; GM only, O-D1): sessions the desktop notetaker pushed
 * (convex/overseer.ts). No board exists for it, so it reuses the Journal's look (reference/designs/journal): the
 * Sessions layout, a left list ('Notetaker sessions', then 'Connect notetaker'), the session heading, the transcript in
 * the centre like the session log, and the notes and the summary on the right (the summary on parchment, like the
 * recap). URL: `?tab=overseer&o=<overseer session id>`; no `o`: the live session, else the newest.
 */

/** Lines per page of the transcript; the newest page grows live. */
const PAGE = 200;

type OverseerSession = NonNullable<ReturnType<typeof useOverseerSessions>>[number];

function useOverseerSessions(campaignId: Id<"campaigns">) {
  return useQuery(api.overseer.sessions, { campaignId });
}

/** '1:05:09' / '5:09' from an offset in ms. */
export function offset(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

const dateTime = (at: number) =>
  new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function OverseerTab({ campaignId, selectedId, onSelect }: JournalPageProps & { selectedId: string | null; onSelect: (id: string | null) => void }) {
  const sessions = useOverseerSessions(campaignId);
  const current = selectedId ?? (sessions?.find((s) => s.status === "live") ?? sessions?.[0])?._id ?? null;

  return (
    <div className="jr-sessions">
      <aside className="jr-aside" aria-label="Notetaker sessions">
        <div className="jr-lbl">Notetaker sessions</div>
        <SessionList sessions={sessions} selectedId={current} onSelect={onSelect} />
        <SlotBoundary label="Connect notetaker">
          <ConnectCard campaignId={campaignId} />
        </SlotBoundary>
      </aside>
      <section className="jr-session" aria-label="Notetaker session">
        {sessions === undefined ? (
          <p role="status" className="jr-muted jr-m0">
            Loading notetaker sessions…
          </p>
        ) : current === null ? (
          <Card heading="No notetaker sessions yet" className="jr-empty">
            <p className="jr-muted jr-m0">
              Connect the Notetaker desktop app on the left, then pick &lsquo;Send to dualityheart&rsquo; when you start a session there. The transcript,
              the notes it writes as you play and the summary at the end show up here, live. Only you and your co-GMs can see them.
            </p>
          </Card>
        ) : (
          <SlotBoundary label="The notetaker session">
            <SessionView campaignId={campaignId} overseerSessionId={current} onDeleted={() => onSelect(null)} />
          </SlotBoundary>
        )}
      </section>
    </div>
  );
}

function SessionList({
  sessions,
  selectedId,
  onSelect,
}: {
  sessions: OverseerSession[] | undefined;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (sessions === undefined) {
    return (
      <p className="jr-muted jr-m0" aria-busy="true">
        Loading…
      </p>
    );
  }
  if (sessions.length === 0) return <p className="ov-empty jr-muted jr-m0">Nothing recorded yet.</p>;
  return (
    <ul className="ov-list" aria-label="Notetaker sessions">
      {sessions.map((s) => (
        <li key={s._id}>
          <button type="button" className="ov-item" aria-current={s._id === selectedId} onClick={() => onSelect(s._id)}>
            <span className="ov-text">
              <span className="ov-title">{s.title || "Untitled session"}</span>
              <span className="ov-date">
                {dateTime(s.startedAt)}
                {s.linked ? ` · Session ${s.linked.n}` : ""}
              </span>
            </span>
            {s.status === "live" ? <Chip tone="live">Live</Chip> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

function SessionView({ campaignId, overseerSessionId, onDeleted }: { campaignId: Id<"campaigns">; overseerSessionId: string; onDeleted: () => void }) {
  const detail = useQuery(api.overseer.session, { campaignId, overseerSessionId });
  if (detail === undefined) {
    return (
      <p role="status" className="jr-muted jr-m0">
        Loading the session…
      </p>
    );
  }
  const { session, notes, summary } = detail;
  return (
    <>
      <div className="jr-session-top">
        <div className="jr-heading-slot ov-heading">
          <div className="ov-meta">
            {dateTime(session.startedAt)}
            {session.endedAt ? ` – ${new Date(session.endedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : ""}
            {session.profile === "ttrpg-session" ? " · TTRPG notes" : ` · ${session.profile}`}
          </div>
          <h2 className="ov-h">
            {session.title || "Untitled session"} {session.status === "live" ? <Chip tone="live">Recording</Chip> : <Chip tone="played">Ended</Chip>}
          </h2>
          {session.linked ? (
            <Link className="ov-link" href={journalHref(campaignId, { s: session.linked.sessionId, sv: "log" })}>
              <Link2 aria-hidden="true" />
              Recorded during Session {session.linked.n}
              {session.linked.title ? `: ${session.linked.title}` : ""}
            </Link>
          ) : null}
        </div>
        <div className="jr-session-tools">
          <DeleteButton campaignId={campaignId} overseerSessionId={overseerSessionId} onDeleted={onDeleted} />
        </div>
      </div>
      <div className="jr-cols">
        <div className="jr-centre">
          <SlotBoundary label="The transcript">
            <Transcript campaignId={campaignId} overseerSessionId={overseerSessionId} live={session.status === "live"} />
          </SlotBoundary>
        </div>
        <div className="jr-right">
          <Card heading="Summary" kind="label">
            {summary ? (
              <Parchment label="Written by Claude at the end of the session">
                {summary.overview ? <p className="ov-overview">{summary.overview}</p> : null}
                <Sections sections={summary.sections} paper />
              </Parchment>
            ) : (
              <p className="jr-muted jr-m0">{session.status === "live" ? "Written when the session ends." : "No summary was sent for this session."}</p>
            )}
          </Card>
          <Card heading={summary ? "Notes during play" : "Live notes"} kind="label">
            {notes ? (
              <>
                <Sections sections={notes.sections} />
                <p className="ov-caption jr-muted">Updated {new Date(notes.createdAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</p>
              </>
            ) : (
              <p className="jr-muted jr-m0">{session.status === "live" ? "Notes appear every few minutes while people talk." : "No notes were sent."}</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

function Sections({ sections, paper = false }: { sections: { key: string; title: string; items: { text: string }[] }[]; paper?: boolean }) {
  const shown = sections.filter((s) => s.items.length > 0);
  if (shown.length === 0) return <p className={paper ? "ov-paper-muted" : "jr-muted jr-m0"}>Nothing noted yet.</p>;
  return (
    <div className="ov-sections" data-paper={paper}>
      {shown.map((s) => (
        <section key={s.key} className="ov-section">
          <h3 className="ov-section-h">
            {s.title} <span className="ov-count">{s.items.length}</span>
          </h3>
          <ul>
            {s.items.map((item, i) => (
              <li key={i}>{item.text}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Transcript({ campaignId, overseerSessionId, live }: { campaignId: Id<"campaigns">; overseerSessionId: string; live: boolean }) {
  const { results, status, loadMore } = usePaginatedQuery(api.overseer.transcript, { campaignId, overseerSessionId }, { initialNumItems: PAGE });
  const box = useRef<HTMLOListElement>(null);
  const [follow, setFollow] = useState(true);

  // Keep the newest line in view while the reader is at the bottom (like the notetaker's own live view).
  useEffect(() => {
    const el = box.current;
    if (el && follow && live) el.scrollTop = el.scrollHeight;
  }, [results.length, follow, live]);

  const caption = live ? "Live from the Notetaker · Room is the table mic, Call is the computer's sound" : "Room is the table mic, Call is the computer's sound";
  return (
    <Card heading="Transcript" actions={<span className="ov-caption">{caption}</span>}>
      {status === "LoadingFirstPage" ? (
        <p role="status" className="jr-muted jr-m0">
          Loading the transcript…
        </p>
      ) : results.length === 0 ? (
        <p className="jr-muted jr-m0">{live ? "Waiting for the first words…" : "No lines were sent."}</p>
      ) : (
        <ol
          ref={box}
          className="ov-lines"
          aria-label="Transcript"
          aria-live={live && follow ? "polite" : "off"}
          tabIndex={0}
          onScroll={(e) => {
            const el = e.currentTarget;
            setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
          }}
        >
          {results.map((line) => (
            <li key={line._id} className="ov-line">
              <span className="ov-time">{offset(line.startMs)}</span>
              <span className="ov-chan" data-channel={line.channel}>
                {line.channel === "system" ? "Call" : "Room"}
              </span>
              <span className="ov-words">
                {line.speaker ? <strong>{line.speaker}: </strong> : null}
                {line.text}
              </span>
            </li>
          ))}
        </ol>
      )}
      {status === "CanLoadMore" ? (
        <BrandButton variant="neutral" size="sm" className="ov-more" onClick={() => loadMore(PAGE)}>
          Show more lines
        </BrandButton>
      ) : null}
      {status === "LoadingMore" ? (
        <p role="status" className="jr-muted">
          Loading more…
        </p>
      ) : null}
    </Card>
  );
}

function DeleteButton({ campaignId, overseerSessionId, onDeleted }: { campaignId: Id<"campaigns">; overseerSessionId: string; onDeleted: () => void }) {
  const remove = useMutation(api.overseer.deleteSession);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirming) {
    return (
      <BrandButton variant="tool" size="sm" onClick={() => setConfirming(true)}>
        <Trash2 aria-hidden="true" />
        Delete
      </BrandButton>
    );
  }
  return (
    <div className="ov-confirm" role="group" aria-label="Delete this notetaker session">
      <span>Delete the transcript, notes and summary?</span>
      <BrandButton
        variant="danger"
        size="sm"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          remove({ campaignId, overseerSessionId })
            .then(onDeleted)
            .catch((e: unknown) => setError(errorMessage(e)))
            .finally(() => setBusy(false));
        }}
      >
        Delete
      </BrandButton>
      <BrandButton variant="cancel" size="sm" disabled={busy} onClick={() => setConfirming(false)}>
        Cancel
      </BrandButton>
      {error ? (
        <p role="alert" className="ov-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** 'Connect notetaker': a new code (shown once, with Copy), the connections and Revoke. */
function ConnectCard({ campaignId }: { campaignId: Id<"campaigns"> }) {
  const connections = useQuery(api.overseer.connections, { campaignId });
  const create = useMutation(api.overseer.createConnection);
  const revoke = useMutation(api.overseer.revokeConnection);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function run(op: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    op()
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => setBusy(false));
  }

  const live = (connections ?? []).filter((c) => c.revokedAt === undefined);
  return (
    <Card heading="Connect notetaker" kind="label" className="ov-connect">
      <p className="jr-muted ov-small">
        The Notetaker desktop app records the table, transcribes it on your laptop and sends the transcript, notes and summary here.
      </p>
      {code ? (
        <div className="ov-code">
          <label className="ov-small" htmlFor="ov-code">
            Paste this in Notetaker → Settings → Send sessions to. It is shown only once.
          </label>
          <div className="ov-code-row">
            <input id="ov-code" readOnly value={code} onFocus={(e) => e.currentTarget.select()} />
            <BrandButton
              variant="neutral"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(code).then(() => setCopied(true));
              }}
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied ? "Copied" : "Copy"}
            </BrandButton>
          </div>
          <BrandButton variant="neutral" size="sm" onClick={() => setCode(null)}>
            Done
          </BrandButton>
        </div>
      ) : (
        <BrandButton
          variant="confirm"
          className="w-full"
          disabled={busy}
          onClick={() =>
            run(async () => {
              const made = await create({ campaignId });
              setCopied(false);
              setCode(made.code);
            })
          }
        >
          <Plug aria-hidden="true" />
          {live.length === 0 ? "Connect notetaker" : "Connect another"}
        </BrandButton>
      )}
      {connections && connections.length > 0 ? (
        <ul className="ov-conns" aria-label="Notetaker connections">
          {connections.map((c) => (
            <li key={c._id} data-revoked={c.revokedAt !== undefined}>
              <span>
                <strong>{c.label}</strong>
                <span className="jr-muted ov-small">
                  {c.revokedAt !== undefined
                    ? " · revoked"
                    : c.lastUsedAt !== undefined
                      ? ` · last used ${dateTime(c.lastUsedAt)}`
                      : ` · created ${dateTime(c.createdAt)}, not used yet`}
                </span>
              </span>
              {c.revokedAt === undefined ? (
                <BrandButton variant="danger" size="sm" disabled={busy} onClick={() => run(() => revoke({ campaignId, connectionId: c._id }))}>
                  Revoke
                </BrandButton>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="ov-error">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
