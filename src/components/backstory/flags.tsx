"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { FLAGS_EMPTY, FLAGS_HINT, FLAGS_OFF, FLAGS_TITLE } from "./copy";
import { shortDate } from "./model";
import { dismissLocally } from "./optimistic";

/**
 * GM and co-GMs: the points where a player's idea touches the GM's private notes (`backstoryFlags.list`), newest first.
 * A flag opens its conversation only while the player shares it. Render it for GMs only: the server refuses anyone else.
 */
export function FlagsCard({
  campaignId,
  checking,
  readOnly,
  onOpen,
}: {
  campaignId: Id<"campaigns">;
  /** The campaign setting `backstorySecrets`. */
  checking: boolean;
  /** The app owner's read-only view: no Dismiss. */
  readOnly: boolean;
  onOpen: (id: Id<"backstoryConversations">) => void;
}) {
  const flags = useQuery(api.backstoryFlags.list, { campaignId });
  const dismiss = useMutation(api.backstoryFlags.dismiss).withOptimisticUpdate((store, args) => dismissLocally(store, args));
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="lk-card" aria-label={FLAGS_TITLE}>
      <h2 className="lk-h">{FLAGS_TITLE}</h2>
      <p className="bs-hint">{FLAGS_HINT}</p>
      {checking ? null : <p className="bs-hint">{FLAGS_OFF}</p>}
      {flags === undefined ? (
        <p role="status" className="lk-muted">
          Loading…
        </p>
      ) : flags.length === 0 ? (
        <p className="bs-hint">{FLAGS_EMPTY}</p>
      ) : (
        <ul className="bs-flags">
          {flags.map((flag) => (
            <li key={flag._id} className="lk-ruling">
              <span className="lk-who">
                <b>{flag.playerName}</b> · {shortDate(flag.createdAt)}
              </span>
              <span className="bs-flagtext">{flag.text}</span>
              {flag.sharedWithGm || !readOnly ? (
                <span className="bs-flagacts">
                  {flag.sharedWithGm ? (
                    <BrandButton variant="neutral" size="sm" onClick={() => onOpen(flag.conversationId)}>
                      Open conversation
                    </BrandButton>
                  ) : null}
                  {readOnly ? null : (
                    <BrandButton
                      variant="cancel"
                      size="sm"
                      aria-label={`Dismiss the point about ${flag.playerName}`}
                      onClick={() => {
                        setError(null);
                        dismiss({ campaignId, flagId: flag._id }).catch((e: unknown) => setError(errorMessage(e)));
                      }}
                    >
                      Dismiss
                    </BrandButton>
                  )}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p role="alert" className="bs-err">
          {error}
        </p>
      ) : null}
    </section>
  );
}
