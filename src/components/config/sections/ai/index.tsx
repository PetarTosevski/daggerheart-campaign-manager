"use client";

import { useMutation } from "convex/react";
import { useState, type ReactNode } from "react";

import { AI_TEXT } from "@/lib/config/ai-text";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../../../convex/_generated/api";
import type { SettingsSectionProps } from "../../slots";
import { SwitchRow } from "../sessions/rows";

/**
 * Campaign settings, AI (plan ai-switch; user 2027-01-02): the one switch for the campaign's AI features, what it turns
 * off, what it does not, and that nothing is lost. Writes `aiEnabled` with `campaignSettings.set` (optimistic, rule 12)
 * and reads the live settings. While it is off the nav leaves out the sections of those features (`sectionsFor`).
 */
export function AiSection({ campaign }: SettingsSectionProps): ReactNode {
  const campaignId = campaign._id;
  const setSetting = useMutation(api.campaignSettings.set).withOptimisticUpdate((store, { change }) => {
    const current = store.getQuery(api.campaigns.get, { campaignId });
    if (current) store.setQuery(api.campaigns.get, { campaignId }, { ...current, settings: { ...current.settings, [change.key]: change.value } });
  });
  const [error, setError] = useState<string | null>(null);

  function set(value: boolean) {
    setError(null);
    setSetting({ campaignId, change: { key: "aiEnabled", value } }).catch((e: unknown) => setError(errorMessage(e)));
  }

  return (
    <div data-testid="settings-ai">
      <p className="m-0 mb-3 text-[15px] leading-relaxed">{AI_TEXT.question}</p>
      <SwitchRow label={AI_TEXT.label} hint={AI_TEXT.hint} checked={campaign.settings.aiEnabled} onChange={set} />
      <p aria-live="polite" className="cfg-muted" style={error ? { marginTop: 8, color: "#f0a8a0" } : undefined}>
        {error}
      </p>
      <div className="cfg-lbl">{AI_TEXT.offTitle}</div>
      <ul className="my-2 list-disc pl-5 text-[14px] leading-relaxed">
        {AI_TEXT.off.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
      <p className="cfg-muted">{AI_TEXT.stays}</p>
      <p className="cfg-muted">{AI_TEXT.kept}</p>
    </div>
  );
}
