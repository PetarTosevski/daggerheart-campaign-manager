"use client";

import { useMutation, useQuery } from "convex/react";
import { useId, useState, type FormEvent, type ReactNode } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { WEAVER_TEXT } from "@/lib/config/ai-text";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../../../convex/_generated/api";
import type { TableSettingChange } from "../../../../../convex/campaignSettings";
import type { SettingsSectionProps } from "../../slots";
import { SwitchRow } from "../sessions/rows";

/**
 * Campaign settings, The Weaver (plan ai-switch; user 2027-01-02): on or off in this campaign (`backstoryEnabled`), the
 * check against the GM's private notes (`backstorySecrets`) and the messages per person per day (`backstoryDaily`, at
 * most the app's own limit; none = that limit). One field per call, optimistic (rule 12). Turned off, only the first
 * row shows.
 */
export function WeaverSection({ campaign }: SettingsSectionProps): ReactNode {
  const campaignId = campaign._id;
  const setSetting = useMutation(api.campaignSettings.set).withOptimisticUpdate((store, { change }) => {
    const current = store.getQuery(api.campaigns.get, { campaignId });
    if (current) store.setQuery(api.campaigns.get, { campaignId }, { ...current, settings: { ...current.settings, [change.key]: change.value } });
  });
  const [error, setError] = useState<string | null>(null);
  const { settings } = campaign;

  /** Whether the save went through. */
  async function save(change: TableSettingChange): Promise<boolean> {
    setError(null);
    try {
      await setSetting({ campaignId, change });
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  }

  return (
    <div data-testid="settings-weaver">
      <SwitchRow {...WEAVER_TEXT.enabled} checked={settings.backstoryEnabled} onChange={(value) => void save({ key: "backstoryEnabled", value })} />
      {settings.backstoryEnabled ? (
        <>
          <SwitchRow {...WEAVER_TEXT.secrets} checked={settings.backstorySecrets} onChange={(value) => void save({ key: "backstorySecrets", value })} />
          <DailyRow campaignId={campaignId} own={settings.backstoryDaily} onSave={(value) => save({ key: "backstoryDaily", value })} />
        </>
      ) : null}
      <p aria-live="polite" className="cfg-muted" style={error ? { marginTop: 8, color: "#f0a8a0" } : undefined}>
        {error}
      </p>
    </div>
  );
}

function DailyRow({ campaignId, own, onSave }: { campaignId: SettingsSectionProps["campaign"]["_id"]; own: number | null; onSave: (value: number | null) => Promise<boolean> }) {
  const app = useQuery(api.backstory.appDailyLimit, { campaignId });
  /** What the GM typed; null shows the saved number, live. */
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const [saved, setSaved] = useState(false);
  const inputId = useId();
  const hintId = useId();
  if (app === undefined) {
    return (
      <p role="status" className="cfg-muted">
        Loading …
      </p>
    );
  }
  // The app owner may have lowered the app's limit below the campaign's since: the lower one holds.
  const shown = draft ?? String(own === null ? app : Math.min(own, app));

  async function send(value: number | null) {
    setBad(false);
    setSaved(false);
    if (await onSave(value)) {
      setDraft(null);
      setSaved(true);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const value = /^\d{1,4}$/.test(shown.trim()) ? Number(shown.trim()) : 0;
    if (value < 1 || value > app!) {
      setSaved(false);
      setBad(true);
      return;
    }
    void send(value);
  }

  return (
    <form className="cfg-row cfg-col" onSubmit={submit}>
      <div className="cfg-row-t">
        <label htmlFor={inputId}>
          <b>{WEAVER_TEXT.daily}</b>
        </label>
        <span id={hintId}>{WEAVER_TEXT.dailyHint(app)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={inputId}
          className="h-11 w-20 rounded-lg border border-[#33444a] bg-[#0b1214] px-3 text-[16px] tabular-nums text-[#e6ecea]"
          inputMode="numeric"
          value={shown}
          aria-describedby={hintId}
          aria-invalid={bad}
          onChange={(event) => {
            setDraft(event.target.value);
            setBad(false);
            setSaved(false);
          }}
        />
        <BrandButton type="submit" variant="neutral" size="sm">
          {WEAVER_TEXT.save}
        </BrandButton>
        {own === null ? null : (
          <BrandButton type="button" variant="neutral" size="sm" onClick={() => void send(null)}>
            {WEAVER_TEXT.useApp}
          </BrandButton>
        )}
        <span role="status" className="cfg-muted">
          {saved ? WEAVER_TEXT.saved : null}
        </span>
      </div>
      {bad ? (
        <p role="alert" className="m-0 text-[14px] text-[#f0a8a0]">
          {WEAVER_TEXT.dailyBad(app)}
        </p>
      ) : null}
    </form>
  );
}
