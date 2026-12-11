"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { adversaryCountdownLabels, countdownLabelBonus } from "@/lib/domain/adversary-actions/features";
import { parseCountdownLabel } from "@/lib/domain/countdowns/labels";
import { errorMessage } from "@/lib/convex-errors";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/**
 * RD2 (dcm-bxp.78; user answers 2026-10-30, core rule CB p.162): the Start buttons of the countdowns an adversary's
 * feature names ("Countdown (Loop 1d6)", "Countdown (Decreasing 8)", "Doom Countdown (1d6+1)"), on the tracker's
 * countdown prompt, the instance's stat block and the Combat Map queue's countdown prompt, and the GM's
 * "End this countdown?" ask (Keep / End) once the starting instance is defeated or removed. The server
 * (`adversaryActions.startCountdown`) rolls the start, makes it Private, arms it only when it ticks on action rolls and
 * links it to the instance; a per-PC one is named "<Adversary>: <Feature> - <PC>".
 */

/** A feature as the stat block prints it (a custom block's countdown is a number). */
export type CountdownFeature = { name: string; text: string; countdown?: string | number };

/** The labels of a feature's countdowns that Start can build (a value or dice; "Countdown" alone has no start). */
export function startableLabels(feature: Pick<CountdownFeature, "text" | "countdown">): string[] {
  const printed = typeof feature.countdown === "number" ? `Countdown (${feature.countdown})` : feature.countdown;
  return adversaryCountdownLabels({ text: feature.text, ...(printed !== undefined ? { countdown: printed } : {}) }).filter(
    (label) => parseCountdownLabel(countdownLabelBonus(label).label) !== null,
  );
}

/**
 * Whether the feature starts its countdown for one PC: a sentence naming a countdown "for that PC" / "for the target"
 * (the Empress's Accursed Caress: "activate a Doom Countdown (1d6+1) for that PC").
 */
export function perPcCountdown(text: string): boolean {
  return text.split(/(?<=\.)\s+/).some((s) => /countdown/i.test(s) && /\bfor (?:that|the|this|each|a) (?:PC|target)\b/i.test(s));
}

/**
 * One Start button per countdown the feature names (or, without the feature's text, one "Start countdown" for its
 * first). A per-PC countdown asks which PC first ("For"); without the text the PC is optional. `defaultPc` is picked
 * first when it is in the party (the hit target of the prompt's use).
 */
