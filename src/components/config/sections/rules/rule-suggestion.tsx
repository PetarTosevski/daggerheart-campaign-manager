"use client";

import { useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { useState } from "react";

import { glassButtonClass } from "@/components/brand/glass-button";
import { errorMessage } from "@/lib/convex-errors";
import { ruleMatchChanges, type RuleMatch } from "@/lib/lorekeeper/rule-match";
import { ruleDef, type RuleModes } from "@/lib/rules";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { applyRuleChange, modeText, shownParam } from "./model";
import { useRuleSettings } from "./rule-list";
import { RULES_TEXT } from "./text";

type RuleChange = FunctionArgs<typeof api.ruleSettings.set>["change"];

/**
 * Under a ruling: the rule switch the Lorekeeper found for its text (`lorekeeperRulings.suggestions`, CF2). Apply writes
 * the mode (then the rule's number, when the ruling names one) through `ruleSettings.set`, the rule rows' mutation, and
 * shows its refusal (a live session locks the switches); Dismiss hides the suggestion for good. Nothing shows while the
 * campaign already plays the rule that way, so an applied suggestion is gone and the ruling stays as it is.
 */
export function RuleSuggestion({ campaignId, rulingId, match }: { campaignId: Id<"campaigns">; rulingId: Id<"lorekeeperRulings">; match: RuleMatch }) {
  const view = useRuleSettings(campaignId);
  const set = useMutation(api.ruleSettings.set);
  const dismiss = useMutation(api.lorekeeperRulings.dismissSuggestion).withOptimisticUpdate((store) => {
    const current = store.getQuery(api.lorekeeperRulings.suggestions, { campaignId });
    if (current !== undefined) {
      store.setQuery(
        api.lorekeeperRulings.suggestions,
        { campaignId },
        current.filter((s) => s.rulingId !== rulingId),
      );
    }
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rule = ruleDef(match.ruleId);
  if (view === undefined || rule === undefined) return null;
  const changes = ruleMatchChanges(match);
  if (changes.every((c) => view.modes[c.key as keyof RuleModes] === c.value)) return null;

  const after = changes.reduce(applyRuleChange, view).modes;
  const param = match.param === undefined ? null : shownParam(rule, after);
  const target = `${rule.title} → ${modeText(rule, after)}${param ? ` (${param.label} ${param.value})` : ""}`;

  async function send(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cfg-rule-match" role="group" aria-label={`${RULES_TEXT.matches} ${target}`}>
      <p className="cfg-muted">
        {RULES_TEXT.matches} <b>{target}</b>
      </p>
      <div className="cfg-rule-acts">
        <button
          type="button"
          className={glassButtonClass({ role: "confirm", size: "sm" })}
          disabled={busy}
          aria-label={`Apply ${target}`}
          onClick={() =>
            void send(async () => {
              for (const change of changes) await set({ campaignId, change: change as RuleChange });
            })
          }
        >
          Apply
        </button>
        <button
          type="button"
          className={glassButtonClass({ role: "cancel", size: "sm" })}
          disabled={busy}
          aria-label={`Dismiss ${target}`}
          onClick={() => void send(() => dismiss({ campaignId, rulingId }))}
        >
          Dismiss
        </button>
      </div>
      <p aria-live="polite" className="cfg-muted cfg-rules-err">
        {error}
      </p>
    </div>
  );
}
