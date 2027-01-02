"use client";

import "@/app/(gm)/campaigns/[campaignId]/lorekeeper/lorekeeper.css";
import "@/components/lorekeeper/chat/chat.css";
import "./backstory.css";

import { useMutation, useQuery } from "convex/react";
import { useId, useState, type ReactNode } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { AiOffNotice } from "@/components/config/ai-off";
import { ChatBoundary } from "@/components/lorekeeper/chat/boundary";
import { useAiOn, useWeaverOn } from "@/lib/campaign-ai";
import { usagePeriod } from "@/lib/lorekeeper/composer-model";
import { featureFlagOn } from "@/lib/use-feature";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { CampaignSummary } from "../../../convex/campaigns";
import { ConversationPane, Thinking } from "./chat";
import { Conversations } from "./conversations";
import { BACKSTORY_HELP, BACKSTORY_NAME, DISCLOSURE, FEATURE_OFF, INTRO, INTRO_DRAFT, INTRO_SHEET, NEW_CONVERSATION, ONLY_YOU, SHARE_OFF } from "./copy";
import { Emblem } from "./emblem";
import { FlagsCard } from "./flags";
import { disabledReason, messagesLeft, sendFailure } from "./model";

type ConversationId = Id<"backstoryConversations">;

/**
 * The Backstory page's body (plan backstory-assistant, BS3; docs/tasks/TASK-BS3-BACKSTORY-WEB.md): the conversation list
 * and, for GMs, the clashes on the left; the open conversation on the right. It wears the Lorekeeper page's look
 * (`lk-*` classes); only what that lacks is in backstory.css (`bs-*`).
 */
export function BackstoryView({ campaign }: { campaign: CampaignSummary }) {
  const aiOn = useAiOn();
  const weaverOn = useWeaverOn();
  const canChange = campaign.role === "gm" && !campaign.ownerView;
  return (
    <ChatBoundary label={BACKSTORY_NAME}>
      {weaverOn ? (
        <Gate campaign={campaign} />
      ) : aiOn ? (
        <AiOffNotice title={BACKSTORY_NAME} canChange={canChange} weaver />
      ) : (
        <AiOffNotice title={BACKSTORY_NAME} canChange={canChange} />
      )}
    </ChatBoundary>
  );
}

/** Waits for the feature switch: with it off, every other query here is refused. */
function Gate({ campaign }: { campaign: CampaignSummary }) {
  const flags = useQuery(api.features.mine, {});
  if (flags === undefined) return <Loading />;
  if (!featureFlagOn(flags, "backstory")) {
    return (
      <main className="lk-main bs-single">
        <h1 className="lk-name">{BACKSTORY_NAME}</h1>
        <p role="status" className="lk-notice">
          {FEATURE_OFF}
        </p>
      </main>
    );
  }
  return <Workspace campaign={campaign} />;
}

function Loading() {
  return (
    <main className="lk-main bs-single">
      <h1 className="lk-name">{BACKSTORY_NAME}</h1>
      <p role="status" className="lk-muted">
        Loading…
      </p>
    </main>
  );
}

type About = { kind: "draft" } | { kind: "character"; characterId: Id<"characters"> };

/**
 * Which character the link that opened this tab was about (`?about=draft` from the wizard, `?about=<character id>` from
 * a sheet), or null. Read once from the address: the workspace renders in the browser only, after its queries loaded.
 */
function aboutFromAddress(): About | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("about");
  if (raw === "draft") return { kind: "draft" };
  return raw !== null && /^[a-z0-9]{16,64}$/.test(raw) ? { kind: "character", characterId: raw as Id<"characters"> } : null;
}

