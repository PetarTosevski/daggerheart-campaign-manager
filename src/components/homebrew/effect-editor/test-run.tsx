"use client";

// The effect editor's test run (plan homebrew, tracer HB14): the GM sets sample dice, presses "Test run" and reads,
// per use, what the engine would do in words and what stays with the GM. The runners load with a dynamic import() on
// the first press (src/lib/homebrew/editor/test-run.ts), so neither the page nor the editor's chunk carries them. The
// result names the draft it ran on and says so when the effect changed since.

import { useId, useState } from "react";

import { BrandButton } from "@/components/brand/buttons";
import { parseDice, SAMPLE_DICE } from "@/lib/homebrew/editor/sample-dice";
import type { Draft } from "@/lib/homebrew/editor/state";
import type { TestRunResult } from "@/lib/homebrew/editor/test-run";
import type { EffectKind } from "@/lib/homebrew/effect-schema/types";

import { input } from "./fields";

export function TestRunPanel({ kind, draft, valid }: { kind: EffectKind; draft: Draft; valid: boolean }) {
  const [diceText, setDiceText] = useState(SAMPLE_DICE.join(", "));
  const [result, setResult] = useState<{ ran: Draft; result: TestRunResult } | null>(null);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);
  const diceId = useId();
  const messageId = useId();
  const dice = parseDice(diceText);

  async function run() {
    if (!dice.ok) return;
    setRunning(true);
    setFailed(false);
    try {
      const { testRun } = await import("@/lib/homebrew/editor/test-run");
      setResult({ ran: draft, result: testRun(kind, draft, { dice: dice.dice }) });
    } catch {
      // Only the chunk can fail (testRun never throws); the next press asks for it again.
      setFailed(true);
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-[10px] border border-white/10 p-3" aria-labelledby={`${diceId}-title`} data-testid="homebrew-effect-test-run">
      <h4 id={`${diceId}-title`} className="m-0 text-[15px] font-semibold text-parchment">
        Test run
      </h4>
      <p className="m-0 text-[12px] text-[#9fb0ab]">
        Runs each use once on a sample level 5 character (Hope 4, Proficiency 2, Spellcast 2) against one adversary (Difficulty 12) with one ally. Nothing is saved.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-[14px] text-[#c9d2cf]" htmlFor={diceId}>
          Sample dice, in the order they come up
          <input
            id={diceId}
            className={input}
            value={diceText}
            inputMode="numeric"
            aria-invalid={!dice.ok || undefined}
            aria-describedby={dice.ok ? undefined : messageId}
            onChange={(e) => setDiceText(e.target.value)}
          />
        </label>
        <BrandButton variant="neutral" size="sm" disabled={running || !dice.ok || !valid} onClick={() => void run()}>
          Test run
        </BrandButton>
      </div>
      {dice.ok ? null : (
        <p id={messageId} className="m-0 text-[13px] text-[#f0a8a0]">
          {dice.message}
        </p>
      )}
      {failed ? (
        <p role="alert" className="m-0 text-[13px] text-[#f0a8a0]">
          The test run failed to load. Press Test run to try again.
        </p>
      ) : null}
      {valid ? null : <p className="m-0 text-[13px] text-[#9fb0ab]">Fix the effect before a test run.</p>}
      {result === null ? null : (
        <div className="flex flex-col gap-2" role="status" aria-live="polite">
          {result.ran !== draft ? <p className="m-0 text-[13px] text-[#9fb0ab]">The effect changed since this run.</p> : null}
          {!result.result.ok ? (
            <p className="m-0 text-[14px] text-[#f0a8a0]">{result.result.reason}</p>
          ) : result.result.uses.length === 0 ? (
            <p className="m-0 text-[14px] text-[#c9d2cf]">There are no uses to run.</p>
          ) : (
            result.result.uses.map((use, i) => (
              <div key={`${use.useId}-${i}`} className="flex flex-col gap-1 rounded-lg bg-black/20 p-2" data-testid={`hb-fx-run-${use.useId}`}>
                <p className="m-0 text-[14px] font-semibold text-parchment">{use.name}</p>
                {use.refusal ? <p className="m-0 text-[14px] text-[#f0a8a0]">Would not run. {use.refusal}</p> : null}
                {use.ok && use.lines.length === 0 && use.manual.length === 0 ? <p className="m-0 text-[14px] text-[#c9d2cf]">Nothing happens at once (an always-on or waiting effect).</p> : null}
                {use.lines.length > 0 ? (
                  <ol className="m-0 flex list-decimal flex-col gap-0.5 pl-5 text-[14px] text-[#e6ecea]" aria-label={`${use.name}: what the engine does`}>
                    {use.lines.map((line, j) => (
                      <li key={j}>{line}</li>
                    ))}
                  </ol>
                ) : null}
                {use.manual.length > 0 ? (
                  <>
                    <p className="m-0 text-[13px] font-semibold text-[#c9d2cf]">Left to the GM and the table:</p>
                    <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-[14px] text-[#e6ecea]" aria-label={`${use.name}: left to the GM`}>
                      {use.manual.map((line, j) => (
                        <li key={j}>{line}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
