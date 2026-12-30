"use client";

import { useMutation, useQuery } from "convex/react";
import { useId, useState, type FormEvent } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { BACKSTORY_DAILY_RANGE } from "@/lib/admin/config";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../../convex/_generated/api";
import { BACKSTORY, wholeNumber } from "./text";

const { min, max } = BACKSTORY_DAILY_RANGE;

/** The Backstory assistant's messages per person per day (plan backstory-assistant BS3; `adminBackstory`). */
export function BackstoryCard() {
  const settings = useQuery(api.adminBackstory.settings, {});
  return (
    <section className="adm-card" aria-labelledby="admk-backstory-h">
      <div className="adm-card-h">
        <h3 id="admk-backstory-h">{BACKSTORY.title}</h3>
        <p>{BACKSTORY.budget}</p>
      </div>
      {settings === undefined ? (
        <p role="status" className="adm-muted admk-pad">
          Loading …
        </p>
      ) : (
        <DailyLimit value={settings.dailyMessages} usual={settings.defaultDailyMessages} />
      )}
    </section>
  );
}

function DailyLimit({ value, usual }: { value: number; usual: number }) {
  const setLimit = useMutation(api.adminBackstory.setDailyLimit).withOptimisticUpdate((store, { dailyMessages }) => {
    const current = store.getQuery(api.adminBackstory.settings, {});
    if (current) store.setQuery(api.adminBackstory.settings, {}, { ...current, dailyMessages });
  });
  /** What the owner typed; null shows the saved number, live. */
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const inputId = useId();
  const hintId = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const next = wholeNumber(draft ?? String(value), max);
    if (next === null || next < min) {
      setError(BACKSTORY.bad(min, max));
      return;
    }
    setError(null);
    try {
      await setLimit({ dailyMessages: next });
      setDraft(null);
      setSaved(true);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  return (
    <>
      <form className="adm-row" onSubmit={(event) => void submit(event)}>
        <div className="adm-row-t">
          <label htmlFor={inputId}>
            <b>{BACKSTORY.daily}</b>
          </label>
          <span id={hintId}>{BACKSTORY.hint(min, max, usual)}</span>
          <span role="status">{saved ? BACKSTORY.saved : null}</span>
        </div>
        <input
          id={inputId}
          className="admk-inp admk-inp-n"
          inputMode="numeric"
          value={draft ?? String(value)}
          aria-describedby={hintId}
          aria-invalid={error !== null}
          onChange={(event) => {
            setDraft(event.target.value);
            setSaved(false);
          }}
        />
        <BrandButton type="submit" variant="neutral" size="sm">
          {BACKSTORY.save}
        </BrandButton>
      </form>
      {error ? (
        <p role="alert" className="admk-err">
          {error}
        </p>
      ) : null}
    </>
  );
}