function Workspace({ campaign }: { campaign: CampaignSummary }) {
  const campaignId = campaign._id;
  const isGm = campaign.role === "gm";
  const readOnly = campaign.ownerView === true;
  const lists = useQuery(api.backstory.listConversations, { campaignId });
  const access = useQuery(api.backstory.access, { campaignId, day: usagePeriod(new Date()).day });
  const start = useMutation(api.backstory.start);
  /** The conversation the caller picked; none = their latest one. */
  const [picked, setPicked] = useState<ConversationId | undefined>(undefined);
  // Opened from the wizard or a sheet: new conversations in this tab are about that character, and the page waits for
  // the player to start one instead of opening their latest (which may be about another character).
  const [about] = useState(aboutFromAddress);
  const [browsing, setBrowsing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const foldId = useId();

  if (lists === undefined) return <Loading />;

  const current = picked ?? (about !== null && !browsing ? null : (lists.mine[0]?._id ?? null));
  const disabled = disabledReason(access);
  const disclosure = !isGm && campaign.settings.backstorySecrets ? DISCLOSURE : null;
  const pick = (id: ConversationId | undefined) => {
    setPicked(id);
    if (id !== undefined) setBrowsing(true);
    setStartError(null);
    setOpen(false);
  };
  const startNew = async () => {
    if (starting) return;
    setStarting(true);
    pick(picked);
    try {
      pick((await start({ campaignId, ...(about === null ? {} : { about }) })).conversationId);
    } catch (error) {
      setStartError(sendFailure(error).text);
    } finally {
      setStarting(false);
    }
  };
  const newDisabled = starting || !access?.canAsk;

  let body: ReactNode;
  if (starting) {
    body = (
      <div className="lk-streamwrap">
        <div className="lk-stream">
          <Thinking />
        </div>
      </div>
    );
  } else if (current !== null) {
    body = (
      // Keyed on the conversation's identity: another one gets its own draft, notices and scroll place.
      <ChatBoundary key={current} label="The conversation" action={{ label: "Back to your conversations", run: () => pick(undefined) }}>
        <ConversationPane
          campaignId={campaignId}
          conversationId={current}
          isCreator={campaign.isCreator}
          disabled={disabled}
          left={messagesLeft(access)}
          disclosure={disclosure}
          readOnly={readOnly}
          onNew={() => void startNew()}
        />
      </ChatBoundary>
    );
  } else {
    body = (
      <div className="lk-intro">
        <Emblem />
        {disabled !== null ? (
          <p role="alert" className="lk-notice">
            {disabled}
          </p>
        ) : readOnly ? null : (
          <>
            <p className="lk-muted">{about?.kind === "draft" ? INTRO_DRAFT : about !== null ? INTRO_SHEET : INTRO}</p>
            <BrandButton variant="confirm" disabled={newDisabled} onClick={() => void startNew()}>
              {NEW_CONVERSATION}
            </BrandButton>
            <p className="bs-hint">{campaign.isCreator ? ONLY_YOU : SHARE_OFF}</p>
            {disclosure ? <p className="bs-hint">{disclosure}</p> : null}
          </>
        )}
      </div>
    );
  }

  return (
    <main className="lk-main">
      <aside className="lk-side bs-side" aria-label={isGm ? "Conversations and clashes" : "Conversations"} data-open={open}>
        <BrandButton variant="tool" className="bs-foldtoggle" aria-expanded={open} aria-controls={foldId} onClick={() => setOpen((was) => !was)}>
          <span>{isGm ? "Conversations & clashes" : "Conversations"}</span>
          <span aria-hidden="true">▾</span>
        </BrandButton>
        <div id={foldId} className="bs-foldbody">
          {isGm ? (
            <ChatBoundary label="Clashes with your notes">
              <FlagsCard campaignId={campaignId} checking={campaign.settings.backstorySecrets} readOnly={readOnly} onOpen={pick} />
            </ChatBoundary>
          ) : null}
          <Conversations
            campaignId={campaignId}
            mine={lists.mine}
            shared={isGm ? lists.shared : null}
            current={starting ? null : current}
            onPick={pick}
            onNew={readOnly ? undefined : () => void startNew()}
            newDisabled={newDisabled}
            onRemoving={(id) => {
              if (current === id) setPicked(undefined);
            }}
          />
        </div>
      </aside>
      <section
        className="lk-chat"
        aria-label={BACKSTORY_NAME}
        onFocus={() => {
          // Working in the latest conversation pins it, so one started on another device doesn't take its place.
          if (picked === undefined && current !== null) setPicked(current);
        }}
      >
        <header className="lk-chathead">
          <Emblem />
          <div className="lk-chathead-text">
            <h1 className="lk-name">{BACKSTORY_NAME}</h1>
            <span className="lk-muted bs-help">{BACKSTORY_HELP}</span>
          </div>
        </header>
        <div className="lk-body">
          {startError ? (
            <p role="alert" className="lk-notice bs-starterr">
              {startError}
            </p>
          ) : null}
          {body}
        </div>
      </section>
    </main>
  );
}