export function CountdownStart({
  campaignId,
  instanceId,
  feature,
  defaultPc,
  disabled = false,
  buttonClass,
  selectClass = "trk-in trk-in-parch",
}: {
  campaignId: Id<"campaigns">;
  instanceId: string;
  /** The feature; `text` absent when only its name is known (a prompt in the Combat Map queue). */
  feature: { name: string; text?: string; countdown?: string | number };
  defaultPc?: string;
  disabled?: boolean;
  buttonClass: string;
  selectClass?: string;
}) {
  const known = feature.text !== undefined;
  const labels: (string | undefined)[] = known ? startableLabels({ text: feature.text ?? "", countdown: feature.countdown }) : [undefined];
  const perPc = known && perPcCountdown(feature.text ?? "");
  const askPc = perPc || !known;
  const party = useQuery(api.charactersReads.listByCampaign, askPc ? { campaignId } : "skip");
  const pcs = (party ?? []).filter((c) => !c.corrupt).map((c) => ({ id: c._id, name: c.sheet.name }));
  const [chosen, setChosen] = useState<string | null>(null);
  const pc = chosen ?? (perPc && defaultPc !== undefined ? defaultPc : "");
  const pcId = pcs.some((p) => p.id === pc) ? (pc as Id<"characters">) : undefined;
  const start = useMutation(api.adversaryActions.startCountdown);
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  if (labels.length === 0) return null;

  async function run(label: string | undefined) {
    setPending(true);
    setNote(null);
    try {
      const r = await start({ campaignId, idempotencyKey: crypto.randomUUID(), instanceId, feature: feature.name, ...(label !== undefined ? { label } : {}), ...(pcId ? { characterId: pcId } : {}) });
      setNote({ ok: true, text: `Started ${r.name} at ${r.startingValue}${r.armed ? "" : " (ticks by hand)"}. It is private on the dashboard.` });
    } catch (e) {
      setNote({ ok: false, text: errorMessage(e) });
    } finally {
      setPending(false);
    }
  }

  const needsPc = perPc && pcId === undefined;
  return (
    <div className="trk-cd-start" role="group" aria-label={`${feature.name} countdown`}>
      {askPc ? (
        <label className="trk-act-field">
          <span>For</span>
          <select className={selectClass} value={pcId ?? ""} onChange={(e) => setChosen(e.target.value)} aria-label={`${feature.name}: for which PC`}>
            <option value="">{perPc ? "Pick a PC" : "No PC"}</option>
            {pcs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {labels.map((label) => (
        <button key={label ?? "first"} type="button" className={buttonClass} disabled={disabled || pending || needsPc} onClick={() => void run(label)}>
          Start {label ?? "countdown"}
        </button>
      ))}
      {note ? (
        <span className={note.ok ? "trk-act-note" : "trk-act-err"} role={note.ok ? "status" : "alert"}>
          {note.text}
        </span>
      ) : null}
    </div>
  );
}

/** The answer to "End this countdown?", dropping the ask at once (optimistic). */
export function useAnswerInstanceCountdown(campaignId: Id<"campaigns">) {
  const answer = useMutation(api.adversaryActions.answerInstanceCountdown).withOptimisticUpdate((store, { countdownId }) => {
    const asks = store.getQuery(api.adversaryActions.instanceCountdownAsks, { campaignId });
    if (asks !== undefined) store.setQuery(api.adversaryActions.instanceCountdownAsks, { campaignId }, asks.filter((a) => a.countdownId !== countdownId));
  });
  return (countdownId: Id<"countdowns">, end: boolean) => answer({ campaignId, idempotencyKey: crypto.randomUUID(), countdownId, end });
}

/** "Bear was defeated" / "Bear was removed": the ask's reason, the instance's label taken from the countdown's name. */
export function askReason(ask: { name: string; reason: "defeated" | "removed" }): string {
  const who = ask.name.split(":")[0] ?? "Its adversary";
  return `${who} was ${ask.reason === "defeated" ? "defeated" : "removed from the encounter"}.`;
}

/** The Encounter tab's "End this countdown?" asks: Keep leaves the countdown running, End cancels it. */
export function InstanceCountdownAsks({ campaignId, buttonClass }: { campaignId: Id<"campaigns">; buttonClass: (variant: "confirm" | "cancel") => string }) {
  const asks = useQuery(api.adversaryActions.instanceCountdownAsks, { campaignId });
  const answer = useAnswerInstanceCountdown(campaignId);
  const [error, setError] = useState<string | null>(null);
  if (!asks || asks.length === 0) return null;
  const send = (countdownId: Id<"countdowns">, end: boolean) => {
    setError(null);
    answer(countdownId, end).catch((e: unknown) => setError(errorMessage(e)));
  };
  return (
    <section className="trk-res" aria-label="Countdowns to end">
      <ul className="trk-res-prompts">
        {asks.map((a) => (
          <li key={a.countdownId} className="trk-confirm" role="group" aria-label={`End ${a.name}?`}>
            <p>
              <b>End this countdown?</b> {a.name}. {askReason(a)}
            </p>
            <button type="button" className={buttonClass("cancel")} onClick={() => send(a.countdownId, false)}>
              Keep
            </button>
            <button type="button" className={buttonClass("confirm")} onClick={() => send(a.countdownId, true)}>
              End
            </button>
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="trk-act-err">
          {error}
        </p>
      ) : null}
    </section>
  );
}
